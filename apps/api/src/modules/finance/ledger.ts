import type { Ctx } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { insertMany, type Statement, sql } from '../../core/db.ts';

/** Accounts that the app posts to by itself. The full chart is in the `accounts` table. */
export const ACCOUNT = {
  cash: '1000',
  bank: '1010',
  qris: '1100',
  card: '1110',
  inventory: '1200',
  receivable: '1300',
  payable: '2000',
  deposits: '2100',
  packages: '2110',
  credit: '2120',
  membership: '2130',
  tips: '2200',
  commissionDue: '2210',
  tax: '2300',
  unmatched: '2900',
  equity: '3000',
  service: '4000',
  serviceCharge: '4010',
  retail: '4100',
  membershipRevenue: '4200',
  cancellation: '4300',
  goodsSold: '5000',
  commission: '5200',
  fees: '5300',
  cashVariance: '5500',
  cashRounding: '5510',
  goodwill: '5600',
  badDebt: '5700',
} as const;

/** Where each kind of line is earned, or owed until it is used. */
export const REVENUE = { service: ACCOUNT.service, product: ACCOUNT.retail, package: ACCOUNT.packages, membership: ACCOUNT.membership, gift: ACCOUNT.credit } as const;

export type Channel = 'cash' | 'qris' | 'card' | 'transfer' | 'credit';

/** Where money of each channel sits until it is matched with the bank. */
export const CHANNEL_ACCOUNT: Record<Channel, string> = {
  cash: ACCOUNT.cash,
  qris: ACCOUNT.qris,
  card: ACCOUNT.card,
  transfer: ACCOUNT.bank,
  credit: ACCOUNT.credit,
};

export interface Posting {
  branchId: string;
  /** Local date in the outlet's zone. */
  date: string;
  /** One posting exists per source, so a repeated event can never post twice. */
  source: { type: string; id: string };
  memo?: string;
  /** Positive amounts are debits and negative amounts are credits. */
  entries: readonly (readonly [account: string, amount: number])[];
  reverses?: string | null;
}

/**
 * Statements for one balanced journal. Add them to the batch of the transaction they describe.
 * The database refuses unbalanced journals, closed months and later changes.
 */
export function journalWrites(ctx: Ctx, p: Posting): Statement[] {
  const byAccount = new Map<string, number>();
  for (const [account, amount] of p.entries) byAccount.set(account, (byAccount.get(account) ?? 0) + amount);
  const rows = [...byAccount].filter(([, amount]) => amount !== 0);
  if (rows.length === 0) return [];
  if (rows.reduce((a, [, amount]) => a + amount, 0) !== 0) throw new Error('journal_unbalanced');
  const id = newId('jrn');
  return [
    sql`INSERT INTO journals (id, branch_id, date, source_type, source_id, memo, reverses, created_by, created_at)
      VALUES (${id}, ${p.branchId}, ${p.date}, ${p.source.type}, ${p.source.id}, ${p.memo ?? ''}, ${p.reverses ?? null}, ${ctx.actor.id}, ${ctx.now})`,
    ...insertMany(
      'entries',
      ['journal_id', 'seq', 'account', 'debit', 'credit'],
      rows.map(([account, amount], i) => [id, i + 1, account, Math.max(amount, 0), Math.max(-amount, 0)]),
    ),
    sql`UPDATE journals SET posted = 1 WHERE id = ${id}`,
  ];
}

/**
 * Cost of products sold or put back, taken from the stock movements written earlier in the same batch.
 * Lots with an unknown cost are left out and stay visible as unknown in the margin report.
 */
export function goodsCostWrites(ctx: Ctx, branchId: string, date: string, source: string, kind: 'sale' | 'sale_return'): Statement[] {
  const id = newId('jrn');
  const cost = sql`(SELECT COALESCE(SUM(cost), 0) FROM stock_moves WHERE kind = ${kind} AND source = ${source})`;
  const [debit, credit] = kind === 'sale' ? [ACCOUNT.goodsSold, ACCOUNT.inventory] : [ACCOUNT.inventory, ACCOUNT.goodsSold];
  const line = (seq: number, account: string, side: 'debit' | 'credit'): Statement => ({
    sql: `INSERT INTO entries (journal_id, seq, account, ${side}) SELECT ?, ?, ?, ${cost.sql} WHERE EXISTS (SELECT 1 FROM journals WHERE id = ?)`,
    args: [id, seq, account, ...cost.args, id],
  });
  return [
    {
      sql: `INSERT INTO journals (id, branch_id, date, source_type, source_id, created_by, created_at) SELECT ?, ?, ?, 'goods', ?, ?, ? WHERE ${cost.sql} > 0`,
      args: [id, branchId, date, `${kind}:${source}`, ctx.actor.id, ctx.now, ...cost.args],
    },
    line(1, debit, 'debit'),
    line(2, credit, 'credit'),
    sql`UPDATE journals SET posted = 1 WHERE id = ${id}`,
  ];
}

/** Undo one posted journal with an equal and opposite one that points back at it. */
export async function reverseWrites(ctx: Ctx, source: { type: string; id: string }, date: string, memo: string): Promise<Statement[]> {
  const rows = await ctx.db.all<{ id: string; branch_id: string; account: string; debit: number; credit: number }>(sql`
    SELECT j.id, j.branch_id, e.account, e.debit, e.credit FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.source_type = ${source.type} AND j.source_id = ${source.id}`);
  const first = rows[0];
  if (!first) return [];
  return journalWrites(ctx, {
    branchId: first.branch_id,
    date,
    source: { type: 'reversal', id: first.id },
    memo,
    reverses: first.id,
    entries: rows.map((r) => [r.account, r.credit - r.debit] as const),
  });
}
