import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import type { Permission } from '../../core/permissions.ts';
import { type App, id, read } from '../../core/router.ts';
import { byHand } from '../crm/outreach.ts';
import { compose } from '../crm/shared.ts';
import { colleague } from '../finance/two-people.ts';
import { plannedChecks } from '../operations/equipment.ts';

/*
 * Conditions such as "state <> 'closed'" repeat the wording of a partial index. The database only uses
 * such an index when the condition is written the same way.
 */

export function attentionRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/attention',
    tag: 'reports',
    summary: 'Open work that needs a person, limited to what the caller may handle',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'reports.sales', params.branchId);
      const mine = lists(ctx, params.branchId).filter(([, permission]) => can(ctx, permission, params.branchId));
      const rows = (await ctx.db.many(mine.map(([, , q]) => q))) as { n: number; since: number | null }[][];
      return { asOf: ctx.now, items: mine.map(([kind], i) => ({ kind, n: rows[i]?.[0]?.n ?? 0, since: rows[i]?.[0]?.since ?? null })).filter((x) => x.n > 0) };
    },
  });
}

/** What waits, who may handle it, and how to count it. Nobody is reminded of a request that only someone else may decide on. */
function lists(ctx: Ctx, b: string): (readonly [string, Permission, Statement])[] {
  const me = ctx.actor.id;
  const { userId, staffId, grants } = ctx.actor.kind === 'staff' ? ctx.actor : { userId: '', staffId: null, grants: [] };
  const owner = grants.some((g) => g.role === 'owner') ? 1 : 0;
  /** Asked for by someone else, or by the caller while nobody else could approve it. */
  const second = (count: Statement, by: string | Statement, permission: Permission) => compose(count, ' AND (', by, sql` <> ${me}`, ' OR NOT ', colleague(ctx, permission, b), ')');
  const request = (kind: 'journal' | 'adjustment', permission: Permission) =>
    second(
      sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM book_requests WHERE branch_id = ${b} AND kind = ${kind} AND state = 'pending'`,
      // A change to one's own earnings counts as asked for by oneself, whoever entered it.
      sql`CASE WHEN staff_id = ${staffId ?? ''} THEN ${me} ELSE created_by END`,
      permission,
    );
  return [
    ['visits_decide', 'visits.read', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM interventions WHERE branch_id = ${b} AND state = 'open'`],
    ['waivers', 'visits.override', sql`SELECT COUNT(*) AS n, MIN(requested_at) AS since FROM fee_waivers WHERE branch_id = ${b} AND state = 'pending'`],
    ['cases', 'cases.manage', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM cases WHERE branch_id = ${b} AND state <> 'resolved'`],
    [
      'leave',
      'time.manage',
      sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM leave_requests WHERE branch_id = ${b} AND state = 'requested' AND staff_id <> ${staffId ?? ''}`,
    ],
    [
      'hours',
      'time.manage',
      sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM clock_requests WHERE branch_id = ${b} AND state = 'requested' AND staff_id <> ${staffId ?? ''} AND requested_by <> ${userId}`,
    ],
    [
      'unbilled',
      'reports.sales',
      sql`SELECT COUNT(*) AS n, MIN(completed_at) AS since FROM visits v WHERE v.branch_id = ${b} AND v.state = 'completed' AND v.billed = 0
        AND v.completed_at > ${ctx.now - 60 * 86_400} AND v.completed_at < ${ctx.now - 3600} AND v.source <> 'corrective' AND v.quote_total > 0`,
    ],
    [
      'unpaid',
      'reports.sales',
      sql`SELECT COUNT(*) AS n, MIN(issued_at) AS since FROM invoices WHERE branch_id = ${b} AND state IN ('draft','issued','partially_paid') AND state <> 'draft'`,
    ],
    [
      'closing',
      'refunds.approve',
      second(
        sql`SELECT COUNT(*) AS n, NULL AS since FROM invoices WHERE branch_id = ${b} AND state IN ('draft','issued','partially_paid') AND state <> 'draft' AND void_by IS NOT NULL`,
        'void_by',
        'refunds.approve',
      ),
    ],
    ['unverified', 'tenders.verify', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM tenders WHERE branch_id = ${b} AND state = 'pending'`],
    [
      'refunds',
      'refunds.approve',
      second(sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM refunds WHERE branch_id = ${b} AND state = 'pending' AND approved_by = ''`, 'created_by', 'refunds.approve'),
    ],
    ['refunds_send', 'tenders.verify', sql`SELECT COUNT(*) AS n, MIN(approved_at) AS since FROM refunds WHERE branch_id = ${b} AND state = 'pending' AND approved_by <> ''`],
    [
      'drawer',
      'drawer.approve',
      second(sql`SELECT COUNT(*) AS n, MIN(counted_at) AS since FROM drawers WHERE branch_id = ${b} AND state <> 'closed' AND state = 'counted'`, 'counted_by', 'drawer.approve'),
    ],
    [
      'expenses',
      'expenses.approve',
      second(sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM expenses WHERE branch_id = ${b} AND state = 'submitted'`, 'created_by', 'expenses.approve'),
    ],
    [
      'settlements',
      'ledger.manage',
      sql`SELECT COUNT(*) AS n, MIN(s.created_at) AS since FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id WHERE s.branch_id = ${b} AND l.state = 'exception'`,
    ],
    ['journals', 'ledger.manage', request('journal', 'ledger.manage')],
    ['adjustments', 'payouts.manage', request('adjustment', 'payouts.manage')],
    [
      'payouts_lock',
      'payouts.manage',
      sql`SELECT COUNT(*) AS n, NULL AS since FROM payout_periods WHERE branch_id = ${b} AND state = 'open' AND date_to < date(${ctx.now}, 'unixepoch')`,
    ],
    ['payouts_pay', 'payouts.manage', sql`SELECT COUNT(*) AS n, MIN(locked_at) AS since FROM payout_periods WHERE branch_id = ${b} AND state = 'locked'`],
    [
      'orders',
      'stock.approve',
      sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM purchase_orders WHERE branch_id = ${b} AND state = 'draft' AND (created_by <> ${userId} OR ${owner} = 1)`,
    ],
    ['counts', 'stock.approve', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM stock_counts WHERE branch_id = ${b} AND state = 'submitted' AND counted_by <> ${userId}`],
    [
      'faults',
      'equipment.manage',
      sql`SELECT COUNT(*) AS n, NULL AS since FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${b} AND a.active = 1 WHERE r.kind <> 'person' AND r.condition = 'fault'`,
    ],
    [
      'checks_due',
      'equipment.manage',
      compose(
        'SELECT COUNT(DISTINCT r.id) AS n, NULL AS since FROM (',
        plannedChecks(b, new Date(ctx.now * 1000).toISOString().slice(0, 10)),
        ") d JOIN resources r ON r.id = d.resourceId AND r.condition <> 'retired'",
      ),
    ],
    [
      'expiry',
      'branch.manage',
      sql`SELECT COUNT(*) AS n, NULL AS since FROM expiry_dates WHERE branch_id = ${b} AND removed_at IS NULL AND remind_on <= date(${ctx.now}, 'unixepoch')`,
    ],
    ['reviews', 'reviews.moderate', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM reviews WHERE branch_id = ${b} AND state = 'pending' AND private = 0`],
    [
      'privacy',
      'privacy.manage',
      sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM privacy_requests q WHERE q.state IN ('open','verified')
        AND (q.branch_id = ${b} OR EXISTS (SELECT 1 FROM visits v WHERE v.client_id = q.client_id AND v.branch_id = ${b}))`,
    ],
    ['messages', 'clients.write', compose('SELECT COUNT(*) AS n, MIN(o.ready_at) AS since ', byHand(b, ctx.now))],
  ];
}
