import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { can, need, needAnywhere } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, instant, lazy, localDate, money, obj, page, read, required, text, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { ACCOUNT } from '../finance/ledger.ts';
import { postMoves } from './posting.ts';
import { costOf, type Move, moveWrites } from './stock.ts';

export const branchParam = lazy(() => z.object({ branchId: id }));
export const oneParam = lazy(() => z.object({ branchId: id, id }));
/** Whole base units: ml, g or pieces. */
export const quantity = lazy(() => z.number().int().min(1).max(10_000_000));
export const EXPIRING_DAYS = 60;

const product = lazy(() =>
  obj({
    sku: required(40),
    barcode: z
      .string()
      .trim()
      .regex(/^[\w-]{0,40}$/),
    name: required(120),
    kind: z.enum(['retail', 'backbar', 'sample', 'supply']),
    baseUnit: z.enum(['ml', 'g', 'pc']),
    packSize: z.number().int().min(1).max(1_000_000),
    price: money.nullable(),
    lotTracked: z.boolean().default(true),
    /** On the website. Left out, it stays as it is. */
    shown: z.boolean().optional(),
  }).refine((p) => p.kind !== 'retail' || p.price !== null, { path: ['price'], message: 'required' }),
);

interface Due {
  productId: string;
  qty: number;
}
/** What open orders of an outlet still have to bring, also while they wait for approval, so that nobody orders it twice. */
export const onOrder = (branchId: string) => sql`
  SELECT productId, SUM(qty) AS qty FROM (
    SELECT json_extract(j.value, '$.productId') AS productId, json_extract(j.value, '$.qty') AS qty
    FROM purchase_orders o, json_each(o.lines) j WHERE o.branch_id = ${branchId} AND o.state IN ('draft','approved','partial')
    UNION ALL
    SELECT json_extract(j.value, '$.productId'), -json_extract(j.value, '$.qty')
    FROM purchase_orders o JOIN receipts r ON r.order_id = o.id, json_each(r.lines) j WHERE o.branch_id = ${branchId} AND o.state = 'partial'
  ) GROUP BY productId HAVING SUM(qty) > 0`;

/*
 * A planned price counts by itself from its first moment on, so every read of a price asks
 * CASE WHEN next_price_at <= now THEN next_price ELSE price END. The next change of the product stores it as its price.
 */
export function productRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/stock/products',
    tag: 'stock',
    summary: 'Products with what this outlet can use, what is held back, and what runs low or expires soon',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.read', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const today = toLocal(ctx.now, b.time_zone).date;
      const [products, soon, transit, due] = (await ctx.db.many([
        sql`SELECT p.id, p.sku, p.barcode, p.name, p.kind, p.base_unit AS baseUnit, p.pack_size AS packSize, CASE WHEN next_price_at <= ${ctx.now} THEN next_price ELSE price END AS price, CASE WHEN next_price_at > ${ctx.now} THEN next_price END AS nextPrice, CASE WHEN next_price_at > ${ctx.now} THEN next_price_at END AS nextPriceAt, p.lot_tracked AS lotTracked, p.status, p.version,
              COALESCE(q.usable, 0) AS usable, COALESCE(q.held, 0) AS held, q.expires AS nextExpiry, r.qty AS reorderAt
            FROM products p
            LEFT JOIN reorder_points r ON r.product_id = p.id AND r.branch_id = ${b.id}
            LEFT JOIN (
              SELECT s.product_id,
                SUM(CASE WHEN l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= ${today}) THEN s.qty ELSE 0 END) AS usable,
                SUM(CASE WHEN l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= ${today}) THEN 0 ELSE s.qty END) AS held,
                MIN(CASE WHEN l.state = 'ok' AND l.expires_on >= ${today} THEN l.expires_on END) AS expires
              FROM stock_levels s JOIN lots l ON l.id = s.lot_id WHERE s.branch_id = ${b.id} AND s.qty > 0 GROUP BY s.product_id
            ) q ON q.product_id = p.id
            ORDER BY p.status, p.name COLLATE NOCASE LIMIT 1000`,
        sql`SELECT l.id, l.code, l.expires_on AS expiresOn, l.state, s.qty, p.id AS productId, p.name, p.base_unit AS baseUnit
            FROM stock_levels s JOIN lots l ON l.id = s.lot_id JOIN products p ON p.id = s.product_id
            WHERE s.branch_id = ${b.id} AND s.qty > 0 AND (l.state <> 'ok' OR l.expires_on <= ${addDays(today, EXPIRING_DAYS)}) ORDER BY l.expires_on LIMIT 100`,
        sql`SELECT json_extract(j.value, '$.productId') AS productId, SUM(json_extract(j.value, '$.sent')) AS qty
            FROM transfers t, json_each(t.lines) j WHERE t.to_branch = ${b.id} AND t.state = 'in_transit' GROUP BY 1`,
        onOrder(b.id),
      ])) as [{ id: string; usable: number; reorderAt: number | null; status: string; lotTracked: number }[], unknown[], Due[], Due[]];
      return {
        today,
        products: products.map((p) => ({
          ...p,
          lotTracked: p.lotTracked === 1,
          arriving: transit.find((t) => t.productId === p.id)?.qty ?? 0,
          ordered: due.find((d) => d.productId === p.id)?.qty ?? 0,
          low: p.status === 'active' && p.reorderAt !== null && p.usable <= p.reorderAt,
        })),
        attention: soon,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/products/:id',
    tag: 'stock',
    summary: 'One product: its lots in this outlet, recent movements and what it cost',
    access: 'staff',
    params: oneParam,
    query: page,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.read', params.branchId);
      const costs = can(ctx, 'stock.manage', params.branchId);
      const before = Number(query.cursor ?? 0) || 9_999_999_999_999;
      const [found, lots, moves, elsewhere, due] = (await ctx.db.many([
        sql`SELECT p.id, p.sku, p.barcode, p.name, p.kind, p.base_unit AS baseUnit, p.pack_size AS packSize, CASE WHEN next_price_at <= ${ctx.now} THEN next_price ELSE price END AS price, CASE WHEN next_price_at > ${ctx.now} THEN next_price END AS nextPrice, CASE WHEN next_price_at > ${ctx.now} THEN next_price_at END AS nextPriceAt, p.lot_tracked AS lotTracked, p.shown, p.status, p.version,
              (SELECT qty FROM reorder_points WHERE product_id = p.id AND branch_id = ${params.branchId}) AS reorderAt,
              EXISTS (SELECT 1 FROM lots WHERE product_id = p.id) AS used
            FROM products p WHERE p.id = ${params.id}`,
        sql`SELECT l.id, l.code, l.expires_on AS expiresOn, l.cost_per_1000 AS costPer1000, l.state, l.note, s.qty FROM stock_levels s JOIN lots l ON l.id = s.lot_id
            WHERE s.branch_id = ${params.branchId} AND s.product_id = ${params.id} ORDER BY s.qty = 0, l.expires_on IS NULL, l.expires_on LIMIT 100`,
        sql`SELECT m.rowid AS cursor, m.id, CASE WHEN m.source LIKE 'opening:%' THEN 'opening' ELSE m.kind END AS kind, m.qty, m.cost, m.reason, m.at, l.code AS lot, u.name AS actor
            FROM stock_moves m JOIN lots l ON l.id = m.lot_id LEFT JOIN users u ON u.id = substr(m.actor, 7) AND m.actor = 'staff:' || u.id
            WHERE m.branch_id = ${params.branchId} AND m.product_id = ${params.id} AND m.rowid < ${before} ORDER BY m.rowid DESC LIMIT ${query.limit + 1}`,
        sql`SELECT b.name, SUM(s.qty) AS qty FROM stock_levels s JOIN lots l ON l.id = s.lot_id JOIN branches b ON b.id = s.branch_id
            WHERE s.product_id = ${params.id} AND s.branch_id <> ${params.branchId} AND l.state = 'ok' AND s.qty > 0 GROUP BY b.id ORDER BY b.name`,
        onOrder(params.branchId),
      ])) as [Record<string, unknown>[], Record<string, unknown>[], { cursor: number; cost: number | null }[], unknown[], Due[]];
      const p = found[0];
      if (!p) throw notFound();
      const more = moves.length > query.limit;
      const shown = moves.slice(0, query.limit);
      return {
        product: { ...p, lotTracked: p.lotTracked === 1, shown: p.shown === 1, used: p.used === 1, ordered: due.find((d) => d.productId === p.id)?.qty ?? 0 },
        lots: lots.map((l) => (costs ? l : { ...l, costPer1000: null })),
        moves: shown.map((m) => (costs ? m : { ...m, cost: null })),
        showsCost: costs,
        elsewhere,
        next: more ? String(shown.at(-1)?.cursor) : null,
      };
    },
  });

  write(app, {
    path: '/v1/stock/products',
    tag: 'stock',
    summary: 'Add a product. Every outlet shares the list and keeps its own quantities',
    access: 'staff',
    body: product,
    handler: async (ctx, { body: b }) => {
      needAnywhere(ctx, 'stock.manage');
      const productId = newId('prd');
      return {
        status: 201,
        body: { id: productId },
        write: [
          guard('sku_taken', sql`NOT EXISTS (SELECT 1 FROM products WHERE sku = ${b.sku})`),
          guard('barcode_taken', sql`NOT EXISTS (SELECT 1 FROM products WHERE barcode = ${b.barcode} AND barcode <> '')`),
          insert('products', {
            id: productId,
            sku: b.sku,
            barcode: b.barcode,
            name: b.name,
            kind: b.kind,
            base_unit: b.baseUnit,
            pack_size: b.packSize,
            price: b.price,
            lot_tracked: b.lotTracked ? 1 : 0,
            shown: b.shown && b.kind === 'retail' ? 1 : 0,
          }),
        ],
        audit: { action: 'product.create', target: productId, detail: { kind: b.kind, price: b.price } },
      };
    },
  });

  write(app, {
    path: '/v1/stock/products/prices',
    tag: 'stock',
    summary: 'Give many products new prices in one step, now or from a later time. All change together or none does',
    access: 'staff',
    body: () =>
      obj({
        products: z
          .array(obj({ id, version, price: money.min(1) }))
          .min(1)
          .max(500),
        startsAt: instant.nullable().default(null),
      }),
    handler: async (ctx, { body }) => {
      needAnywhere(ctx, 'stock.manage');
      if (new Set(body.products.map((p) => p.id)).size !== body.products.length) throw invalid('invalid_input');
      const list = JSON.stringify(body.products);
      const at = body.startsAt !== null && body.startsAt > ctx.now ? body.startsAt : null;
      if (at !== null && at > ctx.now + 731 * 86_400) throw invalid('invalid_input');
      return {
        body: { changed: body.products.length },
        write: [
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM json_each(${list}) j JOIN products p ON p.id = j.value ->> 'id' AND p.version = j.value ->> 'version' AND p.kind = 'retail' AND p.status = 'active') = ${body.products.length}`,
          ),
          // A planned price would replace this one as soon as it starts.
          guard('changes_waiting', sql`NOT EXISTS (SELECT 1 FROM products WHERE next_price_at > ${ctx.now} AND id IN (SELECT value ->> 'id' FROM json_each(${list})))`),
          sql`UPDATE products SET price = CASE WHEN ${at} IS NULL THEN (SELECT j.value ->> 'price' FROM json_each(${list}) j WHERE j.value ->> 'id' = products.id) ELSE CASE WHEN next_price_at <= ${ctx.now} THEN next_price ELSE price END END,
              next_price = CASE WHEN ${at} IS NOT NULL THEN (SELECT j.value ->> 'price' FROM json_each(${list}) j WHERE j.value ->> 'id' = products.id) END, next_price_at = ${at}, version = version + 1
            WHERE id IN (SELECT value ->> 'id' FROM json_each(${list}))`,
        ],
        audit: body.products.map((p) => ({ action: 'product.reprice', target: p.id, detail: at === null ? { price: p.price } : { price: p.price, startsAt: at } })),
      };
    },
  });

  write(app, {
    path: '/v1/stock/products/:id/planned-price/cancel',
    tag: 'stock',
    summary: 'Take back a price that has not started yet',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'stock.manage');
      return {
        body: { version: body.version + 1 },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id})`),
          guard('stale_version', sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id} AND version = ${body.version} AND next_price_at > ${ctx.now})`),
          sql`UPDATE products SET next_price = NULL, next_price_at = NULL, version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'product.reprice_cancel', target: params.id },
      };
    },
  });

  write(app, {
    path: '/v1/stock/products/:id',
    method: 'put',
    tag: 'stock',
    summary: 'Change a product. Unit and pack size are fixed once stock has been received',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ product: product(), status: z.enum(['active', 'retired']), version }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'stock.manage');
      const b = body.product;
      return {
        body: { version: body.version + 1 },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id})`),
          guard('stale_version', sql`(SELECT version FROM products WHERE id = ${params.id}) = ${body.version}`),
          guard('sku_taken', sql`NOT EXISTS (SELECT 1 FROM products WHERE sku = ${b.sku} AND id <> ${params.id})`),
          guard('barcode_taken', sql`NOT EXISTS (SELECT 1 FROM products WHERE barcode = ${b.barcode} AND barcode <> '' AND id <> ${params.id})`),
          guard(
            'product_in_use',
            sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id} AND base_unit = ${b.baseUnit} AND pack_size = ${b.packSize}) OR NOT EXISTS (SELECT 1 FROM lots WHERE product_id = ${params.id})`,
          ),
          // Open orders and recipes hold amounts in the base unit, and an order is placed in packs.
          guard(
            'product_in_use',
            sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id} AND base_unit = ${b.baseUnit} AND pack_size = ${b.packSize})
              OR NOT EXISTS (SELECT 1 FROM purchase_orders o, json_each(o.lines) j WHERE o.state IN ('draft','approved','partial') AND json_extract(j.value, '$.productId') = ${params.id})`,
          ),
          guard(
            'product_in_use',
            sql`(SELECT base_unit FROM products WHERE id = ${params.id}) = ${b.baseUnit} OR NOT EXISTS (SELECT 1 FROM recipes r, json_each(r.lines) j
              WHERE r.number = (SELECT MAX(number) FROM recipes WHERE service_id = r.service_id) AND json_extract(j.value, '$.productId') = ${params.id})`,
          ),
          sql`UPDATE products SET sku = ${b.sku}, barcode = ${b.barcode}, name = ${b.name}, kind = ${b.kind}, base_unit = ${b.baseUnit}, pack_size = ${b.packSize}, price = ${b.price},
            next_price = CASE WHEN ${b.kind} = 'retail' AND next_price_at > ${ctx.now} THEN next_price END, next_price_at = CASE WHEN ${b.kind} = 'retail' AND next_price_at > ${ctx.now} THEN next_price_at END,
            lot_tracked = ${b.lotTracked ? 1 : 0}, shown = CASE WHEN ${b.kind} <> 'retail' THEN 0 ELSE COALESCE(${b.shown === undefined ? null : Number(b.shown)}, shown) END,
            status = ${body.status}, version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'product.update', target: params.id, detail: { price: b.price, status: body.status } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/products/:id/reorder',
    method: 'put',
    tag: 'stock',
    summary: 'Set the quantity at which this outlet should order more, or stop watching it',
    access: 'staff',
    params: oneParam,
    body: () => obj({ qty: z.number().int().min(0).max(10_000_000).nullable() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id})`),
          body.qty === null
            ? sql`DELETE FROM reorder_points WHERE branch_id = ${params.branchId} AND product_id = ${params.id}`
            : sql`INSERT INTO reorder_points (branch_id, product_id, qty) VALUES (${params.branchId}, ${params.id}, ${body.qty}) ON CONFLICT DO UPDATE SET qty = excluded.qty`,
        ],
        audit: { action: 'stock.reorder_point', target: params.id, branchId: params.branchId, detail: body },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/products/:id/opening',
    tag: 'stock',
    summary: 'Enter stock that was already on the shelf before the app was used',
    access: 'staff',
    params: oneParam,
    body: () => obj({ lotCode: text(60).default(''), expiresOn: localDate.nullable().default(null), qty: quantity(), cost: money.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.approve', params.branchId);
      const lotId = newId('lot');
      const per = body.cost === null ? null : Math.round((body.cost * 1000) / body.qty);
      const moves: Move[] = [{ branchId: params.branchId, productId: params.id, lotId, qty: body.qty, kind: 'count', source: `opening:${lotId}`, cost: body.cost }];
      return {
        status: 201,
        body: { lotId },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM products WHERE id = ${params.id})`),
          guard('lot_code_required', sql`${body.lotCode} <> '' OR (SELECT lot_tracked FROM products WHERE id = ${params.id}) = 0`),
          guard('lot_exists', sql`NOT EXISTS (SELECT 1 FROM lots WHERE product_id = ${params.id} AND code = ${body.lotCode})`),
          insert('lots', { id: lotId, product_id: params.id, code: body.lotCode || lotId.slice(-8), expires_on: body.expiresOn, cost_per_1000: per, created_at: ctx.now }),
          ...moveWrites(ctx, moves),
          ...(await postMoves(ctx, params.branchId, { type: 'opening_stock', id: lotId }, moves, ACCOUNT.equity)),
        ],
        audit: { action: 'stock.opening', target: params.id, branchId: params.branchId, detail: { qty: body.qty } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/lots/:id/remove',
    tag: 'stock',
    summary: 'Take stock off the shelf because it broke, expired, was given as a sample or went back to the supplier',
    access: 'staff',
    params: oneParam,
    body: () => obj({ kind: z.enum(['waste', 'sample', 'supplier_return']), qty: quantity(), reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      const lot = await ctx.db.one<{ product_id: string; cost_per_1000: number | null }>(
        sql`SELECT l.product_id, l.cost_per_1000 FROM lots l JOIN stock_levels s ON s.lot_id = l.id AND s.branch_id = ${params.branchId} WHERE l.id = ${params.id}`,
      );
      if (!lot) throw notFound();
      const today = toLocal(ctx.now, (await getBranch(ctx, params.branchId)).time_zone).date;
      const moveId = newId('adj');
      const moves: Move[] = [
        {
          branchId: params.branchId,
          productId: lot.product_id,
          lotId: params.id,
          qty: -body.qty,
          kind: body.kind,
          source: `adjust:${moveId}`,
          cost: costOf(body.qty, lot.cost_per_1000),
          reason: body.reason,
        },
      ];
      return {
        body: { ok: true },
        write: [...moveWrites(ctx, moves, today), ...(await postMoves(ctx, params.branchId, { type: 'stock', id: moveId }, moves))],
        audit: { action: `stock.${body.kind}`, target: params.id, branchId: params.branchId, detail: { qty: body.qty } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/lots/:id/state',
    tag: 'stock',
    summary: 'Hold a lot back or recall it in every outlet at once. Releasing it needs a manager',
    access: 'staff',
    params: oneParam,
    body: () => obj({ state: z.enum(['ok', 'quarantine', 'recalled']), note: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      if (body.state === 'ok' && !can(ctx, 'stock.approve', params.branchId)) throw forbidden();
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM stock_levels WHERE lot_id = ${params.id} AND branch_id = ${params.branchId})`),
          // A stock keeper may tighten a hold but never loosen a recall.
          ...(can(ctx, 'stock.approve', params.branchId) || body.state === 'recalled'
            ? []
            : [guard('forbidden', sql`(SELECT state FROM lots WHERE id = ${params.id}) <> 'recalled'`)]),
          sql`UPDATE lots SET state = ${body.state}, note = ${body.note} WHERE id = ${params.id}`,
        ],
        audit: { action: 'lot.state', target: params.id, branchId: params.branchId, detail: { state: body.state } },
      };
    },
  });
}
