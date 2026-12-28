import { dayBounds, depositRequired, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { notFound } from '../../core/errors.ts';
import { type BranchRow, currentPolicy, featureOn, type PolicyRow } from '../branches.ts';
import type { VisitRow } from '../visits.ts';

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

/** Active packages of the client that cover a service in this outlet on the day of the visit, the first to expire on top. */
export function usablePackages(ctx: Ctx, v: Pick<VisitRow, 'client_id' | 'branch_id' | 'starts'>, serviceId: string) {
  return ctx.db.all<{ id: string; nameId: string; nameEn: string; left: number }>({
    sql: `SELECT p.id, l.name_id AS nameId, l.name_en AS nameEn, p.visits - (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state <> 'released') AS left
    FROM packages p JOIN package_plans l ON l.id = p.plan_id WHERE p.client_id = ? AND p.state = 'active' AND p.expires_at > ? AND NOT ${refundWaits('p.invoice_line_id')}
      AND EXISTS (SELECT 1 FROM json_each(p.terms, '$.serviceIds') WHERE value = ?) AND EXISTS (SELECT 1 FROM json_each(p.terms, '$.branchIds') WHERE value = ?)
      AND (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state <> 'released') < p.visits ORDER BY p.expires_at, p.id LIMIT 5`,
    args: [v.client_id, Math.max(v.starts, ctx.now), serviceId, v.branch_id],
  });
}

type Fit = { itemId: string; packageId: string; nameId: string; nameEn: string };
/** Which packages would cover the services of a visit. A package is never counted for more visits than it has left. */
export async function fittingPackages(ctx: Ctx, v: Pick<VisitRow, 'client_id' | 'branch_id' | 'starts'>, items: readonly { id: string; service_id: string }[]): Promise<Fit[]> {
  const taken = new Map<string, number>();
  const found: Fit[] = [];
  const options = await Promise.all(items.map((i) => usablePackages(ctx, v, i.service_id)));
  items.forEach((i, n) => {
    const p = options[n]?.find((x) => x.left > (taken.get(x.id) ?? 0));
    if (!p) return;
    taken.set(p.id, (taken.get(p.id) ?? 0) + 1);
    found.push({ itemId: i.id, packageId: p.id, nameId: p.nameId, nameEn: p.nameEn });
  });
  return found;
}

/**
 * The terms in force and the deposit they ask for. What the client's packages already paid for needs no deposit. Packages are
 * looked at for the whole day, so the answer is the same for a list of times and for the one that is taken.
 */
export async function termsFor(
  ctx: Ctx,
  b: Pick<BranchRow, 'id' | 'time_zone'>,
  want: { clientId: string | null; at: number; items: readonly { id: string; service_id: string; price: number }[] },
): Promise<{ policy: PolicyRow | null; deposit: number; covers: Fit[] }> {
  const [policy, on] = await Promise.all([currentPolicy(ctx, b.id), featureOn(ctx, b.id, 'deposits')]);
  const total = (items: typeof want.items) => items.reduce((sum, i) => sum + i.price, 0);
  const full = on && policy ? depositRequired(policy.rules, total(want.items)) : 0;
  if (!policy || !full || !want.clientId) return { policy, deposit: full, covers: [] };
  const lastMoment = dayBounds(toLocal(want.at, b.time_zone).date, b.time_zone).end - 1;
  const covers = await fittingPackages(ctx, { client_id: want.clientId, branch_id: b.id, starts: lastMoment }, want.items);
  const open = want.items.filter((i) => !covers.some((c) => c.itemId === i.id));
  return { policy, deposit: open.length ? depositRequired(policy.rules, total(open)) : 0, covers };
}

/**
 * The packages that pay for services of a visit, as its client sees it. While a time is held, and right after booking,
 * the visits are not set aside yet, so it shows what is about to be.
 */
export async function visitPackages(ctx: Ctx, v: VisitRow, items: readonly { id: string; service_id: string }[]): Promise<(Omit<Fit, 'packageId'> & { reserved: boolean })[]> {
  if (!v.client_id || ['expired', 'cancelled', 'no_show'].includes(v.state)) return [];
  const planned = async () => (await fittingPackages(ctx, v, items)).map(({ packageId: _, ...f }) => ({ ...f, reserved: false }));
  if (v.state === 'held') return v.hold_expires > ctx.now ? planned() : [];
  const [uses, coming] = (await ctx.db.many([
    sql`SELECT u.item_id AS itemId, u.state, l.name_id AS nameId, l.name_en AS nameEn FROM package_uses u JOIN packages p ON p.id = u.package_id JOIN package_plans l ON l.id = p.plan_id WHERE u.visit_id = ${v.id}`,
    sql`SELECT 1 FROM outbox WHERE dedupe = ${`visit.confirmed:${v.id}:${v.version}`} AND state = 'pending'`,
  ])) as [{ itemId: string; state: string; nameId: string; nameEn: string }[], unknown[]];
  if (v.state === 'confirmed' && !uses.length && coming.length) return planned();
  return uses.filter((u) => u.state !== 'released').map(({ state: _, ...u }) => ({ ...u, reserved: true }));
}
