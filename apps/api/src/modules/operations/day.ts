import { addDays, dayBounds, isLocalDate, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { type App, id, localDate, obj, read, required, text, write } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';
import { loadRosters, openOn } from './cover.ts';
import { branchParam } from './products.ts';

const OPENING = ['handover', 'old_drawer', 'resets', 'equipment', 'safety_checks', 'visits_to_decide', 'staffing'] as const;
const CLOSING = ['drawer', 'variance', 'in_service', 'not_arrived', 'invoices', 'payments', 'resets', 'clocked_in', 'tomorrow'] as const;
type Kind = 'opening' | 'closing';
export type CheckKey = (typeof OPENING)[number] | (typeof CLOSING)[number];

const resets = (b: BranchRow) =>
  sql`SELECT x.id, r.name AS label FROM resets x JOIN resources r ON r.id = x.resource_id WHERE x.branch_id = ${b.id} AND x.state = 'open' AND x.mandatory = 1`;

const toDecide = (b: BranchRow, from: number, to: number) =>
  sql`SELECT DISTINCT v.id, v.code AS label FROM interventions n JOIN visits v ON v.id = n.visit_id
    WHERE n.branch_id = ${b.id} AND n.state = 'open' AND v.state IN ('confirmed','arrived','in_service') AND v.starts >= ${from} AND v.starts < ${to}`;

/** Every check reads live records and lists what is still open as rows of (id, label). */
function openItems(ctx: Ctx, b: BranchRow, date: string): Record<Exclude<CheckKey, 'staffing'>, Statement> {
  const { start, end } = dayBounds(date, b.time_zone);
  return {
    handover: sql`SELECT id, date AS label FROM day_logs WHERE branch_id = ${b.id} AND kind = 'closing' AND date < ${date} AND acknowledged_at IS NULL AND date = (SELECT MAX(date) FROM day_logs WHERE branch_id = ${b.id} AND kind = 'closing' AND date < ${date})`,
    old_drawer: sql`SELECT id, business_date AS label FROM drawers WHERE branch_id = ${b.id} AND state <> 'closed' AND business_date < ${date}`,
    resets: resets(b),
    equipment: sql`SELECT r.id, r.name AS label FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${b.id} AND a.active = 1 WHERE r.kind <> 'person' AND r.condition = 'fault'`,
    safety_checks: sql`SELECT DISTINCT r.id, r.name AS label FROM equipment_logs l JOIN resources r ON r.id = l.resource_id AND r.condition <> 'retired'
      WHERE l.branch_id = ${b.id} AND l.next_due <= ${date} AND NOT EXISTS (SELECT 1 FROM equipment_logs n WHERE n.resource_id = l.resource_id AND n.topic = l.topic AND n.next_due IS NOT NULL AND (n.at > l.at OR (n.at = l.at AND n.id > l.id)))`,
    visits_to_decide: toDecide(b, start, end),
    drawer: sql`SELECT id, business_date AS label FROM drawers WHERE branch_id = ${b.id} AND state <> 'closed' AND business_date <= ${date}`,
    variance: sql`SELECT id, business_date AS label FROM drawers WHERE branch_id = ${b.id} AND business_date = ${date} AND COALESCE(variance, 0) <> 0 AND trim(note) = ''`,
    in_service: sql`SELECT id, code AS label FROM visits WHERE branch_id = ${b.id} AND starts >= ${start - 86_400} AND starts < ${end} AND state IN ('arrived','in_service')`,
    not_arrived: sql`SELECT id, code AS label FROM visits WHERE branch_id = ${b.id} AND starts >= ${start} AND starts < ${Math.min(end, ctx.now)} AND state = 'confirmed'`,
    invoices: sql`SELECT id, COALESCE(number, '') AS label FROM invoices WHERE branch_id = ${b.id} AND business_date = ${date} AND state IN ('draft','issued','partially_paid')`,
    payments: sql`SELECT id, method AS label FROM tenders WHERE branch_id = ${b.id} AND state = 'pending' AND created_at < ${end}`,
    clocked_in: sql`SELECT s.id, s.name AS label FROM staff s WHERE (SELECT CASE WHEN e.kind = 'out' THEN 0 ELSE 1 END FROM clock_events e
        WHERE e.staff_id = s.id AND e.branch_id = ${b.id} AND e.at >= ${start - 43_200} AND e.at < ${end} AND e.void = 0
          AND NOT EXISTS (SELECT 1 FROM clock_events c WHERE c.corrects = e.id) ORDER BY e.at DESC, e.id DESC LIMIT 1) = 1
        AND NOT EXISTS (SELECT 1 FROM clock_events e WHERE e.staff_id = s.id AND e.branch_id = ${b.id} AND e.kind = 'out' AND e.at >= ${end} AND e.at < ${end + 43_200} AND e.void = 0
          AND NOT EXISTS (SELECT 1 FROM clock_events c WHERE c.corrects = e.id))
        AND EXISTS (SELECT 1 FROM assignments a WHERE a.resource_id = s.id AND a.branch_id = ${b.id})`,
    tomorrow: toDecide(b, end, dayBounds(addDays(date, 1), b.time_zone).end),
  };
}

interface Check {
  key: CheckKey;
  count: number;
  items: { id: string; label: string }[];
}

async function onDuty(ctx: Ctx, b: BranchRow, date: string): Promise<{ id: string; name: string; starts: number; ends: number }[]> {
  const day = dayBounds(date, b.time_zone);
  const people = await ctx.db.all<{ id: string; name: string }>(sql`
    SELECT s.id, s.name FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id} AND a.active = 1
    WHERE s.status = 'active' AND NOT EXISTS (SELECT 1 FROM blocks k WHERE k.resource_id = s.id AND k.released_at IS NULL AND k.starts <= ${day.start} AND k.ends >= ${day.end}) ORDER BY s.name LIMIT 200`);
  const r = await loadRosters(
    ctx,
    people.map((p) => p.id),
    date,
    date,
  );
  return people.flatMap((p) => {
    const open = openOn(r, p.id, b.id, date);
    return open.length ? [{ ...p, starts: open[0]?.start ?? 0, ends: open.at(-1)?.end ?? 0 }] : [];
  });
}

async function runChecks(ctx: Ctx, b: BranchRow, date: string, kind: Kind, team: readonly unknown[]): Promise<Check[]> {
  const all = openItems(ctx, b, date);
  const keys = (kind === 'opening' ? OPENING : CLOSING).filter((k): k is Exclude<CheckKey, 'staffing'> => k !== 'staffing');
  const rows = (await ctx.db.many(keys.map((k) => ({ sql: `${all[k].sql} LIMIT 50`, args: all[k].args })))) as { id: string; label: string }[][];
  const checks: Check[] = keys.map((key, i) => ({ key, count: rows[i]?.length ?? 0, items: (rows[i] ?? []).slice(0, 12) }));
  if (kind === 'opening') checks.push({ key: 'staffing', count: team.length ? 0 : 1, items: [] });
  return checks;
}

/** True while the number of open items is still what the person signing saw. */
function unchanged(ctx: Ctx, b: BranchRow, date: string, checks: readonly Check[]) {
  const all = openItems(ctx, b, date);
  return checks.flatMap((c) =>
    c.key === 'staffing' ? [] : [guard('day_changed', { sql: `(SELECT COUNT(*) FROM (${all[c.key].sql} LIMIT 50)) = ?`, args: [...all[c.key].args, c.count] })],
  );
}

interface LogRow {
  id: string;
  date: string;
  kind: Kind;
  checks: string;
  exceptions: string;
  handover: string;
  at: number;
  signedBy: string | null;
  acknowledgedAt: number | null;
  acknowledgedBy: string | null;
}
const logs = (where: Statement): Statement => ({
  sql: `SELECT d.id, d.date, d.kind, d.checks, d.exceptions, d.handover, d.at, u.name AS signedBy, d.acknowledged_at AS acknowledgedAt, a.name AS acknowledgedBy
    FROM day_logs d LEFT JOIN users u ON u.id = d.actor LEFT JOIN users a ON a.id = d.acknowledged_by WHERE ${where.sql}`,
  args: where.args,
});
const view = (l: LogRow | undefined) =>
  l ? { ...l, checks: json<{ key: CheckKey; count: number }[]>(l.checks, []), exceptions: json<{ key: CheckKey; count: number; reason: string }[]>(l.exceptions, []) } : null;

function checkDate(ctx: Ctx, b: BranchRow, date: string): string {
  const today = toLocal(ctx.now, b.time_zone).date;
  if (!isLocalDate(date)) throw invalid('invalid_date');
  if (date > today) throw invalid('date_too_far');
  return today;
}

export function dayRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/day/:date',
    tag: 'day',
    summary: 'Opening and closing of one day: what is still open, who signed, and the handover from the day before',
    access: 'staff',
    params: () => z.object({ branchId: id, date: localDate }),
    handler: async (ctx, { params }) => {
      need(ctx, 'day.run', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const today = checkDate(ctx, b, params.date);
      const { start, end } = dayBounds(params.date, b.time_zone);
      const next = dayBounds(addDays(params.date, 1), b.time_zone);
      const [team, base] = await Promise.all([
        onDuty(ctx, b, params.date),
        ctx.db.many([
          logs(sql`d.branch_id = ${b.id} AND d.date = ${params.date}`),
          logs(sql`d.branch_id = ${b.id} AND d.kind = 'closing' AND d.date < ${params.date} ORDER BY d.date DESC LIMIT 1`),
          sql`SELECT COUNT(*) AS booked, SUM(state = 'completed') AS completed, SUM(state = 'cancelled') AS cancelled, SUM(state = 'no_show') AS noShow
              FROM visits WHERE branch_id = ${b.id} AND starts >= ${start} AND starts < ${end} AND state NOT IN ('held','expired')`,
          sql`SELECT COUNT(*) AS booked, MIN(starts) AS first FROM visits WHERE branch_id = ${b.id} AND starts >= ${next.start} AND starts < ${next.end} AND state = 'confirmed'`,
        ]),
      ]);
      const [signed, previous, visits, tomorrow] = base as [LogRow[], LogRow[], Record<string, number | null>[], { booked: number; first: number | null }[]];
      const live = params.date >= addDays(today, -1);
      const [opening, closing] = live ? await Promise.all([runChecks(ctx, b, params.date, 'opening', team), runChecks(ctx, b, params.date, 'closing', team)]) : [[], []];
      return {
        date: params.date,
        today,
        /** Older days can be read and printed but no longer signed. */
        signable: live,
        opening: { checks: opening, log: view(signed.find((l) => l.kind === 'opening')) },
        closing: { checks: closing, log: view(signed.find((l) => l.kind === 'closing')) },
        previous: view(previous[0]),
        team,
        visits: { booked: visits[0]?.booked ?? 0, completed: visits[0]?.completed ?? 0, cancelled: visits[0]?.cancelled ?? 0, noShow: visits[0]?.noShow ?? 0 },
        tomorrow: tomorrow[0] ?? { booked: 0, first: null },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/day/:date/sign',
    tag: 'day',
    summary: 'Sign the opening or closing. Anything still open needs a written reason',
    access: 'staff',
    params: () => z.object({ branchId: id, date: localDate }),
    body: () =>
      obj({
        kind: z.enum(['opening', 'closing']),
        exceptions: z
          .array(obj({ key: z.enum([...new Set([...OPENING, ...CLOSING])] as [CheckKey, ...CheckKey[]]), reason: required(300) }))
          .max(20)
          .default([]),
        handover: text(2000).default(''),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, body.kind === 'closing' ? 'day.close' : 'day.run', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const today = checkDate(ctx, b, params.date);
      if (params.date < addDays(today, -1)) throw invalid('date_past');
      const team = body.kind === 'opening' ? await onDuty(ctx, b, params.date) : [];
      const checks = await runChecks(ctx, b, params.date, body.kind, team);
      const open = checks.filter((c) => c.count > 0);
      const unexplained = open.filter((c) => !body.exceptions.some((e) => e.key === c.key));
      if (unexplained.length) throw conflict('day_not_ready', { checks: unexplained.map((c) => c.key) });
      const logId = newId('day');
      return {
        status: 201,
        body: { id: logId },
        write: [
          guard('day_signed', sql`NOT EXISTS (SELECT 1 FROM day_logs WHERE branch_id = ${b.id} AND date = ${params.date} AND kind = ${body.kind})`),
          ...unchanged(ctx, b, params.date, checks),
          insert('day_logs', {
            id: logId,
            branch_id: b.id,
            date: params.date,
            kind: body.kind,
            checks: JSON.stringify(checks.map((c) => ({ key: c.key, count: c.count }))),
            exceptions: JSON.stringify(open.map((c) => ({ key: c.key, count: c.count, reason: body.exceptions.find((e) => e.key === c.key)?.reason ?? '' }))),
            handover: body.handover,
            actor: staff(ctx).userId,
            at: ctx.now,
          }),
        ],
        audit: { action: `day.${body.kind}`, target: logId, branchId: b.id, detail: { date: params.date, exceptions: open.map((c) => c.key) } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/handovers/:id/read',
    tag: 'day',
    summary: 'Confirm that the handover of an earlier day was read',
    access: 'staff',
    params: () => branchParam().extend({ id }),
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'day.run', params.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM day_logs WHERE id = ${params.id} AND branch_id = ${params.branchId} AND kind = 'closing')`),
          sql`UPDATE day_logs SET acknowledged_by = ${actor.userId}, acknowledged_at = ${ctx.now} WHERE id = ${params.id} AND acknowledged_at IS NULL`,
        ],
        audit: { action: 'day.handover_read', target: params.id, branchId: params.branchId },
      };
    },
  });
}
