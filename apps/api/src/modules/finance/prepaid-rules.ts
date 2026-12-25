import type { Ctx } from '../../core/context.ts';
import { notFound } from '../../core/errors.ts';

/** Billed visits of a package. A void or open invoice does not count. */
const BILLED =
  "FROM package_uses u JOIN invoice_lines l ON l.package_use_id = u.id JOIN invoices i ON i.id = l.invoice_id AND i.state NOT IN ('draft','void') WHERE u.package_id = p.id";
/** Columns for a query over packages p. */
export const PACKAGE_BILLED = `(SELECT COUNT(*) ${BILLED}) AS billed, (SELECT COALESCE(SUM(l.amount), 0) ${BILLED}) AS billedValue`;

/** Value of the next visit. What is left is shared over the visits left, so the last one takes exactly the rest. */
export const visitValue = (p: { price: number; visits: number; billed: number; billedValue: number }) =>
  Math.ceil(Math.max(0, p.price - p.billedValue) / Math.max(1, p.visits - p.billed));

/** Value of a package that was not used. `waiting` visits are reserved or used but not billed yet. */
export async function packageLeft(ctx: Ctx, packageId: string): Promise<{ value: number; taken: number; waiting: number }> {
  const row = await ctx.db.one<{ price: number; visits: number; taken: number; billed: number; billedValue: number }>({
    sql: `SELECT p.price, p.visits, ${PACKAGE_BILLED}, (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state <> 'released') AS taken FROM packages p WHERE p.id = ?`,
    args: [packageId],
  });
  if (!row) throw notFound();
  const waiting = row.taken - row.billed;
  return { value: Math.max(0, row.price - row.billedValue - waiting * visitValue(row)), taken: row.taken, waiting };
}

/** A refund of this invoice line that nobody finished or declined yet. The argument is a column, never input. */
export const refundWaits = (lineColumn: string) =>
  `EXISTS (SELECT 1 FROM invoice_lines wl JOIN refunds w ON w.invoice_id = wl.invoice_id AND w.state = 'pending', json_each(w.lines) wx WHERE wl.id = ${lineColumn} AND json_extract(wx.value, '$.lineId') = wl.id)`;

/** Revenue of a membership earned by an instant. Frozen time does not count and is added to the end. */
export function membershipEarned(
  m: { price: number; starts_at: number; ends_at: number; frozen_at: number | null; state: string },
  terms: { periodDays?: number; pausedSeconds?: number },
  at: number,
): number {
  if (m.state === 'cancelled' || m.state === 'ended') return m.price;
  const now = Math.min(at, m.frozen_at ?? at);
  const total = Math.max(1, m.ends_at - m.starts_at - (terms.pausedSeconds ?? 0), (terms.periodDays ?? 1) * 86_400);
  const left = Math.max(0, m.ends_at - now);
  return left >= total ? 0 : Number((BigInt(m.price) * BigInt(total - left)) / BigInt(total));
}
