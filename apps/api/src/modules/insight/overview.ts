import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { byHand } from '../crm/outreach.ts';
import { compose } from '../crm/shared.ts';
import { isAlone } from '../finance/two-people.ts';
import { addUp, type Sums } from './ledger-groups.ts';
import { before, type Range, rangeOf, rangeQuery, ratio } from './range.ts';

/*
 * Conditions such as "state <> 'void'" and the full list of open states repeat the wording of a partial
 * index. The database only uses such an index when the condition is written the same way.
 */

/** Events whose result is part of these figures. While one waits, the figures are not final. */
export const LATE = "('visit.completed','invoice.paid','refund.settled')";

export function overviewRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/overview',
    tag: 'reports',
    summary: 'Bookings, sales from the ledger, money received and owed, next to the previous period of equal length',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.sales', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 366);
      const p = before(b, r);
      const costs = can(ctx, 'reports.margin', b.id);
      const ledger = (x: Range) => sql`
        SELECT e.account, a.type, SUM(e.credit) - SUM(e.debit) AS credit FROM journals j JOIN entries e ON e.journal_id = j.id JOIN accounts a ON a.code = e.account
        WHERE j.branch_id = ${b.id} AND j.date BETWEEN ${x.from} AND ${x.to} AND j.posted = 1 AND a.type IN ('revenue','expense') GROUP BY e.account, a.type`;
      const visits = (x: Range) =>
        sql`SELECT state, COUNT(*) AS n FROM visits WHERE branch_id = ${b.id} AND starts >= ${x.start} AND starts < ${x.end} AND state NOT IN ('held','expired') AND confirmed_at IS NOT NULL GROUP BY state`;
      const tickets = (x: Range) => sql`
        SELECT COUNT(*) AS n FROM invoices i WHERE i.branch_id = ${b.id} AND i.business_date BETWEEN ${x.from} AND ${x.to} AND i.state = 'settled'
          AND EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND l.kind IN ('service','product'))`;
      const money = (x: Range) => sql`
        SELECT channel, SUM(amount + rounding) AS amount FROM tenders WHERE branch_id = ${b.id} AND verified_at >= ${x.start} AND verified_at < ${x.end} AND method <> 'credit' AND state IN ('verified','unmatched','disputed') GROUP BY channel`;
      const returned = (x: Range) =>
        sql`SELECT COALESCE(SUM(f.amount + f.rounding),0) AS n FROM refunds f JOIN tenders t ON t.id = f.tender_id WHERE f.branch_id = ${b.id} AND f.business_date BETWEEN ${x.from} AND ${x.to} AND f.state = 'succeeded' AND t.method <> 'credit'`;
      const [now, was, states, statesWas, count, countWas, tenders, tendersWas, refunds, refundsWas, future, due, deposits, open] = (await ctx.db.many([
        ledger(r),
        ledger(p),
        visits(r),
        visits(p),
        tickets(r),
        tickets(p),
        money(r),
        money(p),
        returned(r),
        returned(p),
        sql`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN price_state = 'agreed' THEN quote_total ELSE 0 END),0) AS agreed,
              COALESCE(SUM(CASE WHEN price_state = 'estimate' THEN quote_total ELSE 0 END),0) AS low, COALESCE(SUM(CASE WHEN price_state = 'estimate' THEN quote_max ELSE 0 END),0) AS high
            FROM visits WHERE branch_id = ${b.id} AND starts > ${ctx.now} AND state = 'confirmed'`,
        sql`SELECT COUNT(*) AS n, COALESCE(SUM(i.total - i.prepaid - (SELECT COALESCE(SUM(amount),0) FROM tenders t WHERE t.invoice_id = i.id AND t.state IN ('verified','disputed'))
              - (SELECT COALESCE(SUM(amount),0) FROM deposit_events d WHERE d.invoice_id = i.id AND d.kind = 'applied')),0) AS amount
            FROM invoices i WHERE i.branch_id = ${b.id} AND i.state IN ('draft','issued','partially_paid') AND i.state <> 'draft'`,
        sql`SELECT COALESCE(SUM(e.credit) - SUM(e.debit),0) AS amount FROM entries e JOIN journals j ON j.id = e.journal_id WHERE e.account = '2100' AND j.branch_id = ${b.id} AND j.posted = 1`,
        sql`SELECT
              (SELECT COUNT(*) FROM outbox WHERE branch_id = ${b.id} AND state IN ('pending','leased','dead') AND topic IN ('visit.completed','invoice.paid','refund.settled')) AS events,
              (SELECT MIN(created_at) FROM outbox WHERE branch_id = ${b.id} AND state IN ('pending','leased','dead') AND topic IN ('visit.completed','invoice.paid','refund.settled')) AS since,
              (SELECT COUNT(*) FROM visits v WHERE v.branch_id = ${b.id} AND v.state = 'completed' AND v.billed = 0 AND v.completed_at >= ${r.start} AND v.completed_at < ${r.end}
                AND v.source <> 'corrective' AND v.quote_total > 0) AS unbilled,
              (SELECT COUNT(*) FROM tenders WHERE branch_id = ${b.id} AND state = 'pending') AS unverified,
              (SELECT COUNT(*) FROM invoices i WHERE i.branch_id = ${b.id} AND i.business_date BETWEEN ${r.from} AND ${r.to} AND i.state IN ('issued','partially_paid','settled') AND i.total > 0
                AND NOT EXISTS (SELECT 1 FROM journals j WHERE j.source_type = 'invoice' AND j.source_id = i.id AND j.posted = 1)) AS unposted,
              (SELECT COUNT(*) FROM stock_moves WHERE branch_id = ${b.id} AND at >= ${r.start} AND at < ${r.end} AND kind IN ('sale','consume','waste','sample') AND cost IS NULL) AS uncosted,
              (SELECT COUNT(*) FROM expenses WHERE branch_id = ${b.id} AND date BETWEEN ${r.from} AND ${r.to} AND state = 'submitted') AS expenses`,
      ])) as [
        { account: string; type: string; credit: number }[],
        { account: string; type: string; credit: number }[],
        { state: string; n: number }[],
        { state: string; n: number }[],
        { n: number }[],
        { n: number }[],
        { channel: string; amount: number }[],
        { channel: string; amount: number }[],
        { n: number }[],
        { n: number }[],
        { n: number; agreed: number; low: number; high: number }[],
        { n: number; amount: number }[],
        { amount: number }[],
        { events: number; since: number | null; unbilled: number; unverified: number; unposted: number; uncosted: number; expenses: number }[],
      ];
      const side = (s: Sums, tk: number, st: { state: string; n: number }[], tn: { channel: string; amount: number }[], back: number) => ({
        net: s.net,
        service: s.groups.service,
        retail: s.groups.retail,
        otherIncome: s.groups.other_income,
        tickets: tk,
        averageTicket: ratio(s.net, tk) === null ? null : Math.round(s.net / tk),
        bookings: st.reduce((a, x) => a + x.n, 0),
        states: Object.fromEntries(st.map((x) => [x.state, x.n])),
        received: tn.reduce((a, x) => a + x.amount, 0),
        channels: Object.fromEntries(tn.map((x) => [x.channel, x.amount])),
        returned: back,
        // Costs and the result are for people who may see margins.
        costs: costs ? { goods: s.groups.goods, commission: s.groups.commission, otherDirect: s.groups.other_direct, expenses: s.groups.expenses, result: s.result } : null,
      });
      const f = open[0];
      const waiting = {
        events: f?.events ?? 0,
        unbilled: f?.unbilled ?? 0,
        unverified: f?.unverified ?? 0,
        unposted: f?.unposted ?? 0,
        uncosted: costs ? (f?.uncosted ?? 0) : 0,
        expenses: costs ? (f?.expenses ?? 0) : 0,
      };
      return {
        asOf: ctx.now,
        // Everything recorded up to this moment is included.
        cutoff: f?.since ?? ctx.now,
        complete: Object.values(waiting).every((n) => n === 0) && r.end <= ctx.now,
        running: r.end > ctx.now,
        waiting,
        timeZone: b.time_zone,
        currency: b.currency,
        range: { from: r.from, to: r.to },
        previousRange: { from: p.from, to: p.to },
        current: side(addUp(now), count[0]?.n ?? 0, states, tenders, refunds[0]?.n ?? 0),
        previous: side(addUp(was), countWas[0]?.n ?? 0, statesWas, tendersWas, refundsWas[0]?.n ?? 0),
        future: { visits: future[0]?.n ?? 0, agreed: future[0]?.agreed ?? 0, estimateLow: future[0]?.low ?? 0, estimateHigh: future[0]?.high ?? 0 },
        outstanding: { invoices: due[0]?.n ?? 0, amount: due[0]?.amount ?? 0 },
        depositsHeld: deposits[0]?.amount ?? 0,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/reports/attention',
    tag: 'reports',
    summary: 'Open work that needs a person, limited to what the caller may handle',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'reports.sales', params.branchId);
      const b = params.branchId;
      const alone = can(ctx, 'expenses.approve', b) && (await isAlone(ctx, 'expenses.approve', b)) ? 1 : 0;
      const lists = [
        ['visits_decide', 'visits.read', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM interventions WHERE branch_id = ${b} AND state = 'open'`],
        ['waivers', 'visits.override', sql`SELECT COUNT(*) AS n, MIN(requested_at) AS since FROM fee_waivers WHERE branch_id = ${b} AND state = 'pending'`],
        ['cases', 'cases.manage', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM cases WHERE branch_id = ${b} AND state <> 'resolved'`],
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
        ['unverified', 'tenders.verify', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM tenders WHERE branch_id = ${b} AND state = 'pending'`],
        ['reviews', 'reviews.moderate', sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM reviews WHERE branch_id = ${b} AND state = 'pending' AND private = 0`],
        [
          'privacy',
          'privacy.manage',
          sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM privacy_requests q WHERE q.state IN ('open','verified')
            AND (q.branch_id = ${b} OR EXISTS (SELECT 1 FROM visits v WHERE v.client_id = q.client_id AND v.branch_id = ${b}))`,
        ],
        // One's own expense waits for someone else, unless there is nobody else.
        [
          'expenses',
          'expenses.approve',
          sql`SELECT COUNT(*) AS n, MIN(created_at) AS since FROM expenses WHERE branch_id = ${b} AND state = 'submitted' AND (created_by <> ${ctx.actor.id} OR ${alone})`,
        ],
        [
          'settlements',
          'ledger.manage',
          sql`SELECT COUNT(*) AS n, MIN(s.created_at) AS since FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id WHERE s.branch_id = ${b} AND l.state = 'exception'`,
        ],
        ['messages', 'clients.write', compose('SELECT COUNT(*) AS n, MIN(o.ready_at) AS since ', byHand(b, ctx.now))],
      ] as const;
      const mine = lists.filter(([, permission]) => can(ctx, permission, b));
      const rows = (await ctx.db.many(mine.map(([, , q]) => q))) as { n: number; since: number | null }[][];
      return { asOf: ctx.now, items: mine.map(([kind], i) => ({ kind, n: rows[i]?.[0]?.n ?? 0, since: rows[i]?.[0]?.since ?? null })).filter((x) => x.n > 0) };
    },
  });
}
