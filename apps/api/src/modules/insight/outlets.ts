import { branchesFor, can, needAnywhere } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, read } from '../../core/router.ts';
import type { BranchRow } from '../branches.ts';
import { addUp } from './ledger-groups.ts';
import { before, rangeOf, rangeQuery } from './range.ts';

export function outletReportRoutes(app: App): void {
  read(app, {
    path: '/v1/reports/outlets',
    tag: 'reports',
    summary: 'Net sales and finished visits of each outlet side by side, next to the previous period of equal length',
    access: 'staff',
    query: rangeQuery,
    handler: async (ctx, { query }) => {
      needAnywhere(ctx, 'reports.sales');
      const mine = branchesFor(ctx, 'reports.sales');
      const all = await ctx.db.all<Pick<BranchRow, 'id' | 'name' | 'status' | 'time_zone'>>(
        sql`SELECT id, name, status, time_zone FROM branches WHERE status <> 'draft' AND (${mine === null ? 1 : 0} = 1 OR id IN (SELECT value FROM json_each(${JSON.stringify(mine ?? [])}))) ORDER BY created_at, id`,
      );
      // The same dates everywhere, and the hours of each outlet's own clock.
      const periods = all.map((b) => {
        const r = rangeOf(b, query, 366);
        return { id: b.id, start: r.start, end: r.end, from: before(b, r).from };
      });
      const list = JSON.stringify(periods);
      // CROSS JOIN keeps this order, so each outlet is looked up in the index by its own dates.
      const [sums, visits] = (await ctx.db.many([
        sql`SELECT d.branch_id AS id, d.date >= ${query.from} AS now, d.account, a.type, SUM(d.amount) AS credit
            FROM json_each(${list}) p CROSS JOIN ledger_days d ON d.branch_id = p.value->>'id' AND d.date BETWEEN p.value->>'from' AND ${query.to} JOIN accounts a ON a.code = d.account
            WHERE a.type IN ('revenue','expense') GROUP BY 1, 2, d.account, a.type`,
        sql`SELECT v.branch_id AS id, COUNT(*) AS n
            FROM json_each(${list}) p CROSS JOIN visits v ON v.branch_id = p.value->>'id' AND v.completed_at >= p.value->>'start' AND v.completed_at < p.value->>'end' GROUP BY 1`,
      ])) as [{ id: string; now: number; account: string; type: string; credit: number }[], { id: string; n: number }[]];
      const outlets = all.map((b) => {
        const own = sums.filter((x) => x.id === b.id);
        const now = addUp(own.filter((x) => x.now === 1));
        return {
          id: b.id,
          name: b.name,
          open: b.status === 'open',
          net: now.net,
          before: addUp(own.filter((x) => x.now === 0)).net,
          visits: visits.find((x) => x.id === b.id)?.n ?? 0,
          result: can(ctx, 'reports.margin', b.id) ? now.result : null,
          quiet: own.length === 0,
        };
      });
      return {
        asOf: ctx.now,
        // An outlet that closed long ago has nothing to compare.
        outlets: outlets.filter((o) => o.open || !o.quiet || o.visits > 0).map(({ quiet: _, ...o }) => o),
      };
    },
  });
}
