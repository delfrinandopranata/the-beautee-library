import { type Discount, type PricedSale, priceSale, type SaleLine, toLocal, weekday } from '@tbl/domain';
import * as z from 'zod';
import type { Ctx } from '../../core/context.ts';
import { json, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { id, lazy, money, obj, required } from '../../core/router.ts';
import { type BranchRow, featureOn } from '../branches.ts';
import { getItems, getVisit, type VisitRow } from '../visits.ts';
import type { Share } from './commission.ts';
import { type FinanceSettings, list } from './common.ts';
import { PACKAGE_BILLED, visitValue } from './prepaid-rules.ts';

const lineKey = lazy(() =>
  z
    .string()
    .min(1)
    .max(80)
    .regex(/^[\w-]+$/),
);
const share = lazy(() => obj({ staffId: id, weight: z.number().int().min(1).max(10_000) }));
const staffList = lazy(() =>
  z
    .array(share())
    .max(8)
    .refine((v) => new Set(v.map((s) => s.staffId)).size === v.length),
);
const tip = lazy(() => obj({ staffId: id, amount: money.min(1) }));

/** What reception may send. Prices are never accepted from the browser, except the value of a gift. */
export const cartInput = lazy(() =>
  obj({
    clientId: id.nullable(),
    lines: z
      .array(
        obj({
          key: lineKey(),
          kind: z.enum(['product', 'package', 'membership', 'gift']),
          refId: id.nullable().default(null),
          qty: z.number().int().min(1).max(99).default(1),
          amount: money.nullable().default(null),
          staff: staffList().default([]),
        }),
      )
      .max(40)
      .refine((v) => new Set(v.map((l) => l.key)).size === v.length),
    /** Who shares the work of a delivered service, by line key. */
    splits: z.record(lineKey(), staffList()).default({}),
    discounts: z
      .array(obj({ id: lineKey(), lineKey: lineKey().nullable(), type: z.enum(['fixed', 'percent']), value: z.number().int().min(1).max(1_000_000_000), reason: required(200) }))
      .max(10)
      .refine((v) => new Set(v.map((d) => d.id)).size === v.length && v.every((d) => d.type === 'fixed' || d.value <= 10_000)),
    promo: z.string().trim().max(40).nullable().default(null),
    tips: z
      .array(tip())
      .max(10)
      .refine((v) => new Set(v.map((t) => t.staffId)).size === v.length)
      .default([]),
  }),
);
export type CartInput = z.output<ReturnType<typeof cartInput>>;

export interface CartDiscount {
  id: string;
  lineKey: string | null;
  type: 'fixed' | 'percent';
  value: number;
  reason: string;
  requestedBy: string;
  approvedBy: string | null;
  /** The approval covers up to this amount. A larger amount needs a new one. */
  approvedAmount: number;
}
export type Cart = Omit<CartInput, 'discounts' | 'clientId'> & { discounts: CartDiscount[] };
export const EMPTY_CART: Cart = { lines: [], splits: {}, discounts: [], promo: null, tips: [] };

export interface CartLine extends SaleLine {
  refId: string;
  visitItemId: string | null;
  title: { id: string; en: string };
  qty: number;
  unitPrice: number;
  staff: Share[];
  packageUseId: string | null;
}

export interface Quoted {
  visit: VisitRow | null;
  lines: CartLine[];
  sale: PricedSale;
  tip: number;
  promo: { id: string; code: string; amount: number; title: { id: string; en: string } } | null;
  membership: { id: string; title: { id: string; en: string }; bps: number; amount: number } | null;
  /** Reasons why this cannot be issued yet, as error codes. */
  blockers: string[];
  pendingDiscounts: string[];
}

/**
 * Lines for the work of a visit at the agreed prices, and nothing else. An extra joins the visit only
 * when the client accepts it, so one that was declined or is still open cannot get here.
 */
async function visitLines(ctx: Ctx, v: VisitRow, splits: Cart['splits']): Promise<{ lines: CartLine[]; blockers: string[] }> {
  const [items, rest] = await Promise.all([
    getItems(ctx, v.id),
    ctx.db.many([
      sql`SELECT 1 FROM visit_changes WHERE visit_id = ${v.id} AND state = 'proposed' LIMIT 1`,
      sql`SELECT item_id, staff_id, SUM(MAX(planned_minutes, 1)) AS minutes FROM visit_stages WHERE visit_id = ${v.id} AND hands_on = 1 AND staff_id IS NOT NULL GROUP BY item_id, staff_id ORDER BY staff_id`,
      {
        sql: `SELECT u.id, u.item_id, u.package_id, p.price, p.visits, ${PACKAGE_BILLED} FROM package_uses u JOIN packages p ON p.id = u.package_id WHERE u.visit_id = ? AND u.state <> 'released' ORDER BY u.created_at, u.id`,
        args: [v.id],
      },
    ]),
  ]);
  const [open, worked, uses] = rest as [
    unknown[],
    { item_id: string; staff_id: string; minutes: number }[],
    { id: string; item_id: string; package_id: string; price: number; visits: number; billed: number; billedValue: number }[],
  ];
  const blockers: string[] = [];
  if (v.state !== 'completed') blockers.push('visit_not_completed');
  if (open.length) blockers.push('change_undecided');
  const staffFor = (i: (typeof items)[number]): Share[] => {
    if (splits[i.id]?.length) return splits[i.id] ?? [];
    const done = worked.filter((w) => w.item_id === i.id).map((w) => ({ staffId: w.staff_id, weight: w.minutes }));
    if (done.length) return done;
    const planned = i.staff_id ?? items[0]?.staff_id;
    return planned ? [{ staffId: planned, weight: 1 }] : [];
  };
  // A starting price is never treated as the final one.
  if (v.price_state !== 'agreed' && items.some((i) => i.price_type !== 'fixed')) blockers.push('price_not_agreed');
  const lines = items.map((i): CartLine => {
    const use = uses.find((u) => u.item_id === i.id);
    const amount = use ? visitValue(use) : i.price;
    // Two services of this visit may use the same package.
    for (const u of use ? uses.filter((x) => x.package_id === use.package_id) : []) {
      u.billed += 1;
      u.billedValue += amount;
    }
    return {
      id: i.id,
      kind: 'service',
      mode: use ? 'prepaid' : 'normal',
      amount,
      refId: i.service_id,
      visitItemId: i.id,
      title: { id: i.title_id, en: i.title_en },
      qty: 1,
      unitPrice: amount,
      staff: staffFor(i),
      packageUseId: use?.id ?? null,
    };
  });
  return { lines, blockers };
}

async function addedLines(ctx: Ctx, b: BranchRow, cart: Cart): Promise<CartLine[]> {
  if (!cart.lines.length) return [];
  const ids = list(cart.lines.flatMap((l) => (l.refId ? [l.refId] : [])));
  const [products, packages, memberships] = (await ctx.db.many([
    sql`SELECT id, name, price FROM products WHERE id IN (SELECT value FROM json_each(${ids})) AND kind = 'retail' AND status = 'active'`,
    sql`SELECT id, name_id, name_en, price, branch_ids FROM package_plans WHERE id IN (SELECT value FROM json_each(${ids})) AND state = 'active'`,
    sql`SELECT id, name_id, name_en, price FROM membership_plans WHERE id IN (SELECT value FROM json_each(${ids})) AND state = 'active'`,
  ])) as [
    { id: string; name: string; price: number }[],
    { id: string; name_id: string; name_en: string; price: number; branch_ids: string }[],
    { id: string; name_id: string; name_en: string; price: number }[],
  ];
  const stored = cart.lines.some((l) => l.kind !== 'product');
  if (stored && !(await featureOn(ctx, b.id, 'stored_value'))) throw conflict('stored_value_off');
  return cart.lines.map((l): CartLine => {
    const base = { id: l.key, visitItemId: null, staff: l.staff, packageUseId: null };
    if (l.kind === 'product') {
      const p = products.find((x) => x.id === l.refId);
      if (!p) throw invalid('product_not_for_sale', { productId: l.refId });
      return { ...base, kind: 'product', mode: 'normal', amount: p.price * l.qty, refId: p.id, title: { id: p.name, en: p.name }, qty: l.qty, unitPrice: p.price };
    }
    if (l.qty !== 1) throw invalid('one_each');
    if (l.kind === 'gift') {
      if (!l.amount) throw invalid('gift_amount_required');
      return { ...base, kind: 'gift', mode: 'exempt', amount: l.amount, refId: 'gift', title: { id: 'Kartu hadiah', en: 'Gift credit' }, qty: 1, unitPrice: l.amount };
    }
    const plan = l.kind === 'package' ? packages.find((x) => x.id === l.refId && json<string[]>(x.branch_ids, []).includes(b.id)) : memberships.find((x) => x.id === l.refId);
    if (!plan) throw invalid('plan_unavailable');
    return { ...base, kind: l.kind, mode: 'exempt', amount: plan.price, refId: plan.id, title: { id: plan.name_id, en: plan.name_en }, qty: 1, unitPrice: plan.price };
  });
}

interface PromoRow {
  id: string;
  code: string;
  name_id: string;
  name_en: string;
  branch_id: string | null;
  type: 'fixed' | 'percent';
  value: number;
  cap: number | null;
  min_spend: number;
  priority: number;
  stackable: number;
  service_ids: string | null;
  weekdays: string | null;
  minute_from: number | null;
  minute_to: number | null;
  starts_at: number;
  ends_at: number;
  per_client: number | null;
  max_uses: number | null;
  used: number;
  mine: number;
}

/** Why a code does not apply, or null when it does. The usage limit is enforced again by the database. */
function promoProblem(ctx: Ctx, b: BranchRow, p: PromoRow | null, when: number, clientId: string | null, eligible: number, manual: boolean): string | null {
  if (!p || (p.branch_id && p.branch_id !== b.id)) return 'promo_unknown';
  if (p.starts_at > ctx.now || p.ends_at <= ctx.now) return 'promo_expired';
  const local = toLocal(when, b.time_zone);
  const days = json<number[] | null>(p.weekdays, null);
  if (days?.length && !days.includes(weekday(local.date))) return 'promo_other_time';
  if ((p.minute_from !== null && local.minute < p.minute_from) || (p.minute_to !== null && local.minute >= p.minute_to)) return 'promo_other_time';
  if (p.per_client && !clientId) return 'client_required';
  if ((p.max_uses && p.used >= p.max_uses) || (p.per_client && p.mine >= p.per_client)) return 'promo_exhausted';
  if (eligible === 0 || eligible < p.min_spend) return 'promo_min_spend';
  if (!p.stackable && manual) return 'promo_not_stackable';
  return null;
}

/** Work out everything about a sale from stored records. The same function serves the preview and the final issue. */
export async function quoteCart(ctx: Ctx, b: BranchRow, s: FinanceSettings, input: { visitId: string | null; clientId: string | null; cart: Cart }): Promise<Quoted> {
  const { cart, clientId } = input;
  const visit = input.visitId ? await getVisit(ctx, input.visitId, b.id) : null;
  const [work, added, extra] = await Promise.all([
    visit ? visitLines(ctx, visit, cart.splits) : { lines: [], blockers: [] },
    addedLines(ctx, b, cart),
    ctx.db.many([
      sql`SELECT p.*, (SELECT COUNT(*) FROM promo_uses u WHERE u.promotion_id = p.id AND u.released_at IS NULL) AS used,
            (SELECT COUNT(*) FROM promo_uses u WHERE u.promotion_id = p.id AND u.client_id = ${clientId} AND u.released_at IS NULL) AS mine
          FROM promotions p WHERE p.code = ${cart.promo} AND p.state = 'active'`,
      sql`SELECT m.id, p.name_id, p.name_en, m.terms FROM memberships m JOIN membership_plans p ON p.id = m.plan_id
          WHERE m.client_id = ${clientId} AND m.state = 'active' AND m.starts_at <= ${ctx.now} AND m.ends_at > ${ctx.now}`,
      sql`SELECT 1 AS frozen FROM memberships WHERE client_id = ${clientId} AND state = 'frozen'`,
    ]),
  ]);
  const lines = [...work.lines, ...added];
  const blockers = [...new Set(work.blockers)];
  if (!lines.length) blockers.push('sale_empty');
  if (!clientId && added.some((l) => l.kind === 'package' || l.kind === 'membership')) blockers.push('client_required');
  const [promos, members, frozen] = extra as [PromoRow[], { id: string; name_id: string; name_en: string; terms: string }[], unknown[]];
  // The new period starts after the current one, whose end is unknown while it is frozen.
  if (frozen.length && added.some((l) => l.kind === 'membership')) blockers.push('membership_frozen');

  const services = lines.filter((l) => l.kind === 'service' && l.mode === 'normal');
  const member = members[0];
  const memberBps = member ? (json<{ serviceDiscountBps?: number }>(member.terms, {}).serviceDiscountBps ?? 0) : 0;
  const discounts: Discount[] = cart.discounts
    .filter((d) => !d.lineKey || lines.some((l) => l.id === d.lineKey))
    .map((d) => ({ id: `manual:${d.id}`, priority: d.lineKey ? 20 : 50, type: d.type, value: d.value, lineIds: d.lineKey ? [d.lineKey] : null }));
  const manual = discounts.length > 0;
  let promo: PromoRow | null = null;
  if (cart.promo) {
    const found = promos[0] ?? null;
    const only = json<string[] | null>(found?.service_ids, null);
    const eligible = lines.filter((l) => l.mode === 'normal' && (!only?.length || (l.kind === 'service' && only.includes(l.refId))));
    const problem = promoProblem(
      ctx,
      b,
      found,
      visit?.starts ?? ctx.now,
      clientId,
      eligible.reduce((a, l) => a + l.amount, 0),
      manual,
    );
    if (problem) blockers.push(problem);
    else if (found) {
      promo = found;
      discounts.push({ id: 'promo', priority: found.priority, type: found.type, value: found.value, cap: found.cap, lineIds: eligible.map((l) => l.id) });
    }
  }
  // A code that cannot be combined replaces the member price.
  const useMember = memberBps > 0 && services.length > 0 && (!promo || promo.stackable === 1);
  if (useMember) discounts.push({ id: 'member', priority: 10, type: 'percent', value: memberBps, lineIds: services.map((l) => l.id) });

  const sale = priceSale(lines, discounts, { rateBps: b.tax_bps, inclusive: b.tax_inclusive === 1, serviceBps: s.serviceBps });
  const amountOf = (key: string) => sale.applied.find((a) => a.id === key)?.amount ?? 0;
  const pendingDiscounts = cart.discounts.filter((d) => amountOf(`manual:${d.id}`) > 0 && (!d.approvedBy || amountOf(`manual:${d.id}`) > d.approvedAmount)).map((d) => d.id);
  if (pendingDiscounts.length) blockers.push('discount_pending');
  return {
    visit,
    lines,
    sale,
    tip: cart.tips.reduce((a, t) => a + t.amount, 0),
    promo: promo && { id: promo.id, code: promo.code, amount: amountOf('promo'), title: { id: promo.name_id, en: promo.name_en } },
    membership: useMember && member ? { id: member.id, title: { id: member.name_id, en: member.name_en }, bps: memberBps, amount: amountOf('member') } : null,
    blockers,
    pendingDiscounts,
  };
}

/** Everyone named in a cart must work in this outlet. */
export async function checkPeople(ctx: Ctx, branchId: string, cart: Pick<CartInput, 'lines' | 'splits' | 'tips'>): Promise<void> {
  const ids = new Set([...cart.lines.flatMap((l) => l.staff), ...Object.values(cart.splits).flat(), ...cart.tips].map((s) => s.staffId));
  if (!ids.size) return;
  const row = await ctx.db.one<{ n: number }>(
    sql`SELECT COUNT(*) AS n FROM assignments WHERE branch_id = ${branchId} AND resource_id IN (SELECT value FROM json_each(${list([...ids])})) AND resource_id IN (SELECT id FROM staff)`,
  );
  if (row?.n !== ids.size) throw invalid('staff_not_here');
}

export async function checkClient(ctx: Ctx, clientId: string): Promise<void> {
  if (!(await ctx.db.one(sql`SELECT 1 FROM clients WHERE id = ${clientId} AND merged_into IS NULL AND anonymized_at IS NULL`))) throw notFound();
}
