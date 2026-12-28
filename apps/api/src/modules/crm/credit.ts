import type { Ctx } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { insert, type Statement, sql } from '../../core/db.ts';
import { ACCOUNT, journalWrites } from '../finance/ledger.ts';
import { tellClient } from '../reminders.ts';

/** Tell a client about credit they did not ask for: how much, where it works and until when. */
export const tellCredit = (ctx: Ctx, clientId: string, c: { accountId: string; branchId: string; amount: number; expiresAt: number | null; byHand: boolean }) =>
  tellClient(ctx, clientId, {
    kind: c.expiresAt ? 'credit_given_until' : 'credit_given',
    key: `credit_given:${c.accountId}`,
    branchId: c.branchId,
    params: { accountId: c.accountId, amount: c.amount, ...(c.expiresAt ? { expires: c.expiresAt } : {}) },
    byHand: c.byHand,
  });

/** Rewards are a marketing cost. What is owed to clients sits with gift and store credit. */
const COST = '6300';

/**
 * Give a client credit as a reward. The books show it at once: marketing cost against the credit
 * the salon now owes, so the liability in the ledger always equals the balances clients see.
 */
export function creditWrites(
  ctx: Ctx,
  c: { branchId: string; clientId: string; kind: 'goodwill' | 'referral'; amount: number; source: string; date: string; memo: string; expiresAt: number | null },
): { accountId: string; write: Statement[] } {
  const accountId = newId('crd');
  return {
    accountId,
    write: [
      insert('credit_accounts', {
        id: accountId,
        kind: c.kind,
        client_id: c.clientId,
        branch_id: c.branchId,
        expires_at: c.expiresAt,
        created_by: ctx.actor.id,
        created_at: ctx.now,
      }),
      insert('credit_entries', { id: newId('cre'), account_id: accountId, amount: c.amount, source: c.source, at: ctx.now }),
      ...journalWrites(ctx, {
        branchId: c.branchId,
        date: c.date,
        source: { type: 'reward', id: `${accountId}:give` },
        memo: c.memo,
        entries: [
          [COST, c.amount],
          [ACCOUNT.credit, -c.amount],
        ],
      }),
    ],
  };
}

/** Take back what is left of a reward, never more than the unspent balance. */
export async function takeBack(ctx: Ctx, c: { accountId: string; branchId: string; amount: number; source: string; date: string; memo: string }): Promise<Statement[]> {
  const row = await ctx.db.one<{ left: number }>(sql`SELECT COALESCE(SUM(amount),0) AS left FROM credit_entries WHERE account_id = ${c.accountId}`);
  const amount = Math.min(c.amount, row?.left ?? 0);
  if (amount <= 0) return [];
  return [
    insert('credit_entries', { id: newId('cre'), account_id: c.accountId, amount: -amount, source: c.source, at: ctx.now }),
    ...journalWrites(ctx, {
      branchId: c.branchId,
      date: c.date,
      source: { type: 'reward', id: `${c.accountId}:${c.source}` },
      memo: c.memo,
      entries: [
        [ACCOUNT.credit, amount],
        [COST, -amount],
      ],
    }),
  ];
}
