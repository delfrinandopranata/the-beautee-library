import { addDays, CANCEL_WHY, type CancelWhy, dayBounds, type Interval, mergeIntervals, subtractIntervals, zoneOffset } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { entriesOn, openMinutes, type RosterException, type RosterRule } from '../operations/hours.ts';
import { type Range, rangeOf, rangeQuery, ratio } from './range.ts';

const minutes = (list: readonly Interval[]) => Math.round(list.reduce((a, i) => a + i.end - i.start, 0) / 60);
/** The parts of `a` that also lie in `b`. */
const inside = (a: readonly Interval[], b: readonly Interval[]) => subtractIntervals(mergeIntervals(a), subtractIntervals(mergeIntervals(a), mergeIntervals(b)));
const group = <T extends { resource: string }>(rows: readonly T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const list = m.get(r.resource);
    if (list) list.push(r);
    else m.set(r.resource, [r]);
  }
  return m;
};

interface Claim {
  resource: string;
  starts: number;
  ends: number;
  /** When the client's own time ends. What a claim holds after that is cleaning. */
  done: number;
}
interface Block {
  resource: string;
  kind: string;
  starts: number;
  ends: number;
}
interface Unit {
  id: string;
  kind: 'person' | 'chair';
  name: string;
}
const serving = (list: readonly Claim[]) => mergeIntervals(list.filter((x) => x.starts < x.done).map((x) => ({ start: x.starts, end: Math.min(x.ends, x.done) })));
interface Slot {
  weekday: number;
  hour: number;
  staffed: number;
  booked: number;
}
/** Adds up rostered and booked time by day of the week and hour of the outlet's clock. */
function weekSlots(r: Range, zone: string) {
  const slots = new Map<number, Slot>();
  const first = zoneOffset(r.start, zone);
  // Where clocks do not change, the zone table is read once and not for every hour.
  const steady = zoneOffset(r.end, zone) === first && zoneOffset((r.start + r.end) / 2, zone) === first;
  const add = (kind: 'staffed' | 'booked', list: readonly Interval[]) => {
    for (const i of list) {
      for (let t = i.start; t < i.end; ) {
        const wall = t + (steady ? first : zoneOffset(t, zone));
        const hours = Math.floor(wall / 3600);
        const next = Math.min(i.end, t + (hours + 1) * 3600 - wall);
        // 1 January 1970 was a Thursday.
        const weekday = (Math.floor(hours / 24) + 4) % 7;
        const key = weekday * 24 + (hours % 24);
        const slot = slots.get(key) ?? { weekday, hour: hours % 24, staffed: 0, booked: 0 };
        slot[kind] += next - t;
        slots.set(key, slot);
        t = next;
      }
    }
  };
  return {
    add,
    // Less than a minute is no time that anyone could book.
    list: () =>
      [...slots.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, s]) => ({ ...s, staffed: Math.round(s.staffed / 60), booked: Math.round(s.booked / 60) }))
        .filter((s) => s.staffed > 0),
  };
}
const span = (x: { starts: number; ends: number }): Interval => ({ start: x.starts, end: x.ends });

export function capacityRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/capacity',
    tag: 'reports',
    summary: 'Staffed, booked and worked minutes, chair use, lost time and booking behaviour, up to 31 days',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 31);
      const [units, hours, closures, rules, exceptions, claims, stages, blocks, outcome, lead, offers] = (await ctx.db.many([
        sql`SELECT r.id, r.kind, r.name FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE a.branch_id = ${b.id} AND r.kind IN ('person','chair')
            AND (a.active = 1 OR EXISTS (SELECT 1 FROM claims c WHERE c.resource_id = r.id AND c.branch_id = ${b.id} AND c.ends > ${r.start} AND c.starts < ${r.end})) ORDER BY r.kind, r.sort, r.name`,
        sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id}`,
        sql`SELECT date_from, date_to FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= ${r.from} AND date_from <= ${r.to}`,
        sql`SELECT staff_id AS staffId, branch_id AS branchId, weekday, kind, starts, ends, valid_from AS validFrom, valid_to AS validTo FROM roster_rules
            WHERE branch_id = ${b.id} AND valid_from <= ${r.to} AND (valid_to IS NULL OR valid_to >= ${r.from})`,
        sql`SELECT id, staff_id AS staffId, branch_id AS branchId, date, kind, starts, ends, note FROM roster_exceptions WHERE branch_id = ${b.id} AND date BETWEEN ${r.from} AND ${r.to}`,
        sql`SELECT c.resource_id AS resource, c.starts, c.ends, i.ends AS done
            FROM claims c JOIN visits v ON v.id = c.visit_id JOIN visit_items i ON i.id = c.item_id JOIN resources r ON r.id = c.resource_id
            WHERE c.branch_id = ${b.id} AND c.starts >= ${r.start - 43_200} AND c.starts < ${r.end} AND c.ends > ${r.start} AND r.kind IN ('person','chair') AND v.state IN ('confirmed','arrived','in_service','completed')`,
        // Time a step was paused is taken off its end.
        sql`SELECT s.staff_id AS resource, s.started_at AS starts, MAX(s.started_at + 1, COALESCE(s.completed_at, s.paused_at, ${ctx.now}) - s.paused_seconds) AS ends, 0 AS done
            FROM visit_stages s JOIN visits v ON v.id = s.visit_id
            WHERE v.branch_id = ${b.id} AND v.starts >= ${r.start - 43_200} AND v.starts < ${r.end} AND s.hands_on = 1 AND s.staff_id IS NOT NULL AND s.started_at >= ${r.start} AND s.started_at < ${r.end}`,
        sql`SELECT k.resource_id AS resource, k.kind, k.starts, k.ends FROM assignments a JOIN blocks k ON k.resource_id = a.resource_id
            WHERE a.branch_id = ${b.id} AND k.released_at IS NULL AND k.ends > ${r.start} AND k.starts < ${r.end}`,
        sql`SELECT COUNT(*) AS bookings, SUM(state = 'completed') AS completed, SUM(state = 'cancelled') AS cancelled, SUM(state = 'no_show') AS no_show,
              SUM(state = 'cancelled' AND closed_at > starts - 86400) AS late,
              SUM(state = 'cancelled' AND close_reason = 'client') AS by_client,
              SUM(cancel_why = 'time') AS why_time, SUM(cancel_why = 'price') AS why_price, SUM(cancel_why = 'elsewhere') AS why_elsewhere, SUM(cancel_why = 'personal') AS why_personal,
              COALESCE(SUM(CASE WHEN state = 'no_show' THEN (SELECT SUM(ends - starts) FROM visit_items WHERE visit_id = visits.id) END),0) AS no_show_seconds,
              COALESCE(SUM(CASE WHEN state = 'cancelled' AND closed_at > starts - 86400 THEN (SELECT SUM(ends - starts) FROM visit_items WHERE visit_id = visits.id) END),0) AS late_seconds
            FROM visits WHERE branch_id = ${b.id} AND starts >= ${r.start} AND starts < ${r.end} AND state NOT IN ('held','expired') AND confirmed_at IS NOT NULL`,
        // The middle value. Walk-ins have no lead time.
        sql`WITH x AS (SELECT starts - created_at AS s, ROW_NUMBER() OVER (ORDER BY starts - created_at) AS n, COUNT(*) OVER () AS c FROM visits
              WHERE branch_id = ${b.id} AND starts >= ${r.start} AND starts < ${r.end} AND state NOT IN ('held','expired') AND confirmed_at IS NOT NULL AND source NOT IN ('walk_in','corrective'))
            SELECT AVG(s) AS median, MAX(c) AS n FROM x WHERE n IN ((c + 1) / 2, (c + 2) / 2)`,
        sql`SELECT COUNT(*) AS decided, COALESCE(SUM(o.state = 'claimed' AND EXISTS (SELECT 1 FROM visits v WHERE v.id = o.visit_id AND v.confirmed_at IS NOT NULL)),0) AS booked
            FROM waitlist_offers o WHERE o.branch_id = ${b.id} AND o.created_at >= ${r.start} AND o.created_at < ${r.end} AND (o.state <> 'open' OR o.expires_at <= ${ctx.now})`,
      ])) as [
        Unit[],
        { weekday: number; opens: number; closes: number }[],
        { date_from: string; date_to: string }[],
        RosterRule[],
        RosterException[],
        Claim[],
        Claim[],
        Block[],
        ({
          bookings: number;
          completed: number | null;
          cancelled: number | null;
          no_show: number | null;
          late: number | null;
          by_client: number | null;
          no_show_seconds: number;
          late_seconds: number;
        } & Record<`why_${CancelWhy}`, number | null>)[],
        { median: number | null; n: number | null }[],
        { decided: number; booked: number }[],
      ];

      const people = units.filter((u) => u.kind === 'person');
      const chairs = units.filter((u) => u.kind === 'chair');
      const open: Interval[] = [];
      const duty = new Map<string, Interval[]>(people.map((p) => [p.id, []]));
      const pauses = new Map<string, number>();
      for (let i = 0; i < r.days; i++) {
        const date = addDays(r.from, i);
        const bounds = dayBounds(date, b.time_zone);
        const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
        // Local minutes only need the zone table again on a day when clocks change.
        const change = zoneOffset(bounds.start, b.time_zone) - zoneOffset(bounds.end, b.time_zone);
        const at = (minute: number) => {
          const plain = bounds.start + minute * 60;
          return change === 0 || zoneOffset(plain, b.time_zone) === zoneOffset(bounds.start, b.time_zone) ? plain : plain + change;
        };
        if (closures.some((c) => c.date_from <= date && date <= c.date_to)) continue;
        for (const h of hours) if (h.weekday === weekday) open.push({ start: at(h.opens), end: at(h.closes) });
        for (const p of people) {
          const { rows } = entriesOn(rules, exceptions, p.id, b.id, date);
          duty.get(p.id)?.push(...openMinutes(rows).map((x) => ({ start: at(x.start), end: at(x.end) })));
          for (const x of rows) if (x.kind === 'break' || x.kind === 'training') pauses.set(x.kind, (pauses.get(x.kind) ?? 0) + x.ends - x.starts);
        }
      }
      const openHours = mergeIntervals(open);
      const past: Interval[] = ctx.now > r.start ? [{ start: r.start, end: Math.min(r.end, ctx.now) }] : [];
      const claimed = group(claims);
      const worked = group(stages);
      const blocked = group(blocks);

      const week = weekSlots(r, b.time_zone);
      const staff = people.map((p) => {
        const shift = mergeIntervals(duty.get(p.id) ?? []);
        const off = mergeIntervals((blocked.get(p.id) ?? []).map(span));
        const window = subtractIntervals(shift, off);
        const planned = serving(claimed.get(p.id) ?? []);
        const actual = mergeIntervals((worked.get(p.id) ?? []).map(span));
        const soFar = inside(window, past);
        const taken = inside(planned, window);
        week.add('staffed', window);
        week.add('booked', taken);
        return {
          id: p.id,
          name: p.name,
          staffed: minutes(window),
          staffedSoFar: minutes(soFar),
          booked: minutes(taken),
          worked: minutes(inside(actual, soFar)),
          overtime: minutes(subtractIntervals(actual, window)),
          leave: minutes(inside(shift, (blocked.get(p.id) ?? []).filter((x) => x.kind === 'leave').map(span))),
          blocked: minutes(inside(shift, (blocked.get(p.id) ?? []).filter((x) => x.kind !== 'leave').map(span))),
        };
      });
      const places = chairs.map((c) => {
        const down = mergeIntervals((blocked.get(c.id) ?? []).map(span));
        const window = subtractIntervals(openHours, down);
        const own = claimed.get(c.id) ?? [];
        const busy = serving(own);
        const cleaning = subtractIntervals(mergeIntervals(own.filter((x) => x.ends > x.done).map((x) => ({ start: Math.max(x.starts, x.done), end: x.ends }))), busy);
        return {
          id: c.id,
          name: c.name,
          open: minutes(window),
          occupied: minutes(inside(busy, window)),
          cleaning: minutes(inside(cleaning, window)),
          downtime: minutes(inside(down, openHours)),
        };
      });
      const sum = <T>(list: readonly T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
      const total = {
        staffed: sum(staff, (s) => s.staffed),
        staffedSoFar: sum(staff, (s) => s.staffedSoFar),
        booked: sum(staff, (s) => s.booked),
        worked: sum(staff, (s) => s.worked),
        overtime: sum(staff, (s) => s.overtime),
        chairOpen: sum(places, (c) => c.open),
        chairOccupied: sum(places, (c) => c.occupied),
        cleaning: sum(places, (c) => c.cleaning),
      };
      const o = outcome[0];
      const why = CANCEL_WHY.map((k) => ({ why: k as CancelWhy | 'unsaid', count: o?.[`why_${k}`] ?? 0 }));
      why.push({ why: 'unsaid', count: (o?.by_client ?? 0) - why.reduce((a, x) => a + x.count, 0) });
      const resolved = (o?.completed ?? 0) + (o?.no_show ?? 0);
      return {
        asOf: ctx.now,
        timeZone: b.time_zone,
        range: { from: r.from, to: r.to },
        running: r.end > ctx.now,
        total: {
          ...total,
          utilization: ratio(total.worked, total.staffedSoFar),
          bookedShare: ratio(total.booked, total.staffed),
          occupancy: ratio(total.chairOccupied, total.chairOpen),
        },
        staff: staff.filter((s) => s.staffed || s.booked || s.worked || s.overtime || s.leave || s.blocked),
        chairs: places,
        week: week.list(),
        lost: [
          { reason: 'unbooked', minutes: Math.max(0, total.staffed - total.booked) },
          { reason: 'break', minutes: pauses.get('break') ?? 0 },
          { reason: 'training', minutes: pauses.get('training') ?? 0 },
          { reason: 'leave', minutes: sum(staff, (s) => s.leave) },
          { reason: 'blocked', minutes: sum(staff, (s) => s.blocked) },
          { reason: 'chair_downtime', minutes: sum(places, (c) => c.downtime) },
          { reason: 'late_cancellation', minutes: Math.round((o?.late_seconds ?? 0) / 60) },
          { reason: 'no_show', minutes: Math.round((o?.no_show_seconds ?? 0) / 60) },
        ],
        bookings: {
          total: o?.bookings ?? 0,
          cancelled: o?.cancelled ?? 0,
          late: o?.late ?? 0,
          noShow: o?.no_show ?? 0,
          resolved,
          cancellationRate: ratio(o?.cancelled ?? 0, o?.bookings ?? 0),
          noShowRate: ratio(o?.no_show ?? 0, resolved),
          why: why.filter((x) => x.count > 0),
          leadSeconds: lead[0]?.median ?? null,
          leadCount: lead[0]?.n ?? 0,
        },
        waitlist: { decided: offers[0]?.decided ?? 0, booked: offers[0]?.booked ?? 0, rate: ratio(offers[0]?.booked ?? 0, offers[0]?.decided ?? 0) },
      };
    },
  });
}
