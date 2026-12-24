import * as z from 'zod';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, id, money, obj, write } from '../../core/router.ts';
import { collected, getInvoice } from './collect.ts';
import { itemParams, outlet, reference } from './common.ts';
import { ACCOUNT, CHANNEL_ACCOUNT, journalWrites } from './ledger.ts';
import { getTender, readReference, received, referenceGuard, stored } from './tenders.ts';

/** Money that a sale has no room for: it was settled another way, cancelled, or less was owed. */
export function lateRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/sales/:id/late-payment',
    tag: 'checkout',
    summary: 'Record a payment that arrived after the sale was settled or cancelled, or that is more than what is owed. It is held for the client until it is given back',
    access: 'staff',
    params: itemParams,
    body: () =>
      obj({
        channel: z.enum(['qris', 'transfer', 'card']),
        amount: money.min(1),
        reference: reference(),
        seenInMerchantRecord: z.literal(true),
        /** The payment that was still waiting, when this is the one that arrived. */
        tenderId: id.nullable().default(null),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'tenders.verify', params.branchId);
      const [inv, waiting, { date }] = await Promise.all([
        getInvoice(ctx, params.id, params.branchId),
        body.tenderId ? getTender(ctx, body.tenderId, params.branchId) : null,
        outlet(ctx, params.branchId),
      ]);
      if (inv.state === 'draft') throw conflict('invalid_transition');
      if (waiting && waiting.invoice_id !== inv.id) throw notFound();
      if (waiting && waiting.state !== 'pending') throw conflict('invalid_transition');
      const open = inv.state === 'issued' || inv.state === 'partially_paid';
      if (open && body.amount <= inv.total - inv.prepaid - (await collected(ctx, inv.id))) throw conflict('payment_fits');
      const merchant = stored(body.channel, inv.branch_id);
      const ref = readReference(body.channel, body.reference);
      const tenderId = waiting?.id ?? newId('tnd');
      const seen = { state: 'unmatched', amount: body.amount, reference: ref, verified_by: actor.id, verified_at: ctx.now };
      return {
        status: 201,
        body: { id: tenderId, state: 'unmatched' },
        write: [
          guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id}) = ${inv.version}`),
          referenceGuard(merchant, ref, tenderId),
          ...(waiting
            ? [
                guard('invalid_transition', sql`(SELECT state FROM tenders WHERE id = ${tenderId}) = 'pending'`),
                sql`UPDATE tenders SET state = 'unmatched', amount = ${body.amount}, method = ${merchant.method}, merchant = ${merchant.merchant}, reference = ${ref}, verified_by = ${actor.id}, verified_at = ${ctx.now}, version = version + 1 WHERE id = ${tenderId}`,
              ]
            : [
                insert('tenders', { id: tenderId, branch_id: inv.branch_id, purpose: 'sale', invoice_id: inv.id, created_by: actor.id, created_at: ctx.now, ...merchant, ...seen }),
              ]),
          ...journalWrites(ctx, {
            branchId: inv.branch_id,
            date,
            source: { type: 'tender', id: tenderId },
            entries: received(CHANNEL_ACCOUNT[body.channel], body.amount, ACCOUNT.unmatched),
          }),
        ],
        audit: { action: 'tender.late', target: tenderId, branchId: inv.branch_id, detail: { invoiceId: inv.id, amount: body.amount } },
      };
    },
  });
}
