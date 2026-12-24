import { addDays, daysBetween, type Interval, toInstant, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { onEvent } from '../../core/jobs.ts';
import type { InterventionReason } from '../scheduling-writes.ts';
import { entriesOn, openMinutes, type RosterException, type RosterRule } from './hours.ts';

/**
 * Put every live visit that uses a person or unit in a time range on the list of things to decide.
 * It selects inside the batch, so a visit confirmed a moment earlier cannot slip through.
 */
export function flagResource(q: { resourceId: string; from: number; to: number; reason: InterventionReason; source: string }): Statement {
  return sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
    SELECT 'int_' || lower(hex(randomblob(16))), v.branch_id, v.id, ${q.resourceId}, ${q.reason}, ${q.source} FROM visits v
    WHERE v.state IN ('confirmed','arrived','in_service') AND v.id IN (
      SELECT c.visit_id FROM claims c WHERE c.resource_id = ${q.resourceId} AND c.ends > ${q.from} AND c.starts < ${q.to})
    ON CONFLICT (visit_id, reason, source) DO NOTHING`;
}

export function settle(ctx: Ctx, note: string, where: Statement): Statement {
  return {
    sql: `UPDATE interventions SET state = 'resolved', resolved_at = ?, resolved_by = ?, note = ? WHERE state = 'open' AND ${where.sql}`,
    args: [ctx.now, ctx.actor.id, note, ...where.args],
  };
}

// A client may confirm a time they were already holding when the chair went out of use.
onEvent('visit.confirmed', async (ctx, event) => {
  const visitId = String(event.payload.visitId);
  // Two days either side cover every zone. The local dates are compared below.
  const closures = await ctx.db.all<{ id: string; branch_id: string; date_from: string; date_to: string; starts: number; ends: number; zone: string }>(sql`
    SELECT x.id, x.branch_id, x.date_from, x.date_to, v.starts, v.ends, b.time_zone AS zone FROM visits v JOIN branches b ON b.id = v.branch_id JOIN branch_closures x ON x.branch_id = v.branch_id
      AND x.date_to >= date(v.starts, 'unixepoch', '-2 days') AND x.date_from <= date(v.ends, 'unixepoch', '+2 days') WHERE v.id = ${visitId} AND v.state = 'confirmed'`);
  const closed = closures.filter((c) => c.date_from <= toLocal(c.ends - 1, c.zone).date && toLocal(c.starts, c.zone).date <= c.date_to);
  return {
    write: [
      ...closed.map(
        (c) => sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
          SELECT 'int_' || lower(hex(randomblob(16))), ${c.branch_id}, ${visitId}, NULL, 'closure', ${c.id} WHERE EXISTS (SELECT 1 FROM branch_closures WHERE id = ${c.id})
          ON CONFLICT (visit_id, reason, source) DO NOTHING`,
      ),
      sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
        SELECT 'int_' || lower(hex(randomblob(16))), c.branch_id, c.visit_id, c.resource_id, CASE k.kind WHEN 'leave' THEN 'leave' WHEN 'maintenance' THEN 'maintenance' ELSE 'roster' END, k.id
        FROM claims c JOIN visits v ON v.id = c.visit_id AND v.state = 'confirmed'
        JOIN blocks k ON k.resource_id = c.resource_id AND k.released_at IS NULL AND k.starts < c.ends AND c.starts < k.ends
        WHERE c.visit_id = ${visitId} ON CONFLICT (visit_id, reason, source) DO NOTHING`,
      sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
        SELECT 'int_' || lower(hex(randomblob(16))), c.branch_id, c.visit_id, r.id, 'maintenance', 'fault:' || r.id
        FROM claims c JOIN visits v ON v.id = c.visit_id AND v.state = 'confirmed' JOIN resources r ON r.id = c.resource_id AND r.condition IN ('fault','retired')
        WHERE c.visit_id = ${visitId} ON CONFLICT (visit_id, reason, source) DO NOTHING`,
    ],
  };
});

export interface Rosters {
  rules: RosterRule[];
  exceptions: RosterException[];
  zones: Map<string, string>;
  travel: number;
}

/** Rosters of some people in every outlet, because one person can work in several. */
export async function loadRosters(ctx: Ctx, staffIds: readonly string[], from: string, to: string): Promise<Rosters> {
  const ids = JSON.stringify(staffIds);
  const [rules, exceptions, branches, org] = (await ctx.db.many([
    sql`SELECT staff_id AS staffId, branch_id AS branchId, weekday, kind, starts, ends, valid_from AS validFrom, valid_to AS validTo FROM roster_rules
        WHERE staff_id IN (SELECT value FROM json_each(${ids})) AND valid_from <= ${to} AND (valid_to IS NULL OR valid_to >= ${from})`,
    sql`SELECT id, staff_id AS staffId, branch_id AS branchId, date, kind, starts, ends, note FROM roster_exceptions
        WHERE staff_id IN (SELECT value FROM json_each(${ids})) AND date BETWEEN ${from} AND ${to} ORDER BY date, starts`,
    sql`SELECT id, time_zone FROM branches`,
    sql`SELECT travel_minutes AS travel FROM org`,
  ])) as [RosterRule[], RosterException[], { id: string; time_zone: string }[], { travel: number }[]];
  return { rules, exceptions, zones: new Map(branches.map((b) => [b.id, b.time_zone])), travel: (org[0]?.travel ?? 0) * 60 };
}

/** Bookable time of one person in one outlet on one date, as instants. */
export function openOn(r: Rosters, staffId: string, branchId: string, date: string): Interval[] {
  const zone = r.zones.get(branchId) ?? 'UTC';
  return openMinutes(entriesOn(r.rules, r.exceptions, staffId, branchId, date).rows).map((i) => ({ start: toInstant(date, i.start, zone), end: toInstant(date, i.end, zone) }));
}

/** The first date on which someone would have to be in two outlets at once, travel time included. */
export function doubleBooked(r: Rosters, staffId: string, branchId: string, dates: readonly string[]): string | null {
  const others = [...new Set([...r.rules, ...r.exceptions].filter((x) => x.staffId === staffId && x.branchId !== branchId).map((x) => x.branchId))];
  if (others.length === 0) return null;
  for (const date of dates) {
    const here = openOn(r, staffId, branchId, date);
    if (here.length === 0) continue;
    for (const o of others)
      for (const d of [addDays(date, -1), date, addDays(date, 1)])
        for (const w of openOn(r, staffId, o, d)) if (here.some((h) => h.start < w.end + r.travel && w.start - r.travel < h.end)) return date;
  }
  return null;
}

export interface PersonClaim {
  id: string;
  code: string;
  starts: number;
  resourceId: string;
  from: number;
  to: number;
}

export function personClaims(ctx: Ctx, branchId: string, staffIds: readonly string[], from: number, to: number): Promise<PersonClaim[]> {
  return ctx.db.all<PersonClaim>(sql`
    SELECT v.id, v.code, v.starts, c.resource_id AS resourceId, c.starts AS "from", c.ends AS "to" FROM claims c JOIN visits v ON v.id = c.visit_id
    WHERE c.resource_id IN (SELECT value FROM json_each(${JSON.stringify(staffIds)})) AND c.ends > ${Math.max(from, ctx.now)} AND c.starts < ${to}
      AND c.branch_id = ${branchId} AND v.state IN ('confirmed','arrived','in_service') ORDER BY v.starts LIMIT 500`);
}

/** Visits with work that no longer falls inside bookable time. Each visit is listed once per person. */
export function uncovered(r: Rosters, branchId: string, claims: readonly PersonClaim[]): PersonClaim[] {
  const zone = r.zones.get(branchId) ?? 'UTC';
  const out = new Map<string, PersonClaim>();
  for (const c of claims) {
    const windows = openOn(r, c.resourceId, branchId, toLocal(c.from, zone).date);
    if (!windows.some((w) => w.start <= c.from && c.to <= w.end)) out.set(`${c.id}:${c.resourceId}`, c);
  }
  return [...out.values()];
}

export function datesBetween(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
}
