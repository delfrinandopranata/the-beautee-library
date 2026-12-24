import { toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { notFound } from '../../core/errors.ts';
import { ACCOUNT, journalWrites } from '../finance/ledger.ts';
import type { Move, MoveKind } from './stock.ts';

export const CONSUMED = '5100';
const LOST = '5400';
/** What stands opposite the inventory account for each movement. Sales are posted by checkout. */
const OPPOSITE: Partial<Record<MoveKind, string>> = {
  receive: ACCOUNT.payable,
  supplier_return: ACCOUNT.payable,
  consume: CONSUMED,
  waste: LOST,
  sample: LOST,
  count: LOST,
  // Each outlet keeps its own balanced books, so goods between outlets pass through the owner's account.
  transfer_out: ACCOUNT.equity,
  transfer_in: ACCOUNT.equity,
};

/** The balanced ledger entry for some movements. Unknown costs count as nothing and stay marked as unknown on the movement. */
export async function postMoves(
  ctx: Ctx,
  branchId: string,
  source: { type: string; id: string },
  moves: readonly Move[],
  opposite?: string | ((m: Move) => string | undefined),
): Promise<Statement[]> {
  const entries = moves.flatMap((m): [string, number][] => {
    const other = (typeof opposite === 'function' ? opposite(m) : opposite) ?? OPPOSITE[m.kind];
    const value = Math.sign(m.qty) * (m.cost ?? 0);
    return other && value ? [[ACCOUNT.inventory, value] as [string, number], [other, -value] as [string, number]] : [];
  });
  if (entries.length === 0) return [];
  const b = await ctx.db.one<{ time_zone: string }>(sql`SELECT time_zone FROM branches WHERE id = ${branchId}`);
  if (!b) throw notFound();
  return journalWrites(ctx, { branchId, date: toLocal(ctx.now, b.time_zone).date, source, entries });
}
