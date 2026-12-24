import { addDays, daysBetween, type Interval, toInstant, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { type Delivery, onEvent } from '../../core/jobs.ts';
import type { InterventionReason } from '../scheduling-writes.ts';
import { entriesOn, openMinutes, type RosterException, type RosterRule } from './hours.ts';
import { insideWeek, type WeekHours } from './outside.ts';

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

/** The same for a whole outlet, for example when it closes on some dates. */
export function flagOutlet(q: { branchId: string; from: number; to: number; reason: InterventionReason; source: string }): Statement {
  return sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
    SELECT 'int_' || lower(hex(randomblob(16))), v.branch_id, v.id, NULL, ${q.reason}, ${q.source} FROM visits v
    WHERE v.branch_id = ${q.branchId} AND v.starts < ${q.to} AND v.ends > ${q.from} AND v.state IN ('confirmed','arrived','in_service')
    ON CONFLICT (visit_id, reason, source) DO NOTHING`;
}

// Moving a visit settles what was open for its old time. If the same cause also covers the new time, it opens again.
const AGAIN = `ON CONFLICT (visit_id, reason, source) DO UPDATE SET state = 'open', note = '', resolved_at = NULL, resolved_by = NULL
  WHERE interventions.state = 'resolved' AND interventions.note = 'moved'`;
const again = (s: Statement): Statement => ({ sql: `${s.sql} ${AGAIN}`, args: s.args });

interface Placed {
  branch_id: string;
  starts: number;
  ends: number;
  zone: string;
  series_id: string | null;
  horizon: number;
}

/**
 * A client may confirm a time they were already holding when the salon changed something, and a move may land on a date
 * in the same moment as a change to it. So every new time is compared once more with what holds now.
 */
async function recheck(ctx: Ctx, visitId: string): Promise<Delivery> {
  const v =
    await ctx.db.one<Placed>(sql`SELECT v.branch_id, v.starts, v.ends, v.series_id, b.time_zone AS zone, b.horizon_days AS horizon FROM visits v JOIN branches b ON b.id = v.branch_id
    WHERE v.id = ${visitId} AND v.state IN ('confirmed','arrived','in_service')`);
  if (!v) return { suppress: 'visit_changed' };
  const [first, last] = [toLocal(v.starts, v.zone).date, toLocal(v.ends - 1, v.zone).date];
  const [closures, week, claims] = (await ctx.db.many([
    sql`SELECT id FROM branch_closures WHERE branch_id = ${v.branch_id} AND date_from <= ${last} AND date_to >= ${first}`,
    sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${v.branch_id}`,
    sql`SELECT c.resource_id AS resourceId, c.starts AS "from", c.ends AS "to", r.kind FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ${visitId}`,
  ])) as [{ id: string }[], WeekHours[], { resourceId: string; from: number; to: number; kind: string }[]];
  const people = claims.filter((c) => c.kind === 'person').map((c) => ({ ...c, id: visitId, code: '', starts: v.starts }));
  const rosters = await loadRosters(
    ctx,
    people.map((p) => p.resourceId),
    addDays(first, -1),
    addDays(last, 1),
  );
  const off = [...new Set(uncovered(rosters, v.branch_id, people).map((p) => p.resourceId))];
  const inside = insideWeek(week, v.zone);
  const outside = [
    ...(claims.some((c) => !inside(c.from, c.to)) ? ['hours'] : []),
    ...(!v.series_id && daysBetween(toLocal(ctx.now, v.zone).date, first) > v.horizon ? ['horizon'] : []),
  ];
  return {
    write: [
      ...closures.map((c) =>
        again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
          SELECT 'int_' || lower(hex(randomblob(16))), branch_id, ${visitId}, NULL, 'closure', id FROM branch_closures WHERE id = ${c.id}`),
      ),
      again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
        SELECT 'int_' || lower(hex(randomblob(16))), c.branch_id, c.visit_id, c.resource_id, CASE k.kind WHEN 'leave' THEN 'leave' WHEN 'maintenance' THEN 'maintenance' ELSE 'roster' END, k.id
        FROM claims c JOIN visits v ON v.id = c.visit_id AND v.state IN ('confirmed','arrived','in_service')
        JOIN blocks k ON k.resource_id = c.resource_id AND k.released_at IS NULL AND k.starts < c.ends AND c.starts < k.ends
        WHERE c.visit_id = ${visitId}`),
      again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
        SELECT 'int_' || lower(hex(randomblob(16))), c.branch_id, c.visit_id, r.id, 'maintenance', 'fault:' || r.id
        FROM claims c JOIN visits v ON v.id = c.visit_id AND v.state IN ('confirmed','arrived','in_service') JOIN resources r ON r.id = c.resource_id AND r.condition IN ('fault','retired')
        WHERE c.visit_id = ${visitId}`),
      // Someone the salon paused here while the time was on hold.
      again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
        SELECT 'int_' || lower(hex(randomblob(16))), v.branch_id, v.id, a.resource_id, 'roster', 'assignment:' || a.resource_id
        FROM visits v JOIN assignments a ON a.branch_id = v.branch_id AND a.active = 0 AND a.resource_id IN (SELECT c.resource_id FROM claims c WHERE c.visit_id = v.id)
        WHERE v.id = ${visitId} AND v.state IN ('confirmed','arrived','in_service')
          AND NOT EXISTS (SELECT 1 FROM interventions n WHERE n.visit_id = v.id AND n.resource_id = a.resource_id AND n.reason = 'roster' AND n.note <> 'moved')`),
      ...off.map((staffId) =>
        again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
          SELECT 'int_' || lower(hex(randomblob(16))), v.branch_id, v.id, ${staffId}, 'roster', 'roster:' || ${staffId} FROM visits v
          WHERE v.id = ${visitId} AND v.starts = ${v.starts} AND v.state IN ('confirmed','arrived','in_service')
            AND NOT EXISTS (SELECT 1 FROM interventions n WHERE n.visit_id = v.id AND n.resource_id = ${staffId} AND n.reason IN ('roster','leave') AND n.note <> 'moved')`),
      ),
      ...outside.map((why) =>
        again(sql`INSERT INTO interventions (id, branch_id, visit_id, resource_id, reason, source)
          SELECT 'int_' || lower(hex(randomblob(16))), v.branch_id, v.id, NULL, 'closure', ${`${why}:check`} FROM visits v
          WHERE v.id = ${visitId} AND v.starts = ${v.starts} AND v.state IN ('confirmed','arrived','in_service')
            AND NOT EXISTS (SELECT 1 FROM interventions n WHERE n.visit_id = v.id AND n.source >= ${`${why}:`} AND n.source < ${`${why};`} AND n.note <> 'moved')`),
      ),
    ],
  };
}
for (const topic of ['visit.confirmed', 'visit.moved']) onEvent(topic, (ctx, event) => recheck(ctx, String(event.payload.visitId)));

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

/** Who of these people is rostered here and not away for the whole of a time, breaks counted as away. */
export async function onShift(ctx: Ctx, branchId: string, zone: string, staffIds: readonly string[], from: number, to: number): Promise<Set<string>> {
  if (staffIds.length === 0) return new Set();
  const date = toLocal(from, zone).date;
  const [rosters, away] = await Promise.all([
    loadRosters(ctx, staffIds, date, date),
    ctx.db.all<{ id: string }>(sql`SELECT DISTINCT resource_id AS id FROM blocks WHERE resource_id IN (SELECT value FROM json_each(${JSON.stringify(staffIds)}))
      AND released_at IS NULL AND starts < ${to} AND ends > ${from}`),
  ]);
  return new Set(staffIds.filter((s) => !away.some((a) => a.id === s) && openOn(rosters, s, branchId, date).some((w) => w.start <= from && to <= w.end)));
}

export function datesBetween(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));
}
