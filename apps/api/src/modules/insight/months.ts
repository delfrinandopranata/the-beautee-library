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
      const first = yearBefore(months[0] ?? '');
      const r = rangeOf(b, { from: `${first}-01`, to: today }, 750);
      // The month that is running is compared with the same days a year earlier, not with a whole month.
      const same = yearBefore(today);
      const [sums, visits] = (await ctx.db.many([
        sql`SELECT substr(j.date,1,7) AS month, e.account, a.type, SUM(e.credit) - SUM(e.debit) AS credit FROM journals j JOIN entries e ON e.journal_id = j.id JOIN accounts a ON a.code = e.account
            WHERE j.branch_id = ${b.id} AND j.date BETWEEN ${r.from} AND ${r.to} AND NOT (j.date > ${same} AND j.date <= ${`${same.slice(0, 7)}-31`}) AND j.posted = 1 AND a.type IN ('revenue','expense')
            GROUP BY 1, e.account, a.type`,
        compose(
          'SELECT substr(day,1,7) AS month, COUNT(*) AS n FROM (SELECT date(',
          shift('starts', r, b.time_zone),
          sql`, 'unixepoch') AS day FROM visits WHERE branch_id = ${b.id} AND starts >= ${r.start} AND starts < ${r.end} AND state = 'completed')
              WHERE NOT (day > ${same} AND day <= ${`${same.slice(0, 7)}-31`}) GROUP BY 1`,
        ),
      ])) as [{ month: string; account: string; type: string; credit: number }[], { month: string; n: number }[]];
      const begun = [...sums, ...visits].map((x) => x.month).sort()[0];
      /** Null before the first month on record, because nothing was written down then. */
      const side = (month: string) => {
        if (!begun || month < begun) return null;
        const s = addUp(sums.filter((x) => x.month === month));
        return { net: s.net, visits: visits.find((v) => v.month === month)?.n ?? 0, result: costs ? s.result : null };
      };
      return { asOf: ctx.now, today, months: months.map((month) => ({ month, now: side(month), before: side(yearBefore(month)) })) };
    },
  });
}
