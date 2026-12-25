import { CURRENCIES, type Currency, cashFor } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import type { Command } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, id, lazy, money, obj, required, version, write } from '../../core/router.ts';
import { advance, collected, depositEvents, getInvoice, giftHash } from './collect.ts';
import { cleanReference, itemParams, outlet, reference, refuseCardNumber } from './common.ts';
import { ACCOUNT, CHANNEL_ACCOUNT, type Channel, journalWrites } from './ledger.ts';

const tenderParams = lazy(() => z.object({ branchId: id, id, tenderId: id }));
const positive = lazy(() => money.min(1));

export interface TenderRow {
  id: string;
  branch_id: string;
  purpose: 'sale' | 'deposit';
  invoice_id: string | null;
  visit_id: string | null;
  method: 'cash' | 'qris' | 'card' | 'credit';
  channel: Channel;
  /** What it settles. Cash that was kept is this plus the rounding. */
  amount: number;
  rounding: number;
  state: 'pending' | 'verified' | 'failed' | 'disputed' | 'unmatched';
  reference: string | null;
  merchant: string;
  credit_account_id: string | null;
  version: number;
}

export async function getTender(ctx: Ctx, tenderId: string, branchId: string): Promise<TenderRow> {
  const row = await ctx.db.one<TenderRow>(sql`SELECT * FROM tenders WHERE id = ${tenderId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

/** How a channel is stored. References are unique for each merchant account. */
export function stored(channel: 'qris' | 'transfer' | 'card', branchId: string): { method: 'qris' | 'card'; merchant: string } {
  if (channel === 'transfer') return { method: 'qris', merchant: 'transfer' };
  return channel === 'card' ? { method: 'card', merchant: `card:${branchId}` } : { method: 'qris', merchant: '' };
}

/** One merchant reference can pay for one thing only. A unique index enforces the same rule. */
export function referenceGuard(m: { method: string; merchant: string }, ref: string, except = ''): Guard {
  return guard(
    'reference_used',
    sql`NOT EXISTS (SELECT 1 FROM tenders WHERE method = ${m.method} AND merchant = ${m.merchant} AND reference = ${ref} AND state <> 'failed' AND id <> ${except})`,
  );
}

export function readReference(channel: 'qris' | 'transfer' | 'card', value: string): string {
  const ref = cleanReference(value);
  if (ref.length < 4) throw invalid('reference_short');
  if (channel === 'card') refuseCardNumber(ref);
  return ref;
}

/** The open drawer that takes cash now. */
export async function openDrawer(ctx: Ctx, branchId: string): Promise<{ id: string; guard: Guard }> {
  const row = await ctx.db.one<{ id: string }>(sql`SELECT id FROM drawers WHERE branch_id = ${branchId} AND state = 'open'`);
  if (!row) throw conflict('drawer_needed');
  return { id: row.id, guard: guard('drawer_needed', sql`EXISTS (SELECT 1 FROM drawers WHERE id = ${row.id} AND state = 'open')`) };
}

/** Cash for what is due, to the smallest coin. `given` has to be possible in cash as well. */
export function takeCash(amount: number, due: number, currency: Currency, given = 0) {
  const take = cashFor(amount, due, currency);
  if (!take || given % CURRENCIES[currency].coin !== 0) throw invalid('cash_step');
  return { ...take, rounding: take.cash - take.amount };
}

/** The ledger side of money that arrived. What rounding adds or leaves out has an account of its own. */
export const received = (account: string, amount: number, against: string, rounding = 0) =>
  [
    [account, amount + rounding],
    [against, -amount],
    [ACCOUNT.cashRounding, -rounding],
  ] as const;

export function tenderRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/sales/:id/tenders',
    tag: 'checkout',
    summary: 'Take cash or prepaid credit now, or start a QRIS, transfer or card payment that still has to be verified',
    access: 'staff',
    params: itemParams,
    body: () =>
      z.discriminatedUnion('method', [
        obj({ method: z.literal('cash'), amount: positive(), given: money, version }),
        obj({ method: z.literal('credit'), amount: positive(), code: z.string().trim().min(8).max(40).nullable().default(null), accountId: id.nullable().default(null), version }),
        obj({ method: z.enum(['qris', 'transfer', 'card']), amount: positive(), version }),
      ]),
    handler: async (ctx, { params, body }): Promise<Command> => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (inv.version !== body.version) throw conflict('stale_version', { version: inv.version });
      if (inv.void_by) throw conflict('void_requested');
      const { date, branch } = await outlet(ctx, params.branchId);
      const tenderId = newId('tnd');
      const audit = { action: 'tender.create', target: tenderId, branchId: inv.branch_id, detail: { invoiceId: inv.id, method: body.method, amount: body.amount } };
      const row = { id: tenderId, branch_id: inv.branch_id, purpose: 'sale', invoice_id: inv.id, amount: body.amount, created_by: actor.id, created_at: ctx.now };
      const done = { state: 'verified', verified_by: actor.id, verified_at: ctx.now };
      const posting = (channel: Channel, amount = body.amount, rounding = 0) =>
        journalWrites(ctx, {
          branchId: inv.branch_id,
          date,
          source: { type: 'tender', id: tenderId },
          entries: received(CHANNEL_ACCOUNT[channel], amount, ACCOUNT.receivable, rounding),
        });

      if (body.method === 'cash') {
        let rounding = 0;
        const [step, drawer] = await Promise.all([
          advance(ctx, inv, (due) => {
            const take = takeCash(body.amount, due, branch.currency, body.given);
            if (body.given < take.cash) throw invalid('cash_short');
            rounding = take.rounding;
            return take.amount;
          }),
          openDrawer(ctx, inv.branch_id),
        ]);
        const cash = step.amount + rounding;
        const change = body.given - cash;
        return {
          status: 201,
          secret: true,
          body: { id: tenderId, state: 'verified', change, cash, rounding, due: step.due, gifts: step.gifts },
          write: [
            ...step.before,
            drawer.guard,
            insert('tenders', { ...row, ...done, amount: step.amount, rounding, method: 'cash', cash_given: body.given, change_given: change, drawer_id: drawer.id }),
            ...posting('cash', step.amount, rounding),
            ...step.after,
          ],
          events: step.events,
          audit: { ...audit, detail: { ...audit.detail, amount: step.amount, rounding } },
        };
      }
      if (body.method === 'credit') {
        const tries = body.code ? await throttle(ctx, 'gift-code', actor.userId, 20, 900) : null;
        const account = await ctx.db.one<{ id: string; branch_id: string; client_id: string | null }>(
          body.code
            ? sql`SELECT id, branch_id, client_id FROM credit_accounts WHERE code_hash = ${await giftHash(body.code)}`
            : sql`SELECT id, branch_id, client_id FROM credit_accounts WHERE id = ${body.accountId} AND client_id IS NOT NULL AND client_id = ${inv.client_id}`,
        );
        if (!account) throw conflict('credit_unknown');
        if (account.branch_id !== inv.branch_id) throw conflict('credit_other_outlet');
        // A real card is not a guess. Only codes that lead nowhere use up the limit.
        if (tries) await ctx.db.write([tries.forgive]);
        const step = await advance(ctx, inv, body.amount);
        return {
          status: 201,
          secret: true,
          body: { id: tenderId, state: 'verified', change: 0, due: step.due, gifts: step.gifts },
          write: [
            ...step.before,
            // The database refuses an entry that would take the balance below zero.
            insert('credit_entries', { id: newId('cre'), account_id: account.id, amount: -body.amount, source: `tender:${tenderId}`, at: ctx.now }),
            insert('tenders', { ...row, ...done, method: 'credit', credit_account_id: account.id }),
            ...posting('credit'),
            ...step.after,
          ],
          events: step.events,
          audit,
        };
      }
      const due = inv.total - inv.prepaid - (await collected(ctx, inv.id));
      if (inv.state !== 'issued' && inv.state !== 'partially_paid') throw conflict('invalid_transition');
      if (body.amount > due) throw conflict('tender_exceeds_due', { due });
      return {
        status: 201,
        body: { id: tenderId, state: 'pending', change: 0, due, gifts: [] },
        write: [
          guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id}) = ${inv.version}`),
          insert('tenders', { ...row, ...stored(body.method, inv.branch_id), state: 'pending' }),
        ],
        audit,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/tenders/:tenderId/verify',
    tag: 'checkout',
    summary: 'Confirm a payment that was seen in the merchant app, bank account or terminal slip. A picture from the client is never enough',
    access: 'staff',
    params: tenderParams,
    body: () => obj({ reference: reference(), amount: positive(), seenInMerchantRecord: z.literal(true), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'tenders.verify', params.branchId);
      const [inv, t] = await Promise.all([getInvoice(ctx, params.id, params.branchId), getTender(ctx, params.tenderId, params.branchId)]);
      if (t.invoice_id !== inv.id) throw notFound();
      if (inv.version !== body.version) throw conflict('stale_version', { version: inv.version });
      if (t.state !== 'pending') throw conflict('invalid_transition');
      if (inv.void_by) throw conflict('void_requested');
      const channel = t.channel as 'qris' | 'transfer' | 'card';
      const ref = readReference(channel, body.reference);
      const [step, { date }] = await Promise.all([advance(ctx, inv, body.amount), outlet(ctx, params.branchId)]);
      return {
        secret: true,
        body: { id: t.id, state: 'verified', due: step.due, gifts: step.gifts },
        write: [
          ...step.before,
          referenceGuard(t, ref, t.id),
          sql`UPDATE tenders SET state = 'verified', reference = ${ref}, amount = ${body.amount}, verified_by = ${actor.id}, verified_at = ${ctx.now}, version = version + 1 WHERE id = ${t.id}`,
          ...journalWrites(ctx, {
            branchId: inv.branch_id,
            date,
            source: { type: 'tender', id: t.id },
            entries: received(CHANNEL_ACCOUNT[channel], body.amount, ACCOUNT.receivable),
          }),
          ...step.after,
        ],
        events: step.events,
        audit: { action: 'tender.verify', target: t.id, branchId: inv.branch_id, detail: { invoiceId: inv.id, amount: body.amount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/tenders/:tenderId/cancel',
    tag: 'checkout',
    summary: 'Stop waiting for a payment that did not arrive',
    access: 'staff',
    params: tenderParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'pos.sell', params.branchId);
      const t = await getTender(ctx, params.tenderId, params.branchId);
      if (t.invoice_id !== params.id) throw notFound();
      return {
        body: { ok: true },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM tenders WHERE id = ${t.id}) = 'pending'`),
          sql`UPDATE tenders SET state = 'failed', version = version + 1 WHERE id = ${t.id}`,
        ],
        audit: { action: 'tender.cancel', target: t.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/tenders/:id/dispute',
    tag: 'checkout',
    summary: 'Mark a verified payment as disputed, or close the dispute when the salon keeps the money',
    access: 'staff',
    params: itemParams,
    body: () => obj({ open: z.boolean(), note: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'refunds.approve', params.branchId);
      const t = await getTender(ctx, params.id, params.branchId);
      if (t.state !== (body.open ? 'verified' : 'disputed') || t.method === 'cash' || t.method === 'credit') throw conflict('invalid_transition');
      // Only the part of a deposit that is still held changes. An applied part belongs to its invoice.
      const free = t.visit_id && t.purpose === 'deposit' ? await freeDeposit(ctx, t.id, t.amount) : 0;
      const events: Statement[] =
        t.visit_id && t.purpose === 'deposit' && free > 0
          ? depositEvents(ctx, t.visit_id, [body.open ? { tenderId: t.id, kind: 'disputed', amount: free } : { tenderId: null, kind: 'verified', amount: free }])
          : [];
      return {
        body: { state: body.open ? 'disputed' : 'verified' },
        write: [
          guard('stale_version', sql`(SELECT version FROM tenders WHERE id = ${t.id}) = ${t.version}`),
          // A refund that waits holds the same money. If it were declined later, nobody would be told that the money is still here.
          ...(t.purpose === 'deposit'
            ? [guard('refund_pending', sql`NOT EXISTS (SELECT 1 FROM refunds WHERE tender_id = ${t.id} AND invoice_id IS NULL AND state = 'pending')`)]
            : []),
          sql`UPDATE tenders SET state = ${body.open ? 'disputed' : 'verified'}, note = ${body.note}, version = version + 1 WHERE id = ${t.id}`,
          ...events,
        ],
        audit: { action: body.open ? 'tender.dispute' : 'tender.dispute_closed', target: t.id, branchId: params.branchId, detail: { amount: t.amount } },
      };
    },
  });
}

async function freeDeposit(ctx: Ctx, tenderId: string, amount: number): Promise<number> {
  const row = await ctx.db.one<{ used: number }>(sql`SELECT
    (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE tender_id = ${tenderId} AND kind = 'applied') + (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE tender_id = ${tenderId} AND state <> 'failed') AS used`);
  return Math.max(0, amount - (row?.used ?? 0));
}
