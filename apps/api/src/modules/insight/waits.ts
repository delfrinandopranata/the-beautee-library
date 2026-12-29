import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { rangeOf, rangeQuery, wallClock, weekdayOf } from './range.ts';

/** An hour or a day with fewer visits says more about one client than about the hour. */
const ENOUGH = 5;
const LONG = 15 * 60;
const LATE = 10 * 60;
/** Nobody sits in a salon this long. The first step was started late in the app. */
const IMPOSSIBLE = 120 * 60;

interface Sum {
  visits: number;
  seconds: number;
}

export function waitRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/waits',
    tag: 'reports',
    summary: 'How long clients waited for their treatment to begin, by booked hour and day of the week, up to 92 days',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 92);
      const rows = await ctx.db.all<{ starts: number; arrived: number; began: number }>(sql`
        SELECT starts, arrived_at AS arrived, started_at AS began FROM visits
        WHERE branch_id = ${b.id} AND starts >= ${r.start} AND starts < ${r.end} AND state = 'completed' AND arrived_at IS NOT NULL AND started_at IS NOT NULL`);
      const onWall = wallClock(r, b.time_zone);
      const hours = new Map<number, Sum>();
      const weekdays = new Map<number, Sum>();
      const all: Sum = { visits: 0, seconds: 0 };
      const add = (sum: Sum, wait: number) => {
        sum.visits++;
        sum.seconds += wait;
      };
      const of = (list: Map<number, Sum>, key: number) => {
        const sum = list.get(key) ?? { visits: 0, seconds: 0 };
        list.set(key, sum);
        return sum;
      };
      let [long, late, odd] = [0, 0, 0];
      for (const v of rows) {
        // Who comes early waits by choice, and who comes late cannot be served before that.
        const wait = Math.max(0, v.began - Math.max(v.starts, v.arrived));
        if (wait > IMPOSSIBLE) {
          odd++;
          continue;
        }
        if (wait > LONG) long++;
        if (v.arrived - v.starts > LATE) late++;
        const wall = onWall(v.starts);
        add(all, wait);
        add(of(hours, Math.floor(wall / 3600) % 24), wait);
        add(of(weekdays, weekdayOf(wall)), wait);
      }
      const minutes = (s: Sum) => Math.round(s.seconds / s.visits / 60);
      const list = (sums: Map<number, Sum>) => [...sums.entries()].sort(([x], [y]) => x - y).map(([key, s]) => ({ key, visits: s.visits, minutes: minutes(s) }));
      return { asOf: ctx.now, enough: ENOUGH, odd, visits: all.visits, minutes: all.visits ? minutes(all) : 0, long, late, hours: list(hours), weekdays: list(weekdays) };
    },
  });
}
