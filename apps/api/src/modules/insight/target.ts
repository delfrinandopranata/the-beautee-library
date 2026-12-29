import { addDays, daysBetween, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, obj, read, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { addUp } from './ledger-groups.ts';

/** What a month should bring, next to the same net sales as on the overview. */
export function targetRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/sales-target',
    tag: 'reports',
    summary: 'The sales target of this month, net sales so far and the days that are left, today included',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params: p }) => {
      need(ctx, 'reports.sales', p.branchId);
      const today = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date;
      const month = today.slice(0, 7);
      const first = `${month}-01`;
      const next = `${addDays(first, 31).slice(0, 7)}-01`;
      const target = (await ctx.db.one<{ amount: number }>(sql`SELECT amount FROM sales_targets WHERE branch_id = ${p.branchId} AND month <= ${month} ORDER BY month DESC LIMIT 1`))
        ?.amount;
      const sums = target
        ? await ctx.db.all<{ account: string; type: string; credit: number }>(sql`
            SELECT e.account, a.type, SUM(e.credit) - SUM(e.debit) AS credit FROM journals j JOIN entries e ON e.journal_id = j.id JOIN accounts a ON a.code = e.account
            WHERE j.branch_id = ${p.branchId} AND j.date BETWEEN ${first} AND ${addDays(next, -1)} AND j.posted = 1 AND a.type = 'revenue' GROUP BY e.account, a.type`)
        : [];
      return { month, target: target || null, sold: addUp(sums).net, daysLeft: daysBetween(today, next), mayChange: can(ctx, 'branch.manage', p.branchId) };
    },
  });

  write(app, {
    method: 'put',
    path: '/v1/branches/:branchId/sales-target',
    tag: 'reports',
    summary: 'Set what this month and the months after it should bring, or null for no target. Earlier months keep theirs',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () => obj({ amount: z.number().int().min(1).max(100_000_000_000).nullable() }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'branch.manage', p.branchId);
      const month = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date.slice(0, 7);
      return {
        body: { ok: true },
        write: [
          sql`INSERT INTO sales_targets (branch_id, month, amount, set_by, set_at) VALUES (${p.branchId}, ${month}, ${body.amount ?? 0}, ${me.userId}, ${ctx.now})
            ON CONFLICT (branch_id, month) DO UPDATE SET amount = excluded.amount, set_by = excluded.set_by, set_at = excluded.set_at`,
        ],
        audit: { action: 'report.target', target: p.branchId, branchId: p.branchId, detail: { month, amount: body.amount ?? 0 } },
      };
    },
  });
}
