import { addDays } from '@tbl/domain';
import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { compose } from '../crm/shared.ts';
import { addUp } from './ledger-groups.ts';
import { rangeOf, shift, todayIn } from './range.ts';

const yearBefore = (month: string) => `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;

export function monthRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/months',
    tag: 'reports',
    summary: 'Net sales and finished visits of the last twelve months, each next to the same month a year earlier',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'reports.sales', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const costs = can(ctx, 'reports.margin', b.id);
      const today = todayIn(ctx, b.time_zone);
      const months = [today.slice(0, 7)];
      while (months.length < 12) months.unshift(addDays(`${months[0]}-01`, -1).slice(0, 7));
      const first = months[0] ?? '';
      const r = rangeOf(b, { from: `${first}-01`, to: today }, 366);
      // The month that is running is compared with the same days a year earlier, not with a whole month.
      const same = yearBefore(today);
      const [sums, visits] = (await ctx.db.many([
        sql`SELECT substr(d.date,1,7) AS month, d.account, a.type, SUM(d.amount) AS credit FROM ledger_days d JOIN accounts a ON a.code = d.account
            WHERE d.branch_id = ${b.id} AND d.date BETWEEN ${`${yearBefore(first)}-01`} AND ${today} AND NOT (d.date > ${same} AND d.date <= ${`${same.slice(0, 7)}-31`}) AND a.type IN ('revenue','expense')
            GROUP BY 1, d.account, a.type`,
        // By the moment a visit was finished, which an index of its own keeps.
        compose(
          "SELECT strftime('%Y-%m', ",
          shift('completed_at', r, b.time_zone),
          sql`, 'unixepoch') AS month, COUNT(*) AS n FROM visits WHERE branch_id = ${b.id} AND completed_at >= ${r.start} AND completed_at < ${r.end} GROUP BY 1`,
        ),
      ])) as [{ month: string; account: string; type: string; credit: number }[], { month: string; n: number }[]];
      const begun = [...sums, ...visits].map((x) => x.month).sort()[0];
      const known = (month: string) => begun !== undefined && month >= begun;
      const of = (month: string) => addUp(sums.filter((x) => x.month === month));
      return {
        asOf: ctx.now,
        today,
        // Null before the first month on record, because nothing was written down then.
        months: months.map((month) => {
          const [s, was] = [of(month), yearBefore(month)];
          return {
            month,
            now: known(month) ? { net: s.net, visits: visits.find((v) => v.month === month)?.n ?? 0, result: costs ? s.result : null } : null,
            before: known(was) ? { net: of(was).net } : null,
          };
        }),
      };
    },
  });
}
