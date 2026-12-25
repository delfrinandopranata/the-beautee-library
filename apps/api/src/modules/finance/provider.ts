import * as z from 'zod';
import { need } from '../../core/context.ts';
import { ApiError } from '../../core/errors.ts';
import { type App, obj, write } from '../../core/router.ts';
import { itemParams } from './common.ts';
import { getTender } from './tenders.ts';

export interface PaymentRequest {
  tenderId: string;
  branchId: string;
  /** In the smallest unit of the currency. */
  amount: number;
}
export interface Started {
  /** The provider's own id of this payment. */
  reference: string;
  /** Text of a QR code made for exactly this amount. */
  qr: string;
  expiresAt: number;
}
/** What a provider says about a payment after its own record was asked. Never what a client shows. */
export interface Confirmed {
  reference: string;
  amount: number;
  state: 'paid' | 'waiting' | 'failed';
}

/**
 * The place where automatic payment confirmation would connect. Going live with a real provider also needs
 * the salon's own contract, stored secrets, a signed callback and a review. None of that exists yet.
 */
export interface PaymentProvider {
  readonly id: string;
  readonly automatic: boolean;
  start(request: PaymentRequest): Promise<Started>;
  confirm(request: PaymentRequest): Promise<Confirmed>;
}

const off = (): Promise<never> => Promise.reject(new ApiError(409, 'automatic_payment_off'));

/** Every payment is checked by a person in the merchant record. */
export const offProvider: PaymentProvider = { id: 'off', automatic: false, start: off, confirm: off };

export const paymentProvider = (): PaymentProvider => offProvider;

export function providerRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/tenders/:id/automatic',
    tag: 'checkout',
    summary: 'Ask the payment provider to start or confirm a payment. Always refused while automatic confirmation is off',
    access: 'staff',
    params: itemParams,
    body: () => obj({ step: z.enum(['start', 'confirm']) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'tenders.verify', params.branchId);
      const t = await getTender(ctx, params.id, params.branchId);
      const answer = await paymentProvider()[body.step]({ tenderId: t.id, branchId: t.branch_id, amount: t.amount });
      // A provider's answer is only shown. Settling stays with the verify step and its reference check.
      return { body: answer, write: [], audit: { action: 'tender.automatic', target: t.id, branchId: t.branch_id, detail: { step: body.step } } };
    },
  });
}
