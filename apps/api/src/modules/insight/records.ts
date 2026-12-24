import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import type { Permission } from '../../core/permissions.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { compose } from '../crm/shared.ts';
import { GROUPS, type Group, groupOf, isCost } from './ledger-groups.ts';
import { type Range, rangeOf, rangeQuery } from './range.ts';

const STATES = ['confirmed', 'arrived', 'in_service', 'completed', 'cancelled', 'no_show'] as const;
const KINDS = [
  'net',
  ...GROUPS,
  'result',
  'bookings',
  ...STATES,
  'future',
  'received',
  'returned',
  'outstanding',
  'deposits',
  'unbilled',
  'unposted',
  'unverified',
  'uncosted',
  'visits_decide',
  'cases',
  'unpaid',
] as const;
type Kind = (typeof KINDS)[number];

export interface RecordRow {
  /** Local date for ledger rows, an instant for everything else. */
  date: string | null;
  at: number | null;
  ref: string;
  what: string;
  state: string;
  amount: number | null;
  visit_id: string | null;
  invoice_id: string | null;
}

const LIMIT = 200;

function permission(kind: Kind): Permission {
  if (kind === 'result' || kind === 'uncosted' || (GROUPS.includes(kind as Group) && isCost(kind as Group))) return 'reports.margin';
  return 'reports.sales';
}

/** These rows come from outside the books, so the figure alone does not open them. The attention list asks for the same. */
const ALSO: Partial<Record<Kind, Permission>> = { cases: 'cases.manage', visits_decide: 'visits.read' };

async function accountsIn(ctx: Ctx, kind: Kind): Promise<string[] | null> {
  if (kind !== 'net' && kind !== 'result' && kind !== 'deposits' && !GROUPS.includes(kind as Group)) return null;
  if (kind === 'deposits') return ['2100'];
  const all = await ctx.db.all<{ code: string; type: string }>(sql`SELECT code, type FROM accounts`);
  return all
    .filter((a) => {
      const g = groupOf(a.code, a.type);
      return g !== null && (kind === 'result' || g === kind || (kind === 'net' && (g === 'service' || g === 'retail')));
    })
    .map((a) => a.code);
}

/** The rows behind a figure. No names: visit codes and bill numbers lead to the record for those who may open it. */
function source(ctx: Ctx, branchId: string, kind: Kind, r: Range, accounts: string[] | null): Statement {
  if (accounts) {
    const sign = kind === 'result' || kind === 'net' || kind === 'deposits' || !isCost(kind as Group) ? 'SUM(e.credit) - SUM(e.debit)' : 'SUM(e.debit) - SUM(e.credit)';
    // A liability is a balance, so its rows start at the beginning.
    const from = kind === 'deposits' ? '0000-01-01' : r.from;
    const to = kind === 'deposits' ? '9999-12-31' : r.to;
    return compose(
      `SELECT j.date, NULL AS at, COALESCE(i.number, f.number, v.code, '') AS ref, j.source_type AS what, '' AS state, ${sign} AS amount, COALESCE(i.visit_id, v.id) AS visit_id, COALESCE(i.id, f.invoice_id) AS invoice_id
        FROM journals j JOIN entries e ON e.journal_id = j.id LEFT JOIN invoices i ON i.id = j.source_id LEFT JOIN refunds f ON f.id = j.source_id
          LEFT JOIN tenders t ON t.id = j.source_id LEFT JOIN visits v ON v.id = t.visit_id `,
      sql`WHERE j.branch_id = ${branchId} AND j.date BETWEEN ${from} AND ${to} AND j.posted = 1 AND e.account IN (SELECT value FROM json_each(${JSON.stringify(accounts)})) GROUP BY j.id HAVING SUM(e.credit) <> SUM(e.debit)`,
    );
  }
  const visit = (where: Statement) =>
    compose("SELECT NULL AS date, v.starts AS at, v.code AS ref, 'visit' AS what, v.state, v.quote_total AS amount, v.id AS visit_id, NULL AS invoice_id FROM visits v ", where);
  if (kind === 'bookings')
    return visit(sql`WHERE v.branch_id = ${branchId} AND v.starts >= ${r.start} AND v.starts < ${r.end} AND v.state NOT IN ('held','expired') AND v.confirmed_at IS NOT NULL`);
  if (STATES.includes(kind as (typeof STATES)[number]))
    return visit(sql`WHERE v.branch_id = ${branchId} AND v.starts >= ${r.start} AND v.starts < ${r.end} AND v.state = ${kind} AND v.confirmed_at IS NOT NULL`);
  const bill = "SELECT NULL AS date, i.issued_at AS at, COALESCE(i.number,'') AS ref, 'invoice' AS what, i.state, ";
  switch (kind) {
    case 'future':
      return visit(sql`WHERE v.branch_id = ${branchId} AND v.starts > ${ctx.now} AND v.state = 'confirmed'`);
    case 'unbilled':
      return visit(sql`WHERE v.branch_id = ${branchId} AND v.state = 'completed' AND v.billed = 0 AND v.completed_at >= ${r.start} AND v.completed_at < ${r.end}
        AND v.source <> 'corrective' AND v.quote_total > 0`);
    case 'outstanding':
    case 'unpaid':
      return compose(
        bill,
        `i.total - i.prepaid - (SELECT COALESCE(SUM(amount),0) FROM tenders t WHERE t.invoice_id = i.id AND t.state IN ('verified','disputed'))
          - (SELECT COALESCE(SUM(amount),0) FROM deposit_events d WHERE d.invoice_id = i.id AND d.kind = 'applied') AS amount, i.visit_id, i.id AS invoice_id FROM invoices i `,
        sql`WHERE i.branch_id = ${branchId} AND i.state IN ('draft','issued','partially_paid') AND i.state <> 'draft'`,
      );
    case 'unposted':
      return compose(
        bill,
        sql`i.total AS amount, i.visit_id, i.id AS invoice_id FROM invoices i WHERE i.branch_id = ${branchId} AND i.business_date BETWEEN ${r.from} AND ${r.to} AND i.state IN ('issued','partially_paid','settled') AND i.total > 0
          AND NOT EXISTS (SELECT 1 FROM journals j WHERE j.source_type = 'invoice' AND j.source_id = i.id AND j.posted = 1)`,
      );
    case 'returned':
      return sql`SELECT f.business_date AS date, NULL AS at, f.number AS ref, 'refund' AS what, f.state, f.amount + f.rounding AS amount, NULL AS visit_id, f.invoice_id FROM refunds f JOIN tenders t ON t.id = f.tender_id
        WHERE f.branch_id = ${branchId} AND f.business_date BETWEEN ${r.from} AND ${r.to} AND f.state = 'succeeded' AND t.method <> 'credit'`;
    case 'uncosted':
      return sql`SELECT NULL AS date, m.at, p.name AS ref, 'stock_' || m.kind AS what, '' AS state, NULL AS amount, NULL AS visit_id, NULL AS invoice_id FROM stock_moves m JOIN products p ON p.id = m.product_id
        WHERE m.branch_id = ${branchId} AND m.at >= ${r.start} AND m.at < ${r.end} AND m.kind IN ('sale','consume','waste','sample') AND m.cost IS NULL`;
    case 'visits_decide':
      return sql`SELECT NULL AS date, v.starts AS at, v.code AS ref, 'decide_' || CASE WHEN n.source LIKE 'hours:%' THEN 'hours' WHEN n.source LIKE 'horizon:%' THEN 'horizon' ELSE n.reason END AS what, v.state, NULL AS amount, v.id AS visit_id, NULL AS invoice_id FROM interventions n JOIN visits v ON v.id = n.visit_id
        WHERE n.branch_id = ${branchId} AND n.state = 'open'`;
    case 'cases':
      return sql`SELECT NULL AS date, k.created_at AS at, v.code AS ref, 'case_' || k.origin AS what, k.state, NULL AS amount, v.id AS visit_id, NULL AS invoice_id FROM cases k JOIN visits v ON v.id = k.visit_id
        WHERE k.branch_id = ${branchId} AND k.state <> 'resolved'`;
    default: {
      const pick = compose(
        "SELECT NULL AS date, COALESCE(t.verified_at, t.created_at) AS at, COALESCE(i.number, v.code, '') AS ref, 'paid_' || t.channel AS what, t.state, t.amount + t.rounding AS amount, COALESCE(t.visit_id, i.visit_id) AS visit_id, t.invoice_id FROM tenders t LEFT JOIN invoices i ON i.id = t.invoice_id LEFT JOIN visits v ON v.id = t.visit_id ",
        sql`WHERE t.branch_id = ${branchId} AND `,
      );
      return kind === 'unverified'
        ? compose(pick, "t.state = 'pending'")
        : compose(pick, sql`t.verified_at >= ${r.start} AND t.verified_at < ${r.end} AND t.method <> 'credit' AND t.state IN ('verified','unmatched','disputed')`);
    }
  }
}

export function recordRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/records',
    tag: 'reports',
    summary: 'The records behind one figure of the overview, with their own total',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => rangeQuery().extend({ kind: z.enum(KINDS) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, permission(query.kind), params.branchId);
      const also = ALSO[query.kind];
      if (also) need(ctx, also, params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 366);
      const q = source(ctx, b.id, query.kind, r, await accountsIn(ctx, query.kind));
      const [items, total] = (await ctx.db.many([
        compose('SELECT * FROM (', q, `) ORDER BY date DESC, at DESC, ref LIMIT ${LIMIT}`),
        compose('SELECT COUNT(*) AS n, SUM(amount) AS amount FROM (', q, ')'),
      ])) as [RecordRow[], { n: number; amount: number | null }[]];
      return {
        timeZone: b.time_zone,
        count: total[0]?.n ?? 0,
        amount: total[0]?.amount ?? null,
        items: items.map((i) => ({ date: i.date, at: i.at, ref: i.ref, what: i.what, state: i.state, amount: i.amount, visitId: i.visit_id, invoiceId: i.invoice_id })),
      };
    },
  });
}
