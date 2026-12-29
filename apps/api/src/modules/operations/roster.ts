import { addDays, clock, dayBounds, isLocalDate, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insertMany, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, localDate, obj, read, write } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';
import { calendarFile, placeOf } from '../calendar-file.ts';
import { bumpSchedule, flag } from '../scheduling-writes.ts';
import { selfStaff } from './attendance.ts';
import { datesBetween, doubleBooked, loadRosters, personClaims, type Rosters, settle, uncovered } from './cover.ts';
import { entriesOn, openMinutes, plannedMinutes } from './hours.ts';
import { branchParam } from './products.ts';
import { hoursOf, tellHours } from './roster-news.ts';

/** Free when nothing is planned, even if the weekly pattern says otherwise. */
const dayRows = (branchId: string, staffId: string, date: string, entries: readonly { kind: string; starts: number; ends: number }[]) =>
  (entries.length ? entries : [{ kind: 'off', starts: 0, ends: 1440 }]).map(({ kind, starts, ends }) => ({
    id: newId('rex'),
    staffId,
    branchId,
    date,
    kind,
    starts,
    ends,
    note: '',
  }));

/** Put new hours on some dates for some people, with the visits that lose their cover and news for whoever's hours change. */
async function replaceHours(
  ctx: Ctx,
  b: BranchRow,
  ids: readonly string[],
  dates: readonly string[],
  target: Rosters,
  rows: ReturnType<typeof dayRows>,
  kind: 'shift_day' | 'shift_week',
) {
  const [from = '', to = from] = [dates[0], dates.at(-1)];
  const before = { ...target };
  target.exceptions = [...target.exceptions.filter((e) => e.branchId !== b.id || !dates.includes(e.date) || !ids.includes(e.staffId)), ...rows];
  for (const staffId of ids) {
    const clash = doubleBooked(target, staffId, b.id, [...dates]);
    if (clash) throw invalid('roster_other_outlet', { staffId, date: clash });
  }
  const [start, end] = [dayBounds(from, b.time_zone).start, dayBounds(to, b.time_zone).end];
  const visits = uncovered(target, b.id, await personClaims(ctx, b.id, [...ids], start, end));
  // Single days are told one by one, because the days between them stay as they are.
  const about = kind === 'shift_day' ? dates.map((d) => ({ from: d, to: d, dates: [d] })) : [{ from, to, dates }];
  const news = (await Promise.all(about.map((a) => tellHours(ctx, b, ids, before, target, { kind, from: a.from, to: a.to }, a.dates)))).flat();
  const list = JSON.stringify(ids);
  return {
    visits,
    write: [
      guard('date_past', sql`${end} > ${ctx.now}`),
      sql`DELETE FROM roster_exceptions WHERE branch_id = ${b.id} AND date IN (SELECT value FROM json_each(${JSON.stringify(dates)})) AND staff_id IN (SELECT value FROM json_each(${list}))`,
      ...insertMany(
        'roster_exceptions',
        ['id', 'branch_id', 'staff_id', 'date', 'kind', 'starts', 'ends', 'note'],
        rows.map((r) => [r.id, r.branchId, r.staffId, r.date, r.kind, r.starts, r.ends, r.note]),
      ),
      settle(
        ctx,
        'roster_changed',
        sql`resource_id IN (SELECT value FROM json_each(${list})) AND branch_id = ${b.id} AND reason = 'roster' AND visit_id IN (SELECT id FROM visits WHERE branch_id = ${b.id} AND starts >= ${start} AND starts < ${end})`,
      ),
      ...flag(b.id, visits, 'roster', newId('rst')),
      bumpSchedule(),
      ...news,
    ],
  };
}

/** Two shifts that people trade lie at most this far apart. */
const MOST_DAYS_BETWEEN = 31;

/**
 * Two people trade their hours of one day, or each takes a shift of the other on two days. With `agreed`, the second
 * takes over exactly that shift and has to be free.
 */
export async function tradeHours(ctx: Ctx, b: BranchRow, body: { date: string; first: string; second: string; back: string | null; agreed?: string }) {
  const ids = [body.first, body.second];
  const dates = [body.date, ...(body.back ? [body.back] : [])].sort();
  const [from = body.date, to = from] = [dates[0], dates.at(-1)];
  if (Date.parse(to) - Date.parse(from) > MOST_DAYS_BETWEEN * 86_400_000) throw invalid('range_too_long');
  const [people, away] = (await ctx.db.many([
    sql`SELECT s.id, s.last_day AS lastDay FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id} AND a.active = 1
      WHERE s.status = 'active' AND s.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
    sql`SELECT staff_id AS staffId, date_from AS dateFrom, date_to AS dateTo FROM leave_requests
      WHERE state = 'approved' AND staff_id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) AND date_to >= ${from} AND date_from <= ${to}`,
  ])) as [{ id: string; lastDay: string | null }[], { staffId: string; dateFrom: string; dateTo: string }[]];
  if (people.length !== 2) throw notFound();
  const target = await loadRosters(ctx, ids, addDays(from, -1), addDays(to, 1));
  if (body.agreed !== undefined) {
    if (hoursOf(target, body.first, b.id, body.date) !== body.agreed) throw conflict('cover_changed');
    if (hoursOf(target, body.second, b.id, body.date)) throw conflict('swap_busy');
  }
  const hours = (staffId: string, date: string) => entriesOn(target.rules, target.exceptions, staffId, b.id, date).rows.filter((e) => e.kind !== 'off');
  const next = dates.flatMap((date) => [
    { staffId: body.first, date, entries: hours(body.second, date) },
    { staffId: body.second, date, entries: hours(body.first, date) },
  ]);
  if (body.back) {
    // Each gives one shift and takes one, so whoever takes a shift has to be free that day.
    const [given, taken] = [
      { from: hours(body.first, body.date), to: hours(body.second, body.date) },
      { from: hours(body.second, body.back), to: hours(body.first, body.back) },
    ];
    if (given.to.length || taken.to.length) throw conflict('swap_busy');
    if (!given.from.length || !taken.from.length) throw conflict('nothing_to_swap');
  } else if (next.every((n) => n.entries.length === 0)) throw conflict('nothing_to_swap');
  // Whoever takes over hours has to be there.
  const absent = (staffId: string, date: string) =>
    away.some((a) => a.staffId === staffId && a.dateFrom <= date && date <= a.dateTo) || people.some((p) => p.id === staffId && p.lastDay !== null && p.lastDay < date);
  if (next.some((n) => n.entries.length && absent(n.staffId, n.date))) throw conflict('swap_away');
  const rows = next.flatMap((n) => dayRows(b.id, n.staffId, n.date, n.entries));
  const { visits, write } = await replaceHours(ctx, b, ids, dates, target, rows, 'shift_day');
  return { visits, write: [guard('date_past', sql`${dayBounds(from, b.time_zone).end} > ${ctx.now}`), ...write] };
}

/** How far ahead someone says which days they would rather be off. */
const WISH_DAYS = 90;

/** How far ahead a calendar file goes. */
const CALENDAR_DAYS = 28;

/** The own hours of some days in every outlet someone works in, with their leave and the days an outlet is closed. */
async function ownDays(ctx: Ctx, staffId: string, from: string, count: number) {
  if (!isLocalDate(from)) throw invalid('invalid_date');
  const to = addDays(from, count - 1);
  const r = await loadRosters(ctx, [staffId], from, to);
  const [outlets, closures, away] = (await ctx.db.many([
    sql`SELECT b.id, b.name, b.address, b.city, b.time_zone, s.last_day AS lastDay FROM assignments a JOIN branches b ON b.id = a.branch_id JOIN staff s ON s.id = a.resource_id WHERE a.resource_id = ${staffId} AND a.active = 1 ORDER BY b.name`,
    sql`SELECT branch_id AS branchId, date_from AS dateFrom, date_to AS dateTo FROM branch_closures WHERE date_to >= ${from} AND date_from <= ${to}`,
    sql`SELECT date_from AS dateFrom, date_to AS dateTo, state FROM leave_requests WHERE staff_id = ${staffId} AND state IN ('requested','approved') AND date_to >= ${from} AND date_from <= ${to}`,
  ])) as [
    (Pick<BranchRow, 'id' | 'name' | 'address' | 'city' | 'time_zone'> & { lastDay: string | null })[],
    { branchId: string; dateFrom: string; dateTo: string }[],
    { dateFrom: string; dateTo: string; state: string }[],
  ];
  const covers = (date: string) => (x: { dateFrom: string; dateTo: string }) => x.dateFrom <= date && date <= x.dateTo;
  return datesBetween(from, to).map((date) => ({
    date,
    leave: away.find(covers(date))?.state ?? null,
    shifts: outlets
      .filter((o) => !(o.lastDay && o.lastDay < date))
      .flatMap((outlet) => {
        const { rows, changed } = entriesOn(r.rules, r.exceptions, staffId, outlet.id, date);
        if (rows.length === 0) return [];
        const entries = rows.map(({ kind, starts, ends }) => ({ kind, starts, ends })).sort((x, y) => x.starts - y.starts);
        return [{ outlet, changed, entries, closed: closures.some((c) => c.branchId === outlet.id && covers(date)(c)) }];
      }),
  }));
}

export function rosterRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/roster',
    tag: 'team',
    summary: 'One week as it will be worked, with leave, opening hours and how many people are on at a time',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ from: localDate }),
    handler: async (ctx, { params, query }) => {
      if (!can(ctx, 'staff.read', params.branchId)) throw forbidden();
      if (!isLocalDate(query.from)) throw invalid('invalid_date');
      const b = await getBranch(ctx, params.branchId);
      const to = addDays(query.from, 6);
      const dates = datesBetween(query.from, to);
      const manages = can(ctx, 'roster.manage', b.id);
      const [people, hours, closures, away, wishes] = (await ctx.db.many([
        sql`SELECT s.id, s.name, s.last_day AS lastDay FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id} AND a.active = 1 WHERE s.status = 'active' ORDER BY s.name LIMIT 200`,
        sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id} ORDER BY weekday, opens`,
        sql`SELECT date_from, date_to FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= ${query.from} AND date_from <= ${to}`,
        sql`SELECT l.staff_id AS staffId, l.date_from AS dateFrom, l.date_to AS dateTo, l.state FROM leave_requests l JOIN assignments a ON a.resource_id = l.staff_id AND a.branch_id = ${b.id}
            WHERE l.state IN ('requested','approved') AND l.date_to >= ${query.from} AND l.date_from <= ${to}`,
        // Wishes are between the person and whoever plans the roster.
        sql`SELECT w.staff_id AS staffId, w.date FROM roster_wishes w JOIN assignments a ON a.resource_id = w.staff_id AND a.branch_id = ${b.id}
            WHERE ${manages ? 1 : 0} = 1 AND w.date >= ${query.from} AND w.date <= ${to}`,
      ])) as [
        { id: string; name: string; lastDay: string | null }[],
        { weekday: number; opens: number; closes: number }[],
        { date_from: string; date_to: string }[],
        { staffId: string; dateFrom: string; dateTo: string; state: string }[],
        { staffId: string; date: string }[],
      ];
      const r = await loadRosters(
        ctx,
        people.map((p) => p.id),
        query.from,
        to,
      );
      const cells = people.map((p) => ({
        id: p.id,
        name: p.name,
        lastDay: p.lastDay,
        /** Paid minutes of the week in this outlet, without breaks, leave and closed days. */
        planned: dates
          .filter((d) => !(p.lastDay && p.lastDay < d) && !closures.some((c) => c.date_from <= d && d <= c.date_to))
          .filter((d) => !away.some((a) => a.staffId === p.id && a.state === 'approved' && a.dateFrom <= d && d <= a.dateTo))
          .reduce((sum, d) => sum + plannedMinutes(entriesOn(r.rules, r.exceptions, p.id, b.id, d).rows), 0),
        days: dates.map((date) => {
          const { rows, changed } = entriesOn(r.rules, r.exceptions, p.id, b.id, date);
          const leave = away.find((a) => a.staffId === p.id && a.dateFrom <= date && date <= a.dateTo);
          const other = [...r.zones.keys()].some((o) => o !== b.id && entriesOn(r.rules, r.exceptions, p.id, o, date).rows.some((x) => x.kind === 'work'));
          return {
            date,
            changed,
            leave: leave?.state ?? null,
            elsewhere: other,
            wish: wishes.some((w) => w.staffId === p.id && w.date === date),
            entries: rows.map(({ kind, starts, ends }) => ({ kind, starts, ends })),
          };
        }),
      }));
      return {
        dates: dates.map((date) => {
          const closed = closures.some((c) => c.date_from <= date && date <= c.date_to);
          const open = closed ? [] : hours.filter((h) => h.weekday === new Date(`${date}T00:00:00Z`).getUTCDay());
          // The quietest moment while the outlet is open shows where cover is missing.
          const on = cells.flatMap((c) => {
            const d = c.days.find((x) => x.date === date);
            return d && d.leave !== 'approved' && !(c.lastDay && c.lastDay < date) ? [openMinutes(d.entries)] : [];
          });
          const cover: { starts: number; ends: number; people: number }[] = [];
          for (const h of open)
            for (let m = h.opens; m < h.closes; m += 30) {
              const n = on.filter((w) => w.some((i) => i.start <= m && m < i.end)).length;
              const last = cover.at(-1);
              const ends = Math.min(m + 30, h.closes);
              if (last && last.people === n && last.ends === m) last.ends = ends;
              else cover.push({ starts: m, ends, people: n });
            }
          return { date, open: open.map((h) => ({ starts: h.opens, ends: h.closes })), cover };
        }),
        people: cells,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/my-roster',
    tag: 'time',
    summary: 'The own planned hours of one week, in every outlet the person works in. Nobody else is shown',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ from: localDate }),
    handler: async (ctx, { params, query }) => {
      const staffId = selfStaff(need(ctx, 'time.own', params.branchId));
      let planned = 0;
      const [own, wishes] = await Promise.all([
        ownDays(ctx, staffId, query.from, 7),
        ctx.db.all<{ date: string }>(sql`SELECT date FROM roster_wishes WHERE staff_id = ${staffId} AND date >= ${query.from} AND date <= ${addDays(query.from, 6)}`),
      ]);
      const days = own.map(({ date, leave, shifts }) => ({
        date,
        leave,
        wish: wishes.some((w) => w.date === date),
        shifts: shifts.map(({ outlet, closed, changed, entries }) => {
          if (!closed && leave !== 'approved') planned += plannedMinutes(entries);
          return { branch: outlet.id === params.branchId ? null : outlet.name, closed, changed, entries };
        }),
      }));
      return { days, planned };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/my-roster/wishes',
    tag: 'time',
    summary: 'The days of one week on which you would rather be off. Whoever plans the roster sees them; no hours change',
    access: 'staff',
    params: branchParam,
    body: () => obj({ from: localDate, days: z.array(localDate).max(7) }),
    handler: async (ctx, { params, body }) => {
      const staffId = selfStaff(need(ctx, 'time.own', params.branchId));
      if (![body.from, ...body.days].every(isLocalDate)) throw invalid('invalid_date');
      const today = toLocal(ctx.now, (await getBranch(ctx, params.branchId)).time_zone).date;
      const to = addDays(body.from, 6);
      if (to <= today || body.from > addDays(today, WISH_DAYS)) throw invalid('invalid_date');
      if (body.days.some((d) => d <= today || d < body.from || d > to)) throw invalid('invalid_date');
      return {
        body: { ok: true },
        write: [
          // What has passed is no longer a wish, and days of this week that are not named are taken back.
          sql`DELETE FROM roster_wishes WHERE staff_id = ${staffId} AND (date < ${today} OR (date > ${today} AND date >= ${body.from} AND date <= ${to}))`,
          ...insertMany(
            'roster_wishes',
            ['staff_id', 'date', 'created_at'],
            [...new Set(body.days)].map((d) => [staffId, d, ctx.now]),
          ),
        ],
        audit: { action: 'roster.wish', target: staffId, branchId: params.branchId, detail: { from: body.from, days: new Set(body.days).size } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/my-roster/calendar',
    tag: 'time',
    summary: 'Calendar file with the own shifts of four weeks. It holds times and outlets only, no visits or clients',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ from: localDate }),
    handler: async (ctx, { params, query }) => {
      const staffId = selfStaff(need(ctx, 'time.own', params.branchId));
      const en = ctx.locale === 'en';
      const events = (await ownDays(ctx, staffId, query.from, CALENDAR_DAYS)).flatMap(({ date, leave, shifts }) =>
        shifts
          .filter((s) => !s.closed && leave !== 'approved')
          .flatMap(({ outlet, entries }) => {
            const start = dayBounds(date, outlet.time_zone).start;
            const breaks = entries.filter((e) => e.kind === 'break').map((e) => `${clock(e.starts)}–${clock(e.ends)}`);
            return entries
              .filter((e) => e.kind === 'work')
              .map((e, n) => ({
                id: `shift-${staffId}-${outlet.id}-${date}-${n}`,
                sequence: ctx.now,
                starts: start + e.starts * 60,
                ends: start + e.ends * 60,
                zone: outlet.time_zone,
                title: `${en ? 'Shift' : 'Jadwal kerja'}, The Beautee Library ${outlet.name}`,
                note: breaks.length ? `${en ? 'Break' : 'Istirahat'} ${breaks.join(', ')}` : '',
                place: placeOf(outlet),
              }));
          }),
      );
      return { shifts: events.length, name: `shifts-${query.from}.ics`, ics: calendarFile(ctx.now, 'Shifts', events) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/roster/copy',
    tag: 'team',
    summary: 'Copy one week as worked onto another week. Leave in the target week still counts',
    access: 'staff',
    params: branchParam,
    body: () => obj({ from: localDate, to: localDate }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'roster.manage', params.branchId);
      if (!isLocalDate(body.from) || !isLocalDate(body.to)) throw invalid('invalid_date');
      if (Math.abs(Date.parse(body.to) - Date.parse(body.from)) < 7 * 86_400_000) throw invalid('weeks_overlap');
      const b = await getBranch(ctx, params.branchId);
      const people = await ctx.db.all<{ id: string }>(
        sql`SELECT s.id FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id} AND a.active = 1 WHERE s.status = 'active' LIMIT 200`,
      );
      const ids = people.map((p) => p.id);
      const source = await loadRosters(ctx, ids, body.from, addDays(body.from, 6));
      const target = await loadRosters(ctx, ids, addDays(body.to, -1), addDays(body.to, 7));
      const targetDates = datesBetween(body.to, addDays(body.to, 6));
      const rows = ids.flatMap((staffId) =>
        targetDates.flatMap((date, i) => dayRows(b.id, staffId, date, entriesOn(source.rules, source.exceptions, staffId, b.id, addDays(body.from, i)).rows)),
      );
      const { visits, write } = await replaceHours(ctx, b, ids, targetDates, target, rows, 'shift_week');
      return {
        body: { ok: true, affected: visits },
        write,
        audit: { action: 'roster.copy', target: b.id, branchId: b.id, detail: { from: body.from, to: body.to, affected: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/roster/swap',
    tag: 'team',
    summary: 'Two people trade their hours of one day, or each takes a shift of the other on two different days. Someone who is free takes over the shift',
    access: 'staff',
    params: branchParam,
    body: () => obj({ date: localDate, first: id, second: id, back: localDate.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'roster.manage', params.branchId);
      if (![body.date, body.back ?? body.date].every(isLocalDate)) throw invalid('invalid_date');
      if (body.first === body.second || body.back === body.date) throw invalid('invalid_reference');
      const b = await getBranch(ctx, params.branchId);
      const { visits, write } = await tradeHours(ctx, b, body);
      return {
        body: { affected: visits },
        write,
        audit: [body.first, body.second].map((target) => ({
          action: 'roster.swap',
          target,
          branchId: b.id,
          detail: { date: body.date, ...(body.back ? { back: body.back } : {}), affected: visits.length },
        })),
      };
    },
  });
}
