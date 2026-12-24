import { toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insertMany, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { getBranch } from '../branches.ts';

/** What caused a movement, for example { kind: 'invoice', id }. One cause moves a lot at most once. */
export interface Ref {
  kind: string;
  id: string;
}
export const sourceOf = (ref: Ref) => `${ref.kind}:${ref.id}`;

export interface LotLevel {
  lotId: string;
  productId: string;
  code: string;
  expiresOn: string | null;
  cost: number | null;
  qty: number;
}

/** Amount for a quantity of base units, or null while the lot cost is unknown. */
export const costOf = (qty: number, costPer1000: number | null) => (costPer1000 === null ? null : Math.round((qty * costPer1000) / 1000));

/** Usable lots of some products in one outlet, the one that expires first at the top. */
export async function usableLots(ctx: Ctx, branchId: string, productIds: readonly string[], timeZone?: string): Promise<LotLevel[]> {
  if (productIds.length === 0) return [];
  const today = toLocal(ctx.now, timeZone ?? (await getBranch(ctx, branchId)).time_zone).date;
  return ctx.db.all<LotLevel>(sql`
    SELECT l.id AS lotId, l.product_id AS productId, l.code, l.expires_on AS expiresOn, l.cost_per_1000 AS cost, s.qty
    FROM stock_levels s JOIN lots l ON l.id = s.lot_id
    WHERE s.branch_id = ${branchId} AND s.product_id IN (SELECT value FROM json_each(${JSON.stringify(productIds)}))
      AND s.qty > 0 AND l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= ${today})
    ORDER BY l.expires_on IS NULL, l.expires_on, l.created_at, l.id`);
}

export interface Take {
  lot: LotLevel;
  qty: number;
}

/** Take base units first expiry first out. Quantities are removed from `lots`, so several calls share one shelf. */
export function takeFrom(lots: readonly LotLevel[], productId: string, qty: number): { takes: Take[]; missing: number } {
  const takes: Take[] = [];
  let left = qty;
  for (const lot of lots) {
    if (left === 0) break;
    if (lot.productId !== productId || lot.qty === 0) continue;
    const n = Math.min(left, lot.qty);
    takes.push({ lot, qty: n });
    lot.qty -= n;
    left -= n;
  }
  return { takes, missing: left };
}

export type MoveKind = 'receive' | 'consume' | 'sale' | 'sale_return' | 'waste' | 'count' | 'transfer_out' | 'transfer_in' | 'sample' | 'supplier_return';
export interface Move {
  branchId: string;
  productId: string;
  lotId: string;
  /** Base units. Negative leaves the shelf. */
  qty: number;
  kind: MoveKind;
  source: string;
  cost: number | null;
  reason?: string;
}

/**
 * Journal rows. A trigger keeps the shelf quantity in step and refuses anything below zero, expired, held back or recalled.
 * `today` is the outlet's own date, which decides what has expired. Without it the trigger falls back to the UTC date,
 * which only matters for goods that are used, sold, sampled or sent away.
 */
export function moveWrites(ctx: Ctx, moves: readonly Move[], today: string | null = null): Statement[] {
  return insertMany(
    'stock_moves',
    ['id', 'branch_id', 'product_id', 'lot_id', 'qty', 'kind', 'source', 'cost', 'reason', 'actor', 'at', 'on_date'],
    moves.map((m) => [newId('mov'), m.branchId, m.productId, m.lotId, m.qty, m.kind, m.source, m.cost, m.reason ?? '', ctx.actor.id, ctx.now, today]),
  );
}

interface Line {
  productId: string;
  /** Items handed over, each one whole pack as priced on the shelf. */
  quantity: number;
}

function merge(lines: readonly Line[]): Map<string, number> {
  const wanted = new Map<string, number>();
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw invalid('invalid_value');
    wanted.set(l.productId, (wanted.get(l.productId) ?? 0) + l.quantity);
  }
  return wanted;
}

async function packs(ctx: Ctx, ids: readonly string[]): Promise<Map<string, { size: number; sellable: boolean }>> {
  const rows = await ctx.db.all<{ id: string; pack_size: number; kind: string; status: string }>(
    sql`SELECT id, pack_size, kind, status FROM products WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
  return new Map(rows.map((r) => [r.id, { size: r.pack_size, sellable: r.kind === 'retail' && r.status === 'active' }]));
}

/**
 * Take sold products off the shelf, first expiry first out. Add the result to the batch that issues
 * the sale. `quantity` counts whole packs, exactly like the quantity on an invoice line.
 * Another sale of the same last item makes the whole batch fail with `stock_insufficient`.
 */
export async function sellWrites(ctx: Ctx, branchId: string, lines: readonly Line[], ref: Ref): Promise<(Statement | Guard)[]> {
  const wanted = merge(lines);
  if (wanted.size === 0) return [];
  const ids = [...wanted.keys()];
  const zone = (await getBranch(ctx, branchId)).time_zone;
  const [sizes, lots] = await Promise.all([packs(ctx, ids), usableLots(ctx, branchId, ids, zone)]);
  const moves: Move[] = [];
  for (const [productId, count] of wanted) {
    const pack = sizes.get(productId);
    if (!pack?.sellable) throw invalid('product_not_for_sale', { productId });
    const { takes, missing } = takeFrom(lots, productId, count * pack.size);
    if (missing > 0) throw conflict('stock_insufficient', { productId, available: Math.floor((count * pack.size - missing) / pack.size) });
    for (const t of takes) moves.push({ branchId, productId, lotId: t.lot.lotId, qty: -t.qty, kind: 'sale', source: sourceOf(ref), cost: costOf(t.qty, t.lot.cost) });
  }
  return moveWrites(ctx, moves, toLocal(ctx.now, zone).date);
}

/**
 * Put sold, unopened products back into the lots they came from. Call this only when someone has the
 * item in hand and confirms it can be sold again: products used in a treatment are never returned.
 * Name the original `sale` whenever it is known. Never more comes back than that sale took.
 */
export async function returnWrites(ctx: Ctx, branchId: string, lines: readonly Line[], ref: Ref & { sale?: Ref }): Promise<(Statement | Guard)[]> {
  const wanted = merge(lines);
  if (wanted.size === 0) return [];
  const ids = [...wanted.keys()];
  const sale = ref.sale ? sourceOf(ref.sale) : null;
  const list = JSON.stringify(ids);
  const [sizes, sold] = await Promise.all([
    packs(ctx, ids),
    ctx.db.all<{ source: string; productId: string; lotId: string; qty: number; cost: number | null; back: number }>(sql`
      SELECT m.source, m.product_id AS productId, m.lot_id AS lotId, -m.qty AS qty, m.cost,
        (SELECT COALESCE(SUM(r.qty), 0) FROM stock_moves r WHERE r.origin = m.source AND r.lot_id = m.lot_id AND r.kind = 'sale_return') AS back
      FROM stock_moves m WHERE m.kind = 'sale' AND m.branch_id = ${branchId} AND m.product_id IN (SELECT value FROM json_each(${list}))
        AND (${sale} IS NULL OR m.source = ${sale})
      ORDER BY m.at DESC, m.id LIMIT 200`),
  ]);
  const out: { move: Move; origin: string }[] = [];
  for (const [productId, count] of wanted) {
    const size = sizes.get(productId)?.size;
    if (!size) throw invalid('product_not_for_sale', { productId });
    let left = count * size;
    // One return moves a lot once, so parts of the same lot from older sales are left alone.
    const used = new Set<string>();
    for (const s of sold) {
      const room = s.qty - s.back;
      if (left === 0 || s.productId !== productId || room <= 0 || used.has(s.lotId)) continue;
      const n = Math.min(left, room);
      used.add(s.lotId);
      left -= n;
      out.push({
        origin: s.source,
        move: { branchId, productId, lotId: s.lotId, qty: n, kind: 'sale_return', source: sourceOf(ref), cost: s.cost === null ? null : Math.round((s.cost * n) / s.qty) },
      });
    }
    if (left > 0) throw conflict('return_exceeds_sale', { productId });
  }
  return [
    ...insertMany(
      'stock_moves',
      ['id', 'branch_id', 'product_id', 'lot_id', 'qty', 'kind', 'source', 'origin', 'cost', 'actor', 'at'],
      out.map(({ move: m, origin }) => [newId('mov'), m.branchId, m.productId, m.lotId, m.qty, m.kind, m.source, origin, m.cost, ctx.actor.id, ctx.now]),
    ),
    ...out.map(({ move: m, origin }) =>
      guard(
        'return_exceeds_sale',
        sql`(SELECT COALESCE(SUM(qty), 0) FROM stock_moves WHERE origin = ${origin} AND lot_id = ${m.lotId} AND kind = 'sale_return') <=
          (SELECT -qty FROM stock_moves WHERE kind = 'sale' AND source = ${origin} AND lot_id = ${m.lotId})`,
      ),
    ),
  ];
}
