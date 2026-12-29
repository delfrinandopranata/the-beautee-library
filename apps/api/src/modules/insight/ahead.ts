import { addDays, dayBounds, type Interval, mergeIntervals, subtractIntervals, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { type Claim, type DutyRows, dutyOf, dutyQueries, group, inside, minutes, serving, span } from './duty.ts';
import { rangeOf, todayIn } from './range.ts';

const DAYS = 28;

export function aheadRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/ahead',
    tag: 'reports',
    summary: 'The next 28 days from now: time that can be booked, time booked, visits, and their value for whoever sees sales',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const today = todayIn(ctx, b.time_zone);
      const r = rangeOf(b, { from: today, to: addDays(today, DAYS - 1) }, DAYS);
      const [people, hours, closures, rules, exceptions, claims, blocks, visits] = (await ctx.db.many([
        sql`SELECT r.id FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE a.branch_id = ${b.id} AND r.kind = 'person' AND a.active = 1`,
        ...dutyQueries(b.id, r),
        sql`SELECT c.resource_id AS resource, c.starts, c.ends, i.ends AS done
            FROM claims c JOIN visits v ON v.id = c.visit_id JOIN visit_items i ON i.id = c.item_id JOIN resources r ON r.id = c.resource_id
            WHERE c.branch_id = ${b.id} AND c.starts >= ${ctx.now - 43_200} AND c.starts < ${r.end} AND c.ends > ${ctx.now} AND r.kind = 'person' AND v.state IN ('confirmed','arrived','in_service')`,
        sql`SELECT k.resource_id AS resource, k.starts, k.ends FROM assignments a JOIN blocks k ON k.resource_id = a.resource_id
            WHERE a.branch_id = ${b.id} AND k.released_at IS NULL AND k.ends > ${ctx.now} AND k.starts < ${r.end}`,
        // The same visits as "future booked value" on the overview.
        sql`SELECT starts, quote_total AS low, CASE WHEN price_state = 'estimate' THEN MAX(quote_max, quote_total) ELSE quote_total END AS high
            FROM visits WHERE branch_id = ${b.id} AND starts > ${ctx.now} AND starts < ${r.end} AND state = 'confirmed'`,
      ])) as [{ id: string }[], ...DutyRows, Claim[], { resource: string; starts: number; ends: number }[], { starts: number; low: number; high: number }[]];

      const { duty, closed } = dutyOf(
        people.map((p) => p.id),
        b,
        r,
        { hours, closures, rules, exceptions },
      );
      const claimed = group(claims);
      const blocked = group(blocks);
      const gone: Interval[] = [{ start: 0, end: ctx.now }];
      const time = people.map((p) => {
        const window = subtractIntervals(mergeIntervals(duty.get(p.id) ?? []), mergeIntervals([...gone, ...(blocked.get(p.id) ?? []).map(span)]));
        return { window, taken: inside(serving(claimed.get(p.id) ?? []), window) };
      });
      const booked = new Map<string, { visits: number; low: number; high: number }>();
      for (const v of visits) {
        const date = toLocal(v.starts, b.time_zone).date;
        const d = booked.get(date) ?? { visits: 0, low: 0, high: 0 };
        booked.set(date, { visits: d.visits + 1, low: d.low + v.low, high: d.high + v.high });
      }
      const sales = can(ctx, 'reports.sales', b.id);
      return {
        asOf: ctx.now,
        today,
        days: Array.from({ length: DAYS }, (_, i) => {
          const date = addDays(today, i);
          const day = [dayBounds(date, b.time_zone)];
          const sum = (of: (t: (typeof time)[number]) => Interval[]) => time.reduce((n, t) => n + minutes(inside(of(t), day)), 0);
          const shut = closed.has(date);
          const v = booked.get(date) ?? { visits: 0, low: 0, high: 0 };
          return {
            date,
            closed: shut,
            staffed: shut ? 0 : sum((t) => t.window),
            booked: shut ? 0 : sum((t) => t.taken),
            visits: v.visits,
            value: sales ? { low: v.low, high: v.high } : null,
          };
        }),
      };
    },
  });
}
