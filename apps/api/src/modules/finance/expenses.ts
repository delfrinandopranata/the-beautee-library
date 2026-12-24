import { addDays } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, localDate, money, obj, read, required, text, version, write } from '../../core/router.ts';
import { branchParams, itemParams, needAny, outlet } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';

export function expenseRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/expenses',
    tag: 'expenses',
    summary: 'Expenses waiting for approval and those of a period',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ from: localDate, to: localDate }),
    handler: async (ctx, { params, query: q }) => {
      needAny(ctx, ['expenses.submit', 'expenses.approve'], params.branchId);
      if (q.from > q.to) throw invalid('date_order');
      const [expenses, accounts] = await ctx.db.many([
        sql`SELECT x.id, x.date, x.account, a.name_id AS accountId, a.name_en AS accountEn, x.supplier, x.description, x.amount, x.paid_from AS paidFrom, x.invoice_reference AS reference, x.state, x.version,
              x.created_by = ${ctx.actor.id} AS mine, u.name AS submittedBy, d.name AS decidedBy, j.id AS journalId
            FROM expenses x JOIN accounts a ON a.code = x.account LEFT JOIN users u ON x.created_by = 'staff:' || u.id LEFT JOIN users d ON x.decided_by = 'staff:' || d.id
              LEFT JOIN journals j ON j.source_type = 'expense' AND j.source_id = x.id
            WHERE x.branch_id = ${params.branchId} AND (x.state = 'submitted' OR x.date BETWEEN ${q.from} AND ${q.to}) ORDER BY x.state = 'submitted' DESC, x.date DESC, x.id DESC LIMIT 300`,
        sql`SELECT code, name_id AS nameId, name_en AS nameEn FROM accounts WHERE code >= '6000' AND type = 'expense' ORDER BY code`,
      ]);
      const { date } = await outlet(ctx, params.branchId);
      return { today: date, expenses: (expenses as { mine: number }[]).map((e) => ({ ...e, mine: e.mine === 1 })), accounts };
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
          stockGuard(params.branchId, body.reference),
          guard(
            'expense_repeated',
            sql`${body.reference} = '' OR NOT EXISTS (SELECT 1 FROM expenses WHERE branch_id = ${params.branchId} AND invoice_reference = ${body.reference} AND lower(supplier) = lower(${body.supplier}) AND state <> 'rejected')`,
          ),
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
        ],
        audit: { action: 'expense.submit', target: expenseId, branchId: params.branchId, detail: { amount: body.amount, account: body.account } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expenses/:id/decide',
    tag: 'expenses',
    summary: 'Another person approves an expense, which posts it once, or rejects it',
    access: 'staff',
    params: itemParams,
    body: () => obj({ approve: z.boolean(), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'expenses.approve', params.branchId);
      const x = await ctx.db.one<{
        date: string;
        account: string;
        amount: number;
        paid_from: string;
        invoice_reference: string;
        created_by: string;
        state: string;
        description: string;
      }>(sql`SELECT * FROM expenses WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!x) throw notFound();
      if (x.state !== 'submitted') throw conflict('already_decided');
      if (body.approve && x.created_by === actor.id) throw conflict('second_person_required');
      return {
        body: { state: body.approve ? 'approved' : 'rejected' },
        write: [
          guard('stale_version', sql`(SELECT version FROM expenses WHERE id = ${params.id} AND state = 'submitted') = ${body.version}`),
          ...(body.approve ? [stockGuard(params.branchId, x.invoice_reference)] : []),
          sql`UPDATE expenses SET state = ${body.approve ? 'approved' : 'rejected'}, decided_by = ${actor.id}, version = version + 1 WHERE id = ${params.id}`,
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
        ],
        audit: { action: body.approve ? 'expense.approve' : 'expense.reject', target: params.id, branchId: params.branchId, detail: { amount: x.amount } },
      };
    },
  });
}

/** A supplier invoice that was received as stock is already on the books as inventory. */
function stockGuard(branchId: string, reference: string) {
  return guard(
    'expense_is_stock',
    sql`${reference} = '' OR NOT EXISTS (SELECT 1 FROM receipts WHERE branch_id = ${branchId} AND invoice_reference <> '' AND upper(trim(invoice_reference)) = ${reference})`,
  );
}
