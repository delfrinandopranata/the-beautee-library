import { addDays, dayBounds, isLocalDate } from '@tbl/domain';
import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insertMany, sql } from '../../core/db.ts';
import { forbidden, invalid } from '../../core/errors.ts';
import { type App, localDate, obj, read, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { bumpSchedule, flag } from '../scheduling-writes.ts';
import { selfStaff } from './attendance.ts';
import { datesBetween, doubleBooked, loadRosters, personClaims, settle, uncovered } from './cover.ts';
import { entriesOn, openMinutes, plannedMinutes } from './hours.ts';
import { branchParam } from './products.ts';
import { tellHours } from './roster-news.ts';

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
      const [people, hours, closures, away] = (await ctx.db.many([
        sql`SELECT s.id, s.name, s.last_day AS lastDay FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${b.id} AND a.active = 1 WHERE s.status = 'active' ORDER BY s.name LIMIT 200`,
        sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id} ORDER BY weekday, opens`,
        sql`SELECT date_from, date_to FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= ${query.from} AND date_from <= ${to}`,
        sql`SELECT l.staff_id AS staffId, l.date_from AS dateFrom, l.date_to AS dateTo, l.state FROM leave_requests l JOIN assignments a ON a.resource_id = l.staff_id AND a.branch_id = ${b.id}
            WHERE l.state IN ('requested','approved') AND l.date_to >= ${query.from} AND l.date_from <= ${to}`,
      ])) as [
        { id: string; name: string; lastDay: string | null }[],
        { weekday: number; opens: number; closes: number }[],
        { date_from: string; date_to: string }[],
        { staffId: string; dateFrom: string; dateTo: string; state: string }[],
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
        days: dates.map((date) => {
          const { rows, changed } = entriesOn(r.rules, r.exceptions, p.id, b.id, date);
          const leave = away.find((a) => a.staffId === p.id && a.dateFrom <= date && date <= a.dateTo);
          const other = [...r.zones.keys()].some((o) => o !== b.id && entriesOn(r.rules, r.exceptions, p.id, o, date).rows.some((x) => x.kind === 'work'));
          return {
            date,
            changed,
            leave: leave?.state ?? null,
            elsewhere: other,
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
      if (!isLocalDate(query.from)) throw invalid('invalid_date');
      const to = addDays(query.from, 6);
      const r = await loadRosters(ctx, [staffId], query.from, to);
      const [outlets, closures, away] = (await ctx.db.many([
        sql`SELECT b.id, b.name, s.last_day AS lastDay FROM assignments a JOIN branches b ON b.id = a.branch_id JOIN staff s ON s.id = a.resource_id WHERE a.resource_id = ${staffId} AND a.active = 1 ORDER BY b.name`,
        sql`SELECT branch_id AS branchId, date_from AS dateFrom, date_to AS dateTo FROM branch_closures WHERE date_to >= ${query.from} AND date_from <= ${to}`,
        sql`SELECT date_from AS dateFrom, date_to AS dateTo, state FROM leave_requests WHERE staff_id = ${staffId} AND state IN ('requested','approved') AND date_to >= ${query.from} AND date_from <= ${to}`,
      ])) as [
        { id: string; name: string; lastDay: string | null }[],
        { branchId: string; dateFrom: string; dateTo: string }[],
        { dateFrom: string; dateTo: string; state: string }[],
      ];
      const covers = (date: string) => (x: { dateFrom: string; dateTo: string }) => x.dateFrom <= date && date <= x.dateTo;
      let planned = 0;
      const days = datesBetween(query.from, to).map((date) => {
        const leave = away.find(covers(date))?.state ?? null;
        const shifts = outlets
          .filter((o) => !(o.lastDay && o.lastDay < date))
          .flatMap((o) => {
            const { rows, changed } = entriesOn(r.rules, r.exceptions, staffId, o.id, date);
            const closed = closures.some((c) => c.branchId === o.id && covers(date)(c));
            if (!closed && leave !== 'approved') planned += plannedMinutes(rows);
            if (rows.length === 0) return [];
            const entries = rows.map(({ kind, starts, ends }) => ({ kind, starts, ends })).sort((x, y) => x.starts - y.starts);
            return [{ branch: o.id === params.branchId ? null : o.name, closed, changed, entries }];
          });
        return { date, leave, shifts };
      });
      return { days, planned };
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
        targetDates.flatMap((date, i) => {
          const { rows: entries } = entriesOn(source.rules, source.exceptions, staffId, b.id, addDays(body.from, i));
          // A free day in the source stays free, even if the weekly pattern says otherwise.
          const copy = entries.length ? entries : [{ kind: 'off', starts: 0, ends: 1440 }];
          return copy.map(({ kind, starts, ends }) => ({ id: newId('rex'), staffId, branchId: b.id, date, kind, starts, ends, note: '' }));
        }),
      );
      const before = { ...target };
      target.exceptions = [...target.exceptions.filter((e) => e.branchId !== b.id || !targetDates.includes(e.date)), ...rows];
      for (const staffId of ids) {
        const clash = doubleBooked(target, staffId, b.id, targetDates);
        if (clash) throw invalid('roster_other_outlet', { staffId, date: clash });
      }
      const [start, end] = [dayBounds(body.to, b.time_zone).start, dayBounds(addDays(body.to, 6), b.time_zone).end];
      const visits = uncovered(target, b.id, await personClaims(ctx, b.id, ids, start, end));
      const news = await tellHours(ctx, b, ids, before, target, { kind: 'shift_week', from: body.to, to: addDays(body.to, 6) }, targetDates);
      return {
        body: { ok: true, affected: visits },
        write: [
          guard('date_past', sql`${end} > ${ctx.now}`),
          sql`DELETE FROM roster_exceptions WHERE branch_id = ${b.id} AND date BETWEEN ${body.to} AND ${addDays(body.to, 6)} AND staff_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
          ...insertMany(
            'roster_exceptions',
            ['id', 'branch_id', 'staff_id', 'date', 'kind', 'starts', 'ends', 'note'],
            rows.map((r) => [r.id, r.branchId, r.staffId, r.date, r.kind, r.starts, r.ends, r.note]),
          ),
          settle(
            ctx,
            'roster_changed',
            sql`branch_id = ${b.id} AND reason = 'roster' AND visit_id IN (SELECT id FROM visits WHERE branch_id = ${b.id} AND starts >= ${start} AND starts < ${end})`,
          ),
          ...flag(b.id, visits, 'roster', newId('rst')),
          bumpSchedule(),
          ...news,
        ],
        audit: { action: 'roster.copy', target: b.id, branchId: b.id, detail: { from: body.from, to: body.to, affected: visits.length } },
      };
    },
  });
}
