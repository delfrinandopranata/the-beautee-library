import { addDays } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, localDate, money, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { payments, STANDING } from './bills.ts';
import { branchParams, itemParams, needAny, outlet, periodGuard } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { approval, isAlone } from './two-people.ts';

export function expenseRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/expenses',
    tag: 'expenses',
    summary: 'Expenses waiting for approval and those of a period',
    access: 'staff',
    params: branchParams,
    query: () =>
      z.object({
        from: localDate,
        to: localDate,
        account: z
          .string()
          .regex(/^6\d{3}$/)
          .optional(),
        shown: shown(100),
      }),
    handler: async (ctx, { params, query: q }) => {
      needAny(ctx, ['expenses.submit', 'expenses.approve'], params.branchId);
      if (q.from > q.to) throw invalid('date_order');
      const [expenses, accounts, sums] = await ctx.db.many([
        {
          sql: `SELECT x.id, x.date, x.account, a.name_id AS accountId, a.name_en AS accountEn, x.supplier, x.description, x.amount, x.paid_from AS paidFrom, x.invoice_reference AS reference, x.state, x.version,
              x.created_by = ? AS mine, x.alone, x.reason, x.state = 'rejected' AND x.decided_by = x.created_by AS withdrawn, u.name AS submittedBy, d.name AS decidedBy, j.id AS journalId,
              CASE WHEN x.paid_from = '2000' AND (SELECT SUM(p.amount) ${payments('x.id')}) >= x.amount THEN (SELECT MAX(p.date) ${payments('x.id')}) END AS paidOn
            FROM expenses x JOIN accounts a ON a.code = x.account LEFT JOIN users u ON u.id = substr(x.created_by, 7) AND x.created_by = 'staff:' || u.id LEFT JOIN users d ON d.id = substr(x.decided_by, 7) AND x.decided_by = 'staff:' || d.id
              LEFT JOIN journals j ON j.source_type = 'expense' AND j.source_id = x.id
            WHERE x.branch_id = ? AND (x.state = 'submitted' OR (x.date BETWEEN ? AND ? AND x.account = COALESCE(?, x.account))) ORDER BY x.state = 'submitted' DESC, x.date DESC, x.id DESC LIMIT ?`,
          args: [ctx.actor.id, params.branchId, q.from, q.to, q.account ?? null, q.shown + 1],
        },
        sql`SELECT code, name_id AS nameId, name_en AS nameEn FROM accounts WHERE code >= '6000' AND type = 'expense' ORDER BY code`,
        sql`SELECT account, SUM(amount) AS amount FROM expenses WHERE branch_id = ${params.branchId} AND state = 'approved' AND date BETWEEN ${q.from} AND ${q.to} GROUP BY account ORDER BY amount DESC, account`,
      ]);
      const byAccount = sums as { account: string; amount: number }[];
      const { date } = await outlet(ctx, params.branchId);
      const list = cut(expenses as { mine: number; alone: number; withdrawn: number; state: string }[], q.shown);
      const rows = list.rows.map((e) => ({ ...e, mine: e.mine === 1, alone: e.alone === 1, withdrawn: e.withdrawn === 1 }));
      const waits = rows.some((e) => e.mine && e.state === 'submitted') && can(ctx, 'expenses.approve', params.branchId);
      return {
        today: date,
        expenses: rows,
        more: list.more,
        spent: byAccount.reduce((a, x) => a + x.amount, 0),
        byAccount,
        accounts,
        alone: waits && (await isAlone(ctx, 'expenses.approve', params.branchId)),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expenses',
    tag: 'expenses',
    summary: 'Submit an operating cost for approval. Stock is entered through receiving, not here',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({
        date: localDate,
        account: z.string().regex(/^6\d{3}$/),
        supplier: text(120),
        description: required(300),
        amount: money.min(1),
        paidFrom: z.enum([ACCOUNT.bank, ACCOUNT.payable]),
        reference: text(80).transform((v) => v.toUpperCase()),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'expenses.submit', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (body.date > date) throw invalid('date_future');
      if (body.date < addDays(date, -366)) throw invalid('date_past');
      if (!(await ctx.db.one(sql`SELECT 1 FROM accounts WHERE code = ${body.account} AND type = 'expense'`))) throw invalid('invalid_reference');
      const expenseId = newId('exp');
      return {
        status: 201,
        body: { id: expenseId },
        write: [
          stockGuard(params.branchId, body),
          guard('expense_repeated', {
            sql: `? = '' OR NOT EXISTS (SELECT 1 FROM expenses x WHERE x.branch_id = ? AND x.invoice_reference = ? AND lower(x.supplier) = lower(?) AND (x.state = 'submitted' OR (${STANDING})))`,
            args: [body.reference, params.branchId, body.reference, body.supplier],
          }),
          insert('expenses', {
            id: expenseId,
            branch_id: params.branchId,
            date: body.date,
            account: body.account,
            supplier: body.supplier,
            description: body.description,
            amount: body.amount,
            paid_from: body.paidFrom,
            invoice_reference: body.reference,
            created_by: actor.id,
            created_at: ctx.now,
          }),
          ...(await tellApprovers(ctx, 'expenses.approve', {
            kind: 'expense_waits',
            key: `expense_waits:${expenseId}`,
            branchId: params.branchId,
            params: { amount: body.amount },
          })),
        ],
        audit: { action: 'expense.submit', target: expenseId, branchId: params.branchId, detail: { amount: body.amount, account: body.account } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expenses/:id/decide',
    tag: 'expenses',
    summary: 'Another person approves an expense, which posts it once, or rejects it with a reason. The sender may withdraw it',
    access: 'staff',
    params: itemParams,
    body: () => obj({ approve: z.boolean(), reason: text(300).default(''), version }),
    handler: async (ctx, { params, body }) => {
      const actor = ctx.actor;
      needAny(ctx, ['expenses.submit', 'expenses.approve'], params.branchId);
      const x = await ctx.db.one<{
        date: string;
        account: string;
        supplier: string;
        amount: number;
        paid_from: string;
        invoice_reference: string;
        created_by: string;
        state: string;
        description: string;
      }>(sql`SELECT * FROM expenses WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!x) throw notFound();
      const withdraws = !body.approve && x.created_by === actor.id;
      if (!withdraws) need(ctx, 'expenses.approve', params.branchId);
      if (!withdraws && !body.approve && !body.reason) throw conflict('reason_required');
      if (x.state !== 'submitted') throw conflict('already_decided');
      const by = await approval(ctx, 'expenses.approve', params.branchId, body.approve ? x.created_by : null);
      return {
        body: { state: body.approve ? 'approved' : 'rejected' },
        write: [
          guard('stale_version', sql`(SELECT version FROM expenses WHERE id = ${params.id} AND state = 'submitted') = ${body.version}`),
          ...by.guard,
          ...(body.approve
            ? [stockGuard(params.branchId, { reference: x.invoice_reference, supplier: x.supplier, amount: x.amount, date: x.date }), periodGuard(params.branchId, x.date)]
            : []),
          sql`UPDATE expenses SET state = ${body.approve ? 'approved' : 'rejected'}, decided_by = ${actor.id}, alone = ${by.alone}, reason = ${body.approve ? '' : body.reason}, version = version + 1 WHERE id = ${params.id}`,
          ...(body.approve
            ? journalWrites(ctx, {
                branchId: params.branchId,
                date: x.date,
                source: { type: 'expense', id: params.id },
                memo: x.description,
                entries: [
                  [x.account, x.amount],
                  [x.paid_from, -x.amount],
                ],
              })
            : []),
          settled(ctx, `expense_waits:${params.id}`),
          ...answer(ctx, x.created_by, {
            kind: body.approve ? 'expense_approved' : 'expense_rejected',
            key: `expense:${params.id}`,
            branchId: params.branchId,
            params: { amount: x.amount },
          }),
        ],
        audit: {
          action: body.approve ? 'expense.approve' : withdraws ? 'expense.withdraw' : 'expense.reject',
          target: params.id,
          branchId: params.branchId,
          detail: { amount: x.amount, ...by.detail },
        },
      };
    },
  });
}

/**
 * An expense and a delivery are the same purchase when they carry the same invoice number. When either
 * has none, the same supplier and amount within three months counts as the same purchase too.
 */
const SAME = `((r.invoice_reference <> '' AND upper(trim(r.invoice_reference)) = x.invoice_reference)
  OR ((trim(r.invoice_reference) = '' OR x.invoice_reference = '') AND x.supplier <> '' AND lower(trim(x.supplier)) = lower(trim(r.supplier)) AND x.amount = r.total
    AND abs(r.at - unixepoch(x.date)) < 90 * 86400))`;

/** A purchase that was received as stock is already on the books as inventory. */
function stockGuard(branchId: string, x: { reference: string; supplier: string; amount: number; date: string }) {
  return guard('expense_is_stock', {
    sql: `NOT EXISTS (SELECT 1 FROM (SELECT c.invoice_reference, c.total, c.at, s.name AS supplier FROM receipts c JOIN purchase_orders o ON o.id = c.order_id JOIN suppliers s ON s.id = o.supplier_id WHERE c.branch_id = ?) r
      JOIN (SELECT ? AS invoice_reference, ? AS supplier, ? AS amount, ? AS date) x ON ${SAME})`,
    args: [branchId, x.reference, x.supplier, x.amount, x.date],
  });
}

/** The other way round: a delivery of something that is already on the books as an expense. */
export function notExpensed(ctx: Ctx, branchId: string, supplierId: string, r: { reference: string; total: number }) {
  return guard('stock_is_expense', {
    sql: `NOT EXISTS (SELECT 1 FROM (SELECT ? AS invoice_reference, ? AS total, ? AS at, (SELECT name FROM suppliers WHERE id = ?) AS supplier) r
      JOIN expenses x ON x.branch_id = ? AND ${STANDING} AND ${SAME})`,
    args: [r.reference, r.total, ctx.now, supplierId, branchId],
  });
}
