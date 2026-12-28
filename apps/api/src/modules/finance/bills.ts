import * as z from 'zod';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type SqlValue } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { type App, cut, id, lazy, localDate, money, obj, read, shown, text, write } from '../../core/router.ts';
import { branchParams, outlet, periodGuard, refuseCardNumber } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';

const undone = (type: 'expense' | 'bill_payment', column: string) =>
  `EXISTS (SELECT 1 FROM journals j JOIN journals u ON u.source_type = 'reversal' AND u.source_id = j.id WHERE j.source_type = '${type}' AND j.source_id = ${column})`;

/** An approved expense that was not undone in the books afterwards. Expects the expense as `x`. */
export const STANDING = `x.state = 'approved' AND NOT ${undone('expense', 'x.id')}`;
/** Payments of one bill that still stand. Ids are unique across expenses and deliveries. */
export const payments = (source: string) => `FROM bill_payments p WHERE p.source_id = ${source} AND NOT ${undone('bill_payment', 'p.id')}`;

/** What went back to the supplier from a delivery. A lot that came in twice counts for the delivery before the return. */
const RETURNED = `(SELECT COALESCE(SUM(m.cost), 0) FROM json_each(r.lines) l JOIN stock_moves m ON m.lot_id = json_extract(l.value, '$.lotId') AND m.kind = 'supplier_return' AND m.branch_id = r.branch_id
  WHERE (SELECT q.source FROM stock_moves q WHERE q.lot_id = m.lot_id AND q.kind = 'receive' AND q.branch_id = r.branch_id AND q.at <= m.at ORDER BY q.at DESC, q.rowid DESC LIMIT 1) = 'receipt:' || r.id)`;

/** Everything of an outlet that was booked as owed and is not fully paid. Takes the outlet twice. */
const OPEN = `SELECT b.*, b.total - b.paid AS owed FROM (
    SELECT 'expense' AS kind, x.id, x.supplier, x.description, x.invoice_reference AS reference, x.date, x.amount AS total, (SELECT COALESCE(SUM(p.amount), 0) ${payments('x.id')}) AS paid
      FROM expenses x WHERE x.branch_id = ? AND x.paid_from = '${ACCOUNT.payable}' AND ${STANDING}
    UNION ALL
    SELECT 'receipt', r.id, s.name, '', CASE WHEN r.invoice_reference <> '' THEN r.invoice_reference ELSE r.reference END, j.date, r.total - ${RETURNED}, (SELECT COALESCE(SUM(p.amount), 0) ${payments('r.id')})
      FROM receipts r JOIN journals j ON j.source_type = 'receipt' AND j.source_id = r.id JOIN purchase_orders o ON o.id = r.order_id JOIN suppliers s ON s.id = o.supplier_id WHERE r.branch_id = ?
  ) b WHERE b.total > b.paid`;

interface Bill {
  kind: 'expense' | 'receipt';
  id: string;
  supplier: string;
  description: string;
  reference: string;
  date: string;
  total: number;
  paid: number;
  owed: number;
}

const billParams = lazy(() => z.object({ branchId: id, kind: z.enum(['expense', 'receipt']), id }));

export function billRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/bills',
    tag: 'expenses',
    summary: 'Expenses and deliveries that still have to be paid, oldest first',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'ledger.read', params.branchId);
      const both: SqlValue[] = [params.branchId, params.branchId];
      const [found, sums] = (await ctx.db.many([
        { sql: `${OPEN} ORDER BY b.date, b.id LIMIT ?`, args: [...both, query.shown + 1] },
        { sql: `SELECT COALESCE(SUM(owed), 0) AS owed FROM (${OPEN})`, args: both },
      ])) as [Bill[], { owed: number }[]];
      const { rows, more } = cut(found, query.shown);
      return { items: rows, more, owed: sums[0]?.owed ?? 0, today: (await outlet(ctx, params.branchId)).date };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/bills/:kind/:id/pay',
    tag: 'expenses',
    summary: 'Record that a bill was paid from the bank, in full or in part. Undo it in the ledger',
    access: 'staff',
    params: billParams,
    body: () => obj({ amount: money.min(1), owed: money, date: localDate, reference: text(80) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'ledger.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (body.date > date) throw invalid('date_future');
      refuseCardNumber(body.reference.replace(/\s/g, ''));
      const one = { sql: `${OPEN} AND b.kind = ? AND b.id = ?`, args: [params.branchId, params.branchId, params.kind, params.id] };
      const bill = await ctx.db.one<Bill>(one);
      if (!bill) throw conflict('bill_not_open');
      if (body.amount > bill.owed) throw conflict('bill_too_much', { owed: bill.owed });
      const paymentId = newId('bpy');
      return {
        status: 201,
        body: { id: paymentId, owed: bill.owed - body.amount },
        write: [
          periodGuard(params.branchId, body.date),
          // Two people who record the same payment at once would otherwise pay it twice.
          guard('stale_version', { sql: `(SELECT owed FROM (${one.sql})) = ?`, args: [...one.args, body.owed] }),
          insert('bill_payments', {
            id: paymentId,
            branch_id: params.branchId,
            kind: params.kind,
            source_id: params.id,
            amount: body.amount,
            date: body.date,
            reference: body.reference,
            paid_by: actor.id,
            at: ctx.now,
          }),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date: body.date,
            source: { type: 'bill_payment', id: paymentId },
            memo: [bill.supplier || bill.description, bill.reference, body.reference].filter(Boolean).join(', '),
            entries: [
              [ACCOUNT.payable, body.amount],
              [ACCOUNT.bank, -body.amount],
            ],
          }),
        ],
        audit: { action: 'bill.pay', target: params.id, branchId: params.branchId, detail: { amount: body.amount, kind: params.kind } },
      };
    },
  });
}
