import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insertMany, json, type Statement, sql } from '../../core/db.ts';
import { conflict } from '../../core/errors.ts';
import { type App, obj, required, version, write } from '../../core/router.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { returnWrites } from '../operations/stock.ts';
import { collected, getInvoice, type InvoiceRow, linesOf } from './collect.ts';
import { itemParams, outlet } from './common.ts';
import { ACCOUNT, goodsCostWrites, journalWrites, REVENUE, reverseWrites } from './ledger.ts';
import type { RefundLine } from './refunds.ts';
import { approval } from './two-people.ts';

const PREPAID = ['package', 'membership', 'gift'];
const OPEN = ['issued', 'partially_paid'];
const versionGuard = (inv: Pick<InvoiceRow, 'id' | 'state'>, wanted: number) =>
  guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id} AND state = ${inv.state}) = ${wanted}`);

/** Everything that was paid went back, and no refund is still on its way. */
const nothingKept = (invoiceId: string): Guard =>
  guard(
    'void_paid',
    sql`(SELECT COALESCE(SUM(amount), 0) FROM tenders WHERE invoice_id = ${invoiceId} AND state IN ('verified','disputed')) + (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE invoice_id = ${invoiceId} AND kind = 'applied')
      = (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE invoice_id = ${invoiceId} AND state = 'succeeded') AND NOT EXISTS (SELECT 1 FROM refunds WHERE invoice_id = ${invoiceId} AND state = 'pending')`,
  );
async function checkNothingKept(ctx: Ctx, invoiceId: string): Promise<void> {
  const { check } = nothingKept(invoiceId);
  if (!(await ctx.db.one({ sql: `SELECT 1 WHERE ${check.sql}`, args: check.args }))) throw conflict('void_paid');
}

/** Payments that nobody waits for any longer. Money that still arrives is recorded as late. */
const stopWaiting = (invoiceId: string, note: string) =>
  sql`UPDATE tenders SET state = 'failed', note = ${note}, version = version + 1 WHERE invoice_id = ${invoiceId} AND state = 'pending'`;

/** What refunds left of a partly paid sale: sales, tax, tips, commission and goods go back to where they were. */
async function cancelRest(ctx: Ctx, inv: InvoiceRow, date: string): Promise<(Statement | Guard)[]> {
  const [lines, refunds, earned] = await Promise.all([
    linesOf(ctx, inv.id),
    ctx.db.all<{ lines: string; tip: number }>(sql`SELECT lines, tip FROM refunds WHERE invoice_id = ${inv.id} AND state = 'succeeded'`),
    ctx.db.all<{ staff_id: string; what: 'commission' | 'tip'; amount: number; invoice_line_id: string | null }>(sql`
      SELECT staff_id, CASE WHEN kind LIKE 'tip%' THEN 'tip' ELSE 'commission' END AS what, SUM(amount) AS amount, invoice_line_id FROM earnings
      WHERE branch_id = ${inv.branch_id} AND kind <> 'adjustment' AND (source = ${inv.id} OR source IN (SELECT 'refund:' || id FROM refunds WHERE invoice_id = ${inv.id})
        OR invoice_line_id IN (SELECT id FROM invoice_lines WHERE invoice_id = ${inv.id})) GROUP BY staff_id, what, invoice_line_id HAVING SUM(amount) <> 0`),
  ]);
  const due = inv.total - inv.prepaid - (await collected(ctx, inv.id));
  const back = refunds.flatMap((r) => json<RefundLine[]>(r.lines, []));
  const left = (lineId: string, part: 'amount' | 'tax' | 'service', full: number) => full - back.reduce((a, b) => a + (b.lineId === lineId ? b[part] : 0), 0);
  const commission = earned.reduce((a, e) => a + (e.what === 'commission' ? e.amount : 0), 0);
  // Whoever refunded a product already said how many went back on the shelf.
  const products = lines.filter((l) => l.kind === 'product' && !back.some((b) => b.lineId === l.id)).map((l) => ({ productId: l.ref_id, quantity: l.qty }));
  return [
    ...insertMany(
      'earnings',
      ['id', 'branch_id', 'staff_id', 'kind', 'amount', 'date', 'invoice_line_id', 'source', 'created_at'],
      earned.map((e) => [newId('ern'), inv.branch_id, e.staff_id, `${e.what}_reversal`, -e.amount, date, e.invoice_line_id, `void:${e.invoice_line_id ?? inv.id}`, ctx.now]),
    ),
    ...(products.length ? await returnWrites(ctx, inv.branch_id, products, { kind: 'void', id: inv.id, sale: { kind: 'invoice', id: inv.id } }) : []),
    ...(products.length ? goodsCostWrites(ctx, inv.branch_id, date, `void:${inv.id}`, 'sale_return') : []),
    ...journalWrites(ctx, {
      branchId: inv.branch_id,
      date,
      source: { type: 'sale_cancel', id: inv.id },
      entries: [
        [ACCOUNT.receivable, -due],
        [ACCOUNT.packages, -inv.prepaid],
        ...lines.map((l) => [REVENUE[l.kind], left(l.id, 'amount', l.earned)] as const),
        [ACCOUNT.serviceCharge, lines.reduce((a, l) => a + left(l.id, 'service', l.service_charge), 0)],
        [ACCOUNT.tax, lines.reduce((a, l) => a + left(l.id, 'tax', l.tax), 0)],
        [ACCOUNT.tips, inv.tip - refunds.reduce((a, r) => a + r.tip, 0)],
        [ACCOUNT.commissionDue, commission],
        [ACCOUNT.commission, -commission],
      ],
    }),
  ];
}

/** A sale nobody paid anything for. Every posting is turned around. */
async function undoAll(ctx: Ctx, inv: InvoiceRow, date: string): Promise<(Statement | Guard)[]> {
  const products = (await linesOf(ctx, inv.id)).filter((l) => l.kind === 'product').map((l) => ({ productId: l.ref_id, quantity: l.qty }));
  return [
    sql`INSERT INTO earnings (id, branch_id, staff_id, kind, amount, date, invoice_line_id, source, created_at)
      SELECT ${`${newId('ern')}_`} || e.rowid, e.branch_id, e.staff_id, e.kind || '_reversal', -e.amount, ${date}, e.invoice_line_id, 'void:' || e.source, ${ctx.now} FROM earnings e
      WHERE e.kind IN ('commission','tip') AND (e.source = ${inv.id} OR e.source IN (SELECT id FROM invoice_lines WHERE invoice_id = ${inv.id}))`,
    ...(products.length
      ? [
          ...(await returnWrites(ctx, inv.branch_id, products, { kind: 'void', id: inv.id, sale: { kind: 'invoice', id: inv.id } })),
          ...goodsCostWrites(ctx, inv.branch_id, date, `void:${inv.id}`, 'sale_return'),
        ]
      : []),
    ...(await reverseWrites(ctx, { type: 'invoice', id: inv.id }, date, 'void')),
  ];
}

/** The news that someone asked to end this sale. */
const waiting = (saleId: string) => `sale_waits:${saleId}`;

/** Ways a sale ends without being paid in full. */
export function closingRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/sales/:id/void-request',
    tag: 'checkout',
    summary: 'Ask to cancel an issued sale that holds no money, or to write off what is still owed. An empty reason withdraws the request',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version, reason: required(300).nullable(), as: z.enum(['void', 'write_off']).default('void') }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (!OPEN.includes(inv.state)) throw conflict('void_paid');
      if (body.reason) {
        if (inv.void_by) throw conflict('already_requested');
        if (body.as === 'void') await checkNothingKept(ctx, inv.id);
        else await checkOwed(ctx, inv);
      }
      const asked = body.as === 'void' ? 'invoice.void_request' : 'invoice.write_off_request';
      const withdrawn = inv.close_as === 'void' ? 'invoice.void_withdraw' : 'invoice.write_off_withdraw';
      return {
        body: { version: inv.version + 1 },
        write: [
          versionGuard(inv, body.version),
          ...(body.reason && body.as === 'void' ? [nothingKept(inv.id)] : []),
          sql`UPDATE invoices SET void_reason = ${body.reason}, void_by = ${body.reason ? actor.id : null}, close_as = ${body.reason ? body.as : 'void'}, version = version + 1 WHERE id = ${inv.id}`,
          settled(ctx, waiting(inv.id)),
          ...(body.reason
            ? await tellApprovers(ctx, 'refunds.approve', {
                kind: body.as === 'void' ? 'sale_void_waits' : 'sale_write_off_waits',
                key: `${waiting(inv.id)}:${inv.version}`,
                branchId: inv.branch_id,
                params: { number: inv.number, saleId: inv.id },
              })
            : answer(ctx, inv.void_by, { kind: 'sale_kept', key: `sale:${inv.id}:${inv.version}`, branchId: inv.branch_id, params: { number: inv.number, saleId: inv.id } })),
        ],
        audit: { action: body.reason ? asked : withdrawn, target: inv.id, branchId: inv.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/void',
    tag: 'checkout',
    summary: 'A second person cancels a sale that holds no money. It keeps its number and every posting is reversed',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'refunds.approve', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (!OPEN.includes(inv.state) || !inv.void_by || inv.close_as !== 'void') throw conflict('invalid_transition');
      const by = await approval(ctx, 'refunds.approve', params.branchId, inv.void_by);
      await checkNothingKept(ctx, inv.id);
      const { date } = await outlet(ctx, params.branchId);
      return {
        body: { version: inv.version + 1, state: 'void' },
        write: [
          versionGuard(inv, body.version),
          ...by.guard,
          nothingKept(inv.id),
          sql`UPDATE invoices SET state = 'void', voided_by = ${actor.id}, alone = ${by.alone}, version = version + 1 WHERE id = ${inv.id}`,
          stopWaiting(inv.id, 'invoice void'),
          sql`UPDATE promo_uses SET released_at = ${ctx.now} WHERE invoice_id = ${inv.id} AND released_at IS NULL`,
          ...(inv.state === 'issued' ? await undoAll(ctx, inv, date) : await cancelRest(ctx, inv, date)),
          settled(ctx, waiting(inv.id)),
          ...answer(ctx, inv.void_by, { kind: 'sale_voided', key: `sale:${inv.id}:${inv.version}`, branchId: inv.branch_id, params: { number: inv.number, saleId: inv.id } }),
        ],
        audit: { action: 'invoice.void', target: inv.id, branchId: inv.branch_id, detail: { total: inv.total, ...by.detail } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/write-off',
    tag: 'checkout',
    summary: 'A second person gives up what a client still owes. The sale stays, and the rest becomes a bad debt expense',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'refunds.approve', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (!OPEN.includes(inv.state) || !inv.void_by || inv.close_as !== 'write_off') throw conflict('invalid_transition');
      const by = await approval(ctx, 'refunds.approve', params.branchId, inv.void_by);
      const [due, { date }] = await Promise.all([checkOwed(ctx, inv), outlet(ctx, params.branchId)]);
      return {
        body: { version: inv.version + 1, state: 'settled', writtenOff: due },
        write: [
          // Every payment changes the version, so the amount is what is owed at this moment.
          versionGuard(inv, body.version),
          ...by.guard,
          sql`UPDATE invoices SET state = 'settled', settled_at = ${ctx.now}, written_off = ${due}, voided_by = ${actor.id}, alone = ${by.alone}, version = version + 1 WHERE id = ${inv.id}`,
          stopWaiting(inv.id, 'written off'),
          ...journalWrites(ctx, {
            branchId: inv.branch_id,
            date,
            source: { type: 'write_off', id: inv.id },
            memo: inv.void_reason ?? '',
            entries: [
              [ACCOUNT.badDebt, due],
              [ACCOUNT.receivable, -due],
            ],
          }),
          settled(ctx, waiting(inv.id)),
          ...answer(ctx, inv.void_by, { kind: 'sale_written_off', key: `sale:${inv.id}:${inv.version}`, branchId: inv.branch_id, params: { number: inv.number, saleId: inv.id } }),
        ],
        audit: { action: 'invoice.write_off', target: inv.id, branchId: inv.branch_id, detail: { amount: due, ...by.detail } },
      };
    },
  });
}

/** What can be written off. Packages, memberships and gifts were never handed out, so such a sale is cancelled instead. */
async function checkOwed(ctx: Ctx, inv: InvoiceRow): Promise<number> {
  const [lines, paid] = await Promise.all([linesOf(ctx, inv.id), collected(ctx, inv.id)]);
  if (lines.some((l) => PREPAID.includes(l.kind))) throw conflict('write_off_prepaid');
  return inv.total - inv.prepaid - paid;
}
