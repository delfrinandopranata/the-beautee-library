import { addDays, dayBounds, daysBetween, isLocalDate, toCsv, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need, type StaffActor } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, instant, lazy, localDate, obj, read, required, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice, settled, tellApprovers } from '../notices.ts';
import { loadRosters } from './cover.ts';
import { type ClockEntry, type ClockKind, effective, entriesOn, nextKinds, plannedMinutes, workDays } from './hours.ts';
import { branchParam, oneParam } from './products.ts';

const DAY = 86_400;
/** Hours above this count as overtime for people without a roster. */
const PLAIN_DAY = 480;

/** The team member behind an account. Clocking and leave need a place on the team list. */
export function selfStaff(actor: StaffActor): string {
  if (!actor.staffId) throw conflict('not_on_team_list');
  return actor.staffId;
}

interface EntryRow extends ClockEntry {
  reason: string;
  byOther: number;
}

function loadEntries(branchId: string, staffId: string | null, from: number, to: number): Statement {
  return sql`SELECT e.id, e.staff_id AS staffId, e.kind, e.at, e.corrects, e.void, e.reason, e.actor <> COALESCE(s.user_id, '') AS byOther
    FROM staff s JOIN clock_events e ON e.staff_id = s.id
    WHERE e.branch_id = ${branchId} AND e.at >= ${from} AND e.at < ${to} AND (${staffId} IS NULL OR e.staff_id = ${staffId})
      AND EXISTS (SELECT 1 FROM assignments a WHERE a.branch_id = ${branchId} AND a.resource_id = s.id) ORDER BY e.at, e.id LIMIT 5000`;
}

/**
 * Entries of a period. A shift belongs to the day it began, so the search reaches past midnight.
 * A correction may move an entry across the edge, which is why both sides get a day of slack.
 */
async function loadPeriod(ctx: Ctx, branchId: string, zone: string, staffId: string | null, from: string, to: string) {
  const rows = await ctx.db.all<EntryRow>(loadEntries(branchId, staffId, dayBounds(from, zone).start - DAY, dayBounds(to, zone).end + DAY));
  return (id: string) => rows.filter((r) => r.staffId === id);
}

const noTimesheet = (staffId: string, branchId: string, date: string) =>
  guard('timesheet_approved', sql`NOT EXISTS (SELECT 1 FROM timesheets WHERE staff_id = ${staffId} AND branch_id = ${branchId} AND date_from <= ${date} AND date_to >= ${date})`);

type Change = Pick<RequestRow, 'event_id' | 'action' | 'kind' | 'at'>;

/** Working days whose hours a correction would change. A shift past midnight belongs to the day it began, not to the date of the entry. */
function changedDays(entries: readonly ClockEntry[], c: Change, zone: string): string[] {
  const staffId = entries[0]?.staffId ?? '';
  const next: ClockEntry = { id: '~', staffId, kind: c.kind, at: c.at, corrects: c.event_id, void: c.action === 'remove' ? 1 : 0 };
  const [was, now] = [workDays(entries, zone), workDays([...entries, next], zone)].map((days) => new Map(days.map((d) => [d.date, `${d.worked} ${d.breaks} ${d.open}`])));
  return [...new Set([...(was?.keys() ?? []), ...(now?.keys() ?? [])])].filter((d) => was?.get(d) !== now?.get(d));
}

/** None of the days a correction touches may be on an approved timesheet. */
async function daysOpen(ctx: Ctx, branchId: string, zone: string, staffId: string, c: Change, original: number | null): Promise<Guard[]> {
  const entries = await ctx.db.all<EntryRow>(loadEntries(branchId, staffId, Math.min(c.at, original ?? c.at) - 2 * DAY, Math.max(c.at, original ?? c.at) + 2 * DAY));
  const days = changedDays(entries, c, zone);
  return (days.length ? days : [toLocal(c.at, zone).date]).map((d) => noTimesheet(staffId, branchId, d));
}

interface RequestRow {
  id: string;
  staff_id: string;
  event_id: string | null;
  action: 'add' | 'change' | 'remove';
  kind: ClockKind;
  at: number;
  reason: string;
  state: string;
  requested_by: string;
  user_id: string | null;
}

/** The original entry is never touched. The correction points at it and both stay readable. */
function correctionWrites(ctx: Ctx, branchId: string, r: Pick<RequestRow, 'staff_id' | 'event_id' | 'action' | 'kind' | 'at' | 'reason'>, by: string): (Statement | Guard)[] {
  return [
    ...(r.event_id ? [guard('already_corrected', sql`NOT EXISTS (SELECT 1 FROM clock_events WHERE corrects = ${r.event_id})`)] : []),
    insert('clock_events', {
      id: newId('clk'),
      staff_id: r.staff_id,
      branch_id: branchId,
      kind: r.kind,
      at: r.at,
      corrects: r.event_id,
      void: r.action === 'remove' ? 1 : 0,
      reason: r.reason,
      actor: by,
      created_at: ctx.now,
    }),
  ];
}

export interface Sheet {
  days: { date: string; worked: number; breaks: number; open: boolean; planned: number; overtime: number }[];
  worked: number;
  breaks: number;
  overtime: number;
  open: boolean;
}

async function sheets(ctx: Ctx, branchId: string, zone: string, staffIds: readonly string[], from: string, to: string): Promise<Map<string, Sheet>> {
  const [entries, rosters] = await Promise.all([
    loadPeriod(ctx, branchId, zone, staffIds.length === 1 ? (staffIds[0] ?? null) : null, from, to),
    loadRosters(ctx, staffIds, from, to),
  ]);
  return new Map(
    staffIds.map((s) => {
      const rostered = [...rosters.rules, ...rosters.exceptions].some((r) => r.staffId === s && r.branchId === branchId);
      const days = workDays(entries(s), zone)
        .filter((d) => d.date >= from && d.date <= to)
        .map((d) => {
          const planned = rostered ? plannedMinutes(entriesOn(rosters.rules, rosters.exceptions, s, branchId, d.date).rows) : PLAIN_DAY;
          return { ...d, planned, overtime: Math.max(0, d.worked - planned) };
        });
      const sum = (k: 'worked' | 'breaks' | 'overtime') => days.reduce((a, d) => a + d[k], 0);
      return [s, { days, worked: sum('worked'), breaks: sum('breaks'), overtime: sum('overtime'), open: days.some((d) => d.open) }];
    }),
  );
}

const range = lazy(() => z.object({ from: localDate, to: localDate }));
function checkRange(q: { from: string; to: string }): void {
  if (!isLocalDate(q.from) || !isLocalDate(q.to)) throw invalid('invalid_date');
  if (q.from > q.to) throw invalid('date_order');
  if (daysBetween(q.from, q.to) > 31) throw invalid('period_too_long');
}

export function attendanceRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/my-time',
    tag: 'time',
    summary: 'Own hours, clock entries, correction requests and leave. No location is recorded',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'time.own', params.branchId);
      if (!actor.staffId) return { onTeamList: false };
      const b = await getBranch(ctx, params.branchId);
      const today = toLocal(ctx.now, b.time_zone).date;
      const from = addDays(today, -13);
      const year = Number(today.slice(0, 4));
      const [entries, requests, leave, allowance, taken] = (await ctx.db.many([
        loadEntries(b.id, actor.staffId, dayBounds(from, b.time_zone).start, ctx.now + DAY),
        sql`SELECT id, event_id AS eventId, action, kind, at, reason, state FROM clock_requests WHERE staff_id = ${actor.staffId} AND branch_id = ${b.id} ORDER BY created_at DESC LIMIT 20`,
        sql`SELECT id, kind, date_from AS dateFrom, date_to AS dateTo, days, state FROM leave_requests WHERE staff_id = ${actor.staffId} ORDER BY date_from DESC LIMIT 30`,
        sql`SELECT days FROM leave_allowances WHERE staff_id = ${actor.staffId} AND year = ${year}`,
        sql`SELECT COALESCE(SUM(CASE WHEN l.state = 'approved' THEN l.days_in END), 0) AS taken, COALESCE(SUM(CASE WHEN l.state = 'requested' THEN l.days_in END), 0) AS waiting
            FROM (SELECT state, CASE WHEN date_from >= ${`${year}-01-01`} THEN days - days_next ELSE days_next END AS days_in FROM leave_requests
              WHERE staff_id = ${actor.staffId} AND kind = 'annual' AND date_from <= ${`${year}-12-31`} AND date_to >= ${`${year}-01-01`}) l`,
      ])) as [EntryRow[], unknown[], unknown[], { days: number }[], { taken: number; waiting: number }[]];
      const last = effective(entries).at(-1) ?? null;
      return {
        onTeamList: true,
        today,
        last: last && { kind: last.kind, at: last.at },
        next: nextKinds(last?.kind ?? null),
        entries: entries.map((e) => ({ id: e.id, kind: e.kind, at: e.at, corrects: e.corrects, removed: e.void === 1, reason: e.reason })).reverse(),
        days: workDays(entries, b.time_zone).reverse(),
        requests,
        leave,
        balance: { year, allowance: allowance[0]?.days ?? null, taken: taken[0]?.taken ?? 0, waiting: taken[0]?.waiting ?? 0 },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clock',
    tag: 'time',
    summary: 'Clock in, out, or start and end a break, from your own account',
    access: 'staff',
    params: branchParam,
    body: () => obj({ kind: z.enum(['in', 'out', 'break_start', 'break_end']) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.own', params.branchId);
      const staffId = selfStaff(actor);
      // Look at every outlet: nobody can be at work in two of them.
      const rows = await ctx.db.all<EntryRow & { branchId: string }>(sql`
        SELECT id, staff_id AS staffId, kind, at, corrects, void, branch_id AS branchId, reason, 0 AS byOther FROM clock_events WHERE staff_id = ${staffId} AND at > ${ctx.now - 3 * DAY} ORDER BY at LIMIT 200`);
      const live = effective(rows);
      const last = live.at(-1) ?? null;
      if (last && last.kind !== 'out' && last.branchId !== params.branchId) throw conflict('clocked_in_elsewhere');
      if (!nextKinds(last?.kind ?? null).includes(body.kind)) throw conflict('clock_order');
      const entryId = newId('clk');
      return {
        status: 201,
        body: { id: entryId, at: ctx.now },
        write: [
          // Two taps at once: the second sees a newer entry and stops.
          guard('clock_order', sql`(SELECT COUNT(*) FROM clock_events WHERE staff_id = ${staffId} AND at > ${ctx.now - 3 * DAY}) = ${rows.length}`),
          insert('clock_events', {
            id: entryId,
            staff_id: staffId,
            branch_id: params.branchId,
            kind: body.kind,
            at: Math.max(ctx.now, (last?.at ?? 0) + 1),
            actor: actor.userId,
            created_at: ctx.now,
          }),
        ],
        audit: { action: `clock.${body.kind}`, target: staffId, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clock/requests',
    tag: 'time',
    summary: 'Ask to add, change or remove a clock entry. Someone else has to agree',
    access: 'staff',
    params: branchParam,
    body: () =>
      obj({
        action: z.enum(['add', 'change', 'remove']),
        eventId: id.nullable().default(null),
        kind: z.enum(['in', 'out', 'break_start', 'break_end']),
        at: instant,
        reason: required(200),
        /** Managers may correct the hours of someone else at once. */
        staffId: id.nullable().default(null),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = can(ctx, 'time.own', params.branchId) ? need(ctx, 'time.own', params.branchId) : need(ctx, 'time.manage', params.branchId);
      const staffId = body.staffId ?? selfStaff(actor);
      const forOther = staffId !== actor.staffId;
      if (forOther) {
        need(ctx, 'time.manage', params.branchId);
        if (!(await ctx.db.one(sql`SELECT 1 FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${params.branchId} WHERE s.id = ${staffId}`)))
          throw notFound();
      }
      if ((body.action === 'add') !== (body.eventId === null)) throw invalid('invalid_input');
      if (body.at > ctx.now) throw invalid('time_in_future');
      if (body.at < ctx.now - 40 * DAY) throw invalid('too_long_ago');
      const b = await getBranch(ctx, params.branchId);
      const original = body.eventId
        ? await ctx.db.one<{ kind: ClockKind; at: number }>(sql`SELECT kind, at FROM clock_events WHERE id = ${body.eventId} AND staff_id = ${staffId} AND branch_id = ${b.id}`)
        : null;
      if (body.eventId && !original) throw notFound();
      const at = body.action === 'remove' && original ? original.at : body.at;
      const kind = body.action === 'remove' && original ? original.kind : body.kind;
      const open = await daysOpen(ctx, b.id, b.time_zone, staffId, { event_id: body.eventId, action: body.action, kind, at }, original?.at ?? null);
      const requestId = newId('crq');
      return {
        status: 201,
        body: { id: requestId, state: forOther ? 'approved' : 'requested' },
        write: [
          ...open,
          ...(body.eventId
            ? [
                guard('already_corrected', sql`NOT EXISTS (SELECT 1 FROM clock_events WHERE corrects = ${body.eventId})`),
                guard('request_waiting', sql`NOT EXISTS (SELECT 1 FROM clock_requests WHERE event_id = ${body.eventId} AND state = 'requested')`),
              ]
            : []),
          ...(forOther
            ? correctionWrites(ctx, b.id, { staff_id: staffId, event_id: body.eventId, action: body.action, kind, at, reason: body.reason }, actor.userId)
            : [
                insert('clock_requests', {
                  id: requestId,
                  staff_id: staffId,
                  branch_id: b.id,
                  event_id: body.eventId,
                  action: body.action,
                  kind,
                  at,
                  reason: body.reason,
                  requested_by: actor.userId,
                  created_at: ctx.now,
                }),
                ...(await tellApprovers(ctx, 'time.manage', { kind: 'hours_waits', key: `hours_waits:${requestId}`, branchId: b.id, params: { staffId } })),
              ]),
        ],
        audit: { action: forOther ? 'clock.correct' : 'clock.request', target: staffId, branchId: b.id, detail: { action: body.action, kind, at } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clock/requests/:id/decide',
    tag: 'time',
    summary: 'Agree to or decline a correction asked for by someone else',
    access: 'staff',
    params: oneParam,
    body: () => obj({ approve: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = await ctx.db.one<RequestRow & { original_at: number | null }>(
        sql`SELECT r.*, s.user_id, (SELECT at FROM clock_events WHERE id = r.event_id) AS original_at FROM clock_requests r JOIN staff s ON s.id = r.staff_id WHERE r.id = ${params.id} AND r.branch_id = ${b.id}`,
      );
      if (!r) throw notFound();
      if (r.staff_id === actor.staffId || r.requested_by === actor.userId) throw conflict('needs_other_person');
      return {
        body: { ok: true },
        write: [
          guard('already_decided', sql`(SELECT state FROM clock_requests WHERE id = ${r.id}) = 'requested'`),
          sql`UPDATE clock_requests SET state = ${body.approve ? 'approved' : 'declined'}, decided_by = ${actor.userId}, decided_at = ${ctx.now} WHERE id = ${r.id}`,
          ...(body.approve ? [...(await daysOpen(ctx, b.id, b.time_zone, r.staff_id, r, r.original_at)), ...correctionWrites(ctx, b.id, r, r.requested_by)] : []),
          settled(ctx, `hours_waits:${r.id}`),
          ...(r.user_id
            ? [notice(ctx, { audience: 'staff', userId: r.user_id }, { kind: body.approve ? 'clock_approved' : 'clock_declined', key: `clock:${r.id}`, branchId: b.id })]
            : []),
        ],
        audit: { action: body.approve ? 'clock.approve' : 'clock.decline', target: r.staff_id, branchId: b.id, detail: { requestId: r.id } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/attendance',
    tag: 'time',
    summary: 'Hours of the team for a period, requests waiting for an answer and approved timesheets',
    access: 'staff',
    params: branchParam,
    query: range,
    handler: async (ctx, { params, query }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      checkRange(query);
      const b = await getBranch(ctx, params.branchId);
      const year = Number(query.to.slice(0, 4));
      const [people, requests, leave, approved] = (await ctx.db.many([
        sql`SELECT s.id, s.name, s.user_id AS userId, (SELECT days FROM leave_allowances WHERE staff_id = s.id AND year = ${year}) AS allowance,
              (SELECT COALESCE(SUM(CASE WHEN l.date_from >= ${`${year}-01-01`} THEN l.days - l.days_next ELSE l.days_next END), 0) FROM leave_requests l WHERE l.staff_id = s.id AND l.kind = 'annual' AND l.state = 'approved'
                AND l.date_from <= ${`${year}-12-31`} AND l.date_to >= ${`${year}-01-01`}) AS taken
            FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id}
            WHERE s.status = 'active' OR s.ended_at >= ${dayBounds(query.from, b.time_zone).start} ORDER BY s.name LIMIT 200`,
        sql`SELECT r.id, r.action, r.kind, r.at, r.reason, s.name, r.staff_id AS staffId, e.at AS originalAt FROM clock_requests r JOIN staff s ON s.id = r.staff_id LEFT JOIN clock_events e ON e.id = r.event_id
            WHERE r.branch_id = ${b.id} AND r.state = 'requested' ORDER BY r.created_at LIMIT 100`,
        sql`SELECT l.id, l.kind, l.date_from AS dateFrom, l.date_to AS dateTo, l.days, l.state, s.name, l.staff_id AS staffId FROM leave_requests l JOIN staff s ON s.id = l.staff_id
            WHERE l.branch_id = ${b.id} AND (l.state = 'requested' OR (l.state = 'approved' AND l.date_to >= ${toLocal(ctx.now, b.time_zone).date})) ORDER BY l.state = 'approved', l.date_from LIMIT 100`,
        sql`SELECT t.id, t.staff_id AS staffId, t.date_from AS dateFrom, t.date_to AS dateTo, t.worked_minutes AS worked, t.break_minutes AS breaks, t.overtime_minutes AS overtime, t.overtime_approved AS overtimeApproved, u.name AS approvedBy
            FROM timesheets t LEFT JOIN users u ON u.id = t.approved_by WHERE t.branch_id = ${b.id} AND t.date_from <= ${query.to} AND t.date_to >= ${query.from} ORDER BY t.date_from`,
      ])) as [{ id: string; name: string; userId: string | null; allowance: number | null; taken: number }[], { staffId: string }[], { staffId: string }[], { staffId: string }[]];
      const hours = await sheets(
        ctx,
        b.id,
        b.time_zone,
        people.map((p) => p.id),
        query.from,
        query.to,
      );
      return {
        year,
        people: people.map((p) => ({
          id: p.id,
          name: p.name,
          self: p.id === actor.staffId,
          allowance: p.allowance,
          taken: p.taken,
          ...(hours.get(p.id) ?? { days: [], worked: 0, breaks: 0, overtime: 0, open: false }),
          approved: approved.filter((t) => t.staffId === p.id),
        })),
        requests: requests.map((r) => ({ ...r, self: r.staffId === actor.staffId })),
        leave: leave.map((l) => ({ ...l, self: l.staffId === actor.staffId })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/attendance/:id/entries',
    tag: 'time',
    summary: 'Every clock entry of one person, corrected ones included',
    access: 'staff',
    params: oneParam,
    query: range,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'time.manage', params.branchId);
      checkRange(query);
      const b = await getBranch(ctx, params.branchId);
      const { end } = dayBounds(query.to, b.time_zone);
      const found = await ctx.db.all<EntryRow>(loadEntries(b.id, params.id, dayBounds(query.from, b.time_zone).start, end + DAY));
      // A shift that ran past midnight is counted here, so the entries that close it belong here too.
      const live = effective(found);
      const last = live.filter((e) => e.at < end).at(-1);
      const close = last && last.kind !== 'out' ? live.find((e) => e.at >= end && ['in', 'out'].includes(e.kind)) : undefined;
      const until = close?.kind === 'out' ? close.at + 1 : end;
      const rows = found.filter((e) => e.at < until || found.some((x) => x.corrects === e.id && x.at < until));
      return { entries: rows.map((e) => ({ id: e.id, kind: e.kind, at: e.at, corrects: e.corrects, removed: e.void === 1, reason: e.reason, byOther: e.byOther === 1 })) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/timesheets',
    tag: 'time',
    summary: 'Approve the hours of someone else for a period. Overtime is approved separately',
    access: 'staff',
    params: branchParam,
    body: () => obj({ staffId: id, from: localDate, to: localDate, overtime: z.boolean(), expected: z.number().int().min(0) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      checkRange(body);
      if (body.staffId === actor.staffId) throw conflict('needs_other_person');
      const b = await getBranch(ctx, params.branchId);
      if (body.to >= toLocal(ctx.now, b.time_zone).date) throw invalid('period_not_over');
      if (!(await ctx.db.one(sql`SELECT 1 FROM assignments WHERE branch_id = ${b.id} AND resource_id = ${body.staffId}`))) throw notFound();
      // Read before the hours are added up, and as wide as they are read, so nothing can slip in between.
      const [start, end] = [dayBounds(body.from, b.time_zone).start - DAY, dayBounds(body.to, b.time_zone).end + DAY];
      const count = sql`SELECT COUNT(*) AS n FROM clock_events WHERE staff_id = ${body.staffId} AND branch_id = ${b.id} AND at >= ${start} AND at < ${end}`;
      const waiting = sql`FROM clock_requests r LEFT JOIN clock_events e ON e.id = r.event_id
        WHERE r.staff_id = ${body.staffId} AND r.branch_id = ${b.id} AND r.state = 'requested' AND ((r.at >= ${start} AND r.at < ${end}) OR (e.at >= ${start} AND e.at < ${end}))`;
      const [counted, asked, entries] = (await ctx.db.many([
        count,
        { sql: `SELECT r.event_id, r.action, r.kind, r.at ${waiting.sql}`, args: waiting.args },
        loadEntries(b.id, body.staffId, start, end),
      ])) as [{ n: number }[], Change[], EntryRow[]];
      if (asked.some((c) => changedDays(entries, c, b.time_zone).some((d) => d >= body.from && d <= body.to))) throw conflict('request_waiting');
      const sheet = (await sheets(ctx, b.id, b.time_zone, [body.staffId], body.from, body.to)).get(body.staffId);
      if (!sheet || sheet.open) throw conflict('missing_clock_out');
      // The manager agrees to the figure on their screen, not to whatever it became since.
      if (sheet.worked !== body.expected) throw conflict('hours_changed', { worked: sheet.worked });
      return {
        status: 201,
        body: { worked: sheet.worked, overtime: sheet.overtime },
        write: [
          guard(
            'timesheet_approved',
            sql`NOT EXISTS (SELECT 1 FROM timesheets WHERE staff_id = ${body.staffId} AND branch_id = ${b.id} AND date_from <= ${body.to} AND date_to >= ${body.from})`,
          ),
          guard('request_waiting', { sql: `(SELECT COUNT(*) ${waiting.sql}) = ?`, args: [...waiting.args, asked.length] }),
          guard('hours_changed', { sql: `(${count.sql}) = ?`, args: [...count.args, counted[0]?.n ?? 0] }),
          insert('timesheets', {
            id: newId('tms'),
            staff_id: body.staffId,
            branch_id: b.id,
            date_from: body.from,
            date_to: body.to,
            worked_minutes: sheet.worked,
            break_minutes: sheet.breaks,
            overtime_minutes: sheet.overtime,
            overtime_approved: body.overtime ? 1 : 0,
            approved_by: actor.userId,
            approved_at: ctx.now,
          }),
        ],
        audit: { action: 'timesheet.approve', target: body.staffId, branchId: b.id, detail: { from: body.from, to: body.to, worked: sheet.worked, overtime: sheet.overtime } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/timesheets/:id/reopen',
    tag: 'time',
    summary: 'Take back the approval of someone else’s hours, so a mistake can still be corrected. Not once the hours stand on a closed pay statement',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      const t = await ctx.db.one<{ staff_id: string; date_from: string; date_to: string; worked_minutes: number; overtime_minutes: number; approved_by: string }>(
        sql`SELECT staff_id, date_from, date_to, worked_minutes, overtime_minutes, approved_by FROM timesheets WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!t) throw notFound();
      if (t.staff_id === actor.staffId) throw conflict('needs_other_person');
      return {
        body: { ok: true },
        write: [
          guard('stale_version', sql`EXISTS (SELECT 1 FROM timesheets WHERE id = ${params.id})`),
          guard(
            'hours_in_payout',
            sql`NOT EXISTS (SELECT 1 FROM payout_periods p JOIN payout_statements s ON s.period_id = p.id AND s.staff_id = ${t.staff_id}
              WHERE p.branch_id = ${params.branchId} AND p.state <> 'open' AND p.date_from <= ${t.date_from} AND p.date_to >= ${t.date_to})`,
          ),
          sql`DELETE FROM timesheets WHERE id = ${params.id}`,
        ],
        audit: {
          action: 'timesheet.reopen',
          target: t.staff_id,
          branchId: params.branchId,
          detail: { from: t.date_from, to: t.date_to, worked: t.worked_minutes, overtime: t.overtime_minutes, approvedBy: t.approved_by },
        },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/timesheets/export',
    tag: 'time',
    summary: 'Approved hours as a spreadsheet file',
    access: 'staff',
    params: branchParam,
    query: range,
    handler: async (ctx, { params, query }) => {
      if (!can(ctx, 'time.manage', params.branchId) && !can(ctx, 'payouts.manage', params.branchId)) throw forbidden();
      checkRange(query);
      const rows = await ctx.db.all<Record<string, string | number>>(sql`
        SELECT s.name, t.date_from, t.date_to, t.worked_minutes, t.break_minutes, t.overtime_minutes, t.overtime_approved, u.name AS approved_by
        FROM timesheets t JOIN staff s ON s.id = t.staff_id LEFT JOIN users u ON u.id = t.approved_by
        WHERE t.branch_id = ${params.branchId} AND t.date_from <= ${query.to} AND t.date_to >= ${query.from} ORDER BY s.name, t.date_from LIMIT 2000`);
      const head =
        ctx.locale === 'en'
          ? ['Name', 'From', 'To', 'Minutes worked', 'Break minutes', 'Overtime minutes', 'Overtime approved', 'Approved by']
          : ['Nama', 'Dari', 'Sampai', 'Menit kerja', 'Menit istirahat', 'Menit lembur', 'Lembur disetujui', 'Disetujui oleh'];
      const [yes, no] = ctx.locale === 'en' ? ['yes', 'no'] : ['ya', 'tidak'];
      const csv = toCsv(
        head,
        rows.map((r) => [
          r.name ?? '',
          r.date_from ?? '',
          r.date_to ?? '',
          r.worked_minutes ?? 0,
          r.break_minutes ?? 0,
          r.overtime_minutes ?? 0,
          (r.overtime_approved ? yes : no) ?? '',
          r.approved_by ?? '',
        ]),
      );
      return new Response(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="hours-${query.from}-${query.to}.csv"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    },
  });
}
