import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { rangeOf, rangeQuery } from './range.ts';

/** Fewer treatments than this say more about one day than about the service. */
export const ENOUGH = 5;

export function durationRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/durations',
    tag: 'reports',
    summary: 'Planned and real time of each service, from the steps of finished treatments, up to 92 days',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 92);
      // A treatment belongs to the day it began. The margin of half a day catches steps on the other side of midnight.
      // One that took less than half or more than double its time was most likely not started or closed at the right moment.
      const rows = await ctx.db.all<{ id: string; title_id: string; title_en: string; n: number; odd: number; planned: number | null; took: number | null; over: number }>(sql`
        WITH x AS (SELECT service_id, title_id, title_en, planned, took, took BETWEEN planned / 2 AND planned * 2 AS usual FROM (
            SELECT t.service_id, t.title_id, t.title_en, 60 * SUM(s.planned_minutes) AS planned, MAX(s.completed_at) - MIN(s.started_at) - SUM(s.paused_seconds) AS took
            FROM visit_stages s CROSS JOIN visits v ON v.id = s.visit_id CROSS JOIN visit_items t ON t.id = s.item_id
            WHERE s.branch_id = ${b.id} AND s.started_at >= ${r.start - 43_200} AND s.started_at < ${r.end + 43_200} AND v.state = 'completed' AND v.source <> 'corrective'
            GROUP BY s.item_id HAVING MIN(s.started_at) >= ${r.start} AND MIN(s.started_at) < ${r.end}) WHERE planned > 0)
        SELECT service_id AS id, MAX(title_id) AS title_id, MAX(title_en) AS title_en, SUM(usual) AS n, SUM(NOT usual) AS odd,
          AVG(CASE WHEN usual THEN planned END) AS planned, AVG(CASE WHEN usual THEN took END) AS took, SUM(usual AND took > planned + 600) AS over
        FROM x GROUP BY service_id ORDER BY n DESC, title_id LIMIT 300`);
      const whole = (seconds: number | null) => (seconds === null ? null : Math.round(seconds / 60));
      return {
        asOf: ctx.now,
        enough: ENOUGH,
        odd: rows.reduce((n, x) => n + x.odd, 0),
        services: rows
          .filter((x) => x.n > 0)
          .map((x) => ({ id: x.id, name: { id: x.title_id, en: x.title_en }, treatments: x.n, planned: whole(x.planned) ?? 0, took: whole(x.took) ?? 0, over: x.over })),
      };
    },
  });
}
