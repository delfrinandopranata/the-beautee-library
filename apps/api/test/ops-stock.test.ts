import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { returnWrites, sellWrites } from '../src/modules/operations/stock.ts';
import { ok } from './care-helpers.ts';
import { day, key, member, now, sql, type World, world } from './helpers.ts';

let w: World;
let supplier: string;
let otherStock: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  w = await world();
  supplier = (await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).body.id;
  otherStock = await member('ubud', [{ role: 'stock', branchId: w.other }]);
});

const at = (path: string, branch = w.branch) => `/v1/branches/${branch}/stock/${path}`;
let n = 0;
const product = async (extra: object = {}) => {
  const r = await w.stock.post('/v1/stock/products', {
    sku: `SKU-${++n}`,
    barcode: '',
    name: `Product ${n}`,
    kind: 'backbar',
    baseUnit: 'ml',
    packSize: 1000,
    price: null,
    ...extra,
  });
  expect(r.status).toBe(201);
  return r.body.id as string;
};
const shelf = async (productId: string, branch = w.branch) =>
  (await sql('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_levels WHERE product_id = ? AND branch_id = ?', productId, branch))[0].q as number;
const opening = async (productId: string, lotCode: string, qty: number, expiresOn: string | null = null, cost: number | null = 100_000) => {
  const r = await w.manager.post(at(`products/${productId}/opening`), { lotCode, qty, expiresOn, cost });
  expect(r.status).toBe(201);
  return r.body.lotId as string;
};
const ordered = async (productId: string, qty: number, cost: number) => {
  const id = (await w.stock.post(at('orders'), { supplierId: supplier, lines: [{ productId, qty, cost }] })).body.id as string;
  expect((await w.manager.post(at(`orders/${id}/approve`), { version: 1 })).status).toBe(200);
  return id;
};
const context = (): Ctx => ({
  env,
  db: new Db(env.DB),
  actor: { kind: 'system', id: 'system', csrf: '' },
  requestId: 'test',
  locale: 'en',
  now: now(),
  ip: '',
  req: new Request('https://salon.test'),
  setHeader: () => {},
  defer: () => {},
});
const refusal = async (p: Promise<unknown>) =>
  p.then(
    () => 'accepted',
    (e: any) => e.code ?? e.message,
  );

describe('what the stock is worth', () => {
  const value = async (who = w.stock, branch = w.branch) => who.get(at('value', branch));
  it('adds up lots at their purchase price, and says what expires, stands still or has no price', async () => {
    const before = ok(await value()).total;
    const [fresh, still, soon] = [await product({ packSize: 1 }), await product({ packSize: 1 }), await product({ packSize: 1 })];
    // 500 ml at 100 per ml and 200 ml without a purchase price.
    const lot = await opening(fresh, 'V1', 500, null, 50_000);
    await opening(fresh, 'V2', 200, null, null);
    const move = 'INSERT INTO stock_moves (id, branch_id, product_id, lot_id, qty, kind, source, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    await sql("INSERT INTO lots (id, product_id, code, cost_per_1000) VALUES ('lot-still', ?, 'V3', 70000)", still);
    await sql(move, 'mv-still', w.branch, still, 'lot-still', 100, 'receive', 'test:still', 'system', now() - 91 * 86_400);
    await opening(soon, 'V4', 10, day(20), 900);
    await opening(soon, 'V5', 30, day(200), 600);
    await sql(move, 'mv-value', w.branch, fresh, lot, -100, 'consume', 'test:value', 'system', now());
    const usedAt = now();

    const d = ok(await value());
    const of = (id: string) => d.products.find((p: any) => p.id === id);
    expect(of(fresh)).toMatchObject({ qty: 600, value: 40_000, missing: 200, expiring: 0, idle: false });
    expect(Math.abs(of(fresh).usedAt - usedAt)).toBeLessThan(5);
    expect(of(still)).toMatchObject({ value: 7_000, usedAt: null, idle: true });
    expect(of(soon)).toMatchObject({ value: 1_500, expiring: 900, expiringQty: 10, idle: false });
    expect(d.total).toEqual({ value: before.value + 48_500, expiring: before.expiring + 900, idle: before.idle + 7_000, missing: before.missing + 1 });
  });

  it('is shown only to whoever manages the stock of that outlet', async () => {
    expect((await value(w.desk)).status).toBe(403);
    expect((await value(w.stock, w.other)).status).toBe(403);
    expect(ok(await value(otherStock, w.other)).products.every((p: any) => p.qty > 0)).toBe(true);
  });
});

describe('prices of many products', () => {
  it('change together, or not at all when one of them changed meanwhile', async () => {
    const a = await product({ kind: 'retail', baseUnit: 'pc', packSize: 1, price: 50_000 });
    const b = await product({ kind: 'retail', baseUnit: 'pc', packSize: 1, price: 80_000 });
    const inside = await product();
    const move = (products: object[], who = w.stock) => who.post('/v1/stock/products/prices', { products });
    const prices = async () => (await sql('SELECT price, version FROM products WHERE id IN (?, ?) ORDER BY price', a, b)).map((p) => [p.price, p.version]);
    expect((await move([{ id: a, version: 1, price: 55_000 }], w.desk)).status).toBe(403);
    expect(
      (
        await move([
          { id: a, version: 1, price: 55_000 },
          { id: b, version: 1, price: 88_000 },
        ])
      ).body,
    ).toEqual({ changed: 2 });
    expect(await prices()).toEqual([
      [55_000, 2],
      [88_000, 2],
    ]);
    expect(
      (
        await move([
          { id: a, version: 2, price: 60_000 },
          { id: b, version: 1, price: 90_000 },
        ])
      ).body.code,
    ).toBe('stale_version');
    expect(
      (
        await move([
          { id: a, version: 2, price: 60_000 },
          { id: inside, version: 1, price: 90_000 },
        ])
      ).body.code,
    ).toBe('stale_version');
    expect(
      (
        await move([
          { id: a, version: 2, price: 60_000 },
          { id: a, version: 2, price: 70_000 },
        ])
      ).status,
    ).toBe(422);
    expect((await move([{ id: a, version: 2, price: 0 }])).status).toBe(422);
    expect(await prices()).toEqual([
      [55_000, 2],
      [88_000, 2],
    ]);
    expect(await sql("SELECT target FROM audit WHERE action = 'product.reprice' ORDER BY id")).toEqual([{ target: a }, { target: b }]);
  });

  it('can start on a later day: the till keeps the old price until then, and takes the new one by itself', async () => {
    const a = await product({ kind: 'retail', baseUnit: 'pc', packSize: 1, price: 50_000 });
    const starts = now() + 3 * 86_400;
    const plan = (version: number, price: number, startsAt: number | null = starts, who = w.stock) =>
      who.post('/v1/stock/products/prices', { products: [{ id: a, version, price }], startsAt });
    const seen = async () => {
      const p = ok(await w.stock.get(at(`products/${a}`))).product;
      const listed = ok(await w.stock.get(at('products'))).products.find((x: any) => x.id === a);
      const sold = ok(await w.desk.get(`/v1/branches/${w.branch}/till/items`)).products.find((x: any) => x.id === a);
      expect([listed.price, listed.nextPrice, listed.nextPriceAt]).toEqual([p.price, p.nextPrice, p.nextPriceAt]);
      expect(sold.price).toBe(p.price);
      return [p.price, p.nextPrice, p.version];
    };
    expect((await plan(1, 60_000, starts, w.desk)).status).toBe(403);
    expect((await plan(1, 60_000, now() + 900 * 86_400)).status).toBe(422);
    ok(await plan(1, 60_000));
    expect(await seen()).toEqual([50_000, 60_000, 2]);
    // One plan at a time, also for a change that starts now.
    expect((await plan(2, 70_000)).body.code).toBe('changes_waiting');
    expect((await plan(2, 70_000, null)).body.code).toBe('changes_waiting');
    // Changing something else keeps the plan.
    const body = { sku: `SKU-${n}`, barcode: '', name: 'Renamed', kind: 'retail', baseUnit: 'pc', packSize: 1, price: 50_000, lotTracked: true };
    ok(await w.stock.put(`/v1/stock/products/${a}`, { product: body, status: 'active', version: 2 }));
    expect(await seen()).toEqual([50_000, 60_000, 3]);
    const cancel = (version: number, who = w.stock) => who.post(`/v1/stock/products/${a}/planned-price/cancel`, { version });
    expect((await cancel(3, w.desk)).status).toBe(403);
    expect((await cancel(2)).body.code).toBe('stale_version');
    ok(await cancel(3));
    expect(await seen()).toEqual([50_000, null, 4]);
    expect((await cancel(4)).body.code).toBe('stale_version');
    // The day comes: every screen and a new sale use the new price, and it cannot be cancelled any more.
    ok(await plan(4, 65_000));
    await sql('UPDATE products SET next_price_at = ? WHERE id = ?', now() - 60, a);
    expect(await seen()).toEqual([65_000, null, 5]);
    expect((await cancel(5)).body.code).toBe('stale_version');
    const sales = `/v1/branches/${w.branch}/sales`;
    const { id } = ok(await w.desk.post(sales, { visitId: null }));
    const line = { key: 'p1', kind: 'product', refId: a, qty: 2, amount: null, staff: [] };
    const cart = { version: 1, clientId: null, lines: [line], splits: {}, discounts: [], promo: null, tips: [] };
    expect(ok(await w.desk.put(`${sales}/${id}/cart`, cart)).totals.total).toBe(130_000);
    // The next plan starts from the price that counts now, not from the one before it.
    ok(await plan(5, 80_000));
    expect(await seen()).toEqual([65_000, 80_000, 6]);
    // A product that is no longer sold has no planned price.
    ok(await w.stock.put(`/v1/stock/products/${a}`, { product: { ...body, kind: 'supply', price: null }, status: 'active', version: 6 }));
    expect(await sql('SELECT price, next_price, next_price_at FROM products WHERE id = ?', a)).toEqual([{ price: null, next_price: null, next_price_at: null }]);
  });
});

describe('products', () => {
  it('finds barcodes, refuses doubles and fixes the unit once stock exists', async () => {
    const id = await product({ barcode: '899100200' });
    expect((await w.stock.post('/v1/stock/products', { sku: 'X-9', barcode: '899100200', name: 'Copy', kind: 'supply', baseUnit: 'pc', packSize: 1, price: null })).body.code).toBe(
      'barcode_taken',
    );
    expect((await w.stock.post('/v1/stock/products', { sku: 'X-9', barcode: '', name: 'No price', kind: 'retail', baseUnit: 'pc', packSize: 1, price: null })).status).toBe(422);
    await opening(id, 'A', 10);
    const p = { sku: `SKU-${n}`, barcode: '899100200', name: 'Renamed', kind: 'backbar', baseUnit: 'g', packSize: 1000, price: null };
    expect((await w.stock.put(`/v1/stock/products/${id}`, { product: p, status: 'active', version: 1 })).body.code).toBe('product_in_use');
    expect((await w.stock.put(`/v1/stock/products/${id}`, { product: { ...p, baseUnit: 'ml' }, status: 'active', version: 1 })).status).toBe(200);
    expect((await w.stock.put(`/v1/stock/products/${id}`, { product: { ...p, baseUnit: 'ml' }, status: 'active', version: 1 })).body.code).toBe('stale_version');
  });
  it('lets the desk look but not change, and hides cost from it', async () => {
    const id = await product();
    await opening(id, 'A', 500);
    const seen = await w.desk.get(at(`products/${id}`));
    expect(seen.body.lots[0]).toMatchObject({ qty: 500, costPer1000: null });
    expect(seen.body.moves[0].cost).toBeNull();
    expect((await w.desk.post(at(`lots/${seen.body.lots[0].id}/remove`), { kind: 'waste', qty: 1, reason: 'x' })).status).toBe(403);
    expect((await w.finance.get(at('products'))).status).toBe(403);
    expect((await otherStock.get(at('products'))).status).toBe(403);
    expect((await w.stock.post(at(`products/${id}/opening`), { lotCode: 'B', qty: 5 })).status).toBe(403);
  });
  it('shows what runs low and what expires soon', async () => {
    const id = await product();
    await opening(id, 'SOON', 200, day(10));
    await w.stock.put(at(`products/${id}/reorder`), { qty: 250 });
    const list = (await w.stock.get(at('products'))).body;
    expect(list.products.find((p: any) => p.id === id)).toMatchObject({ usable: 200, low: true, nextExpiry: day(10) });
    expect(list.attention.some((l: any) => l.productId === id && l.code === 'SOON')).toBe(true);
  });
});

describe('purchases and receiving', () => {
  it('records half an order once when the same delivery note arrives twice, then the rest', async () => {
    const id = await product();
    const order = await ordered(id, 2000, 400_000);
    const half = { reference: 'SJ-001', version: 2, lines: [{ productId: id, qty: 1000, cost: 200_000, lotCode: 'L1', expiresOn: day(300) }] };
    const k = key();
    const first = await w.stock.post(at(`orders/${order}/receive`), half, k);
    expect([first.status, first.body.state]).toEqual([201, 'partial']);
    expect((await w.stock.post(at(`orders/${order}/receive`), half, k)).body).toEqual(first.body);
    expect((await w.stock.post(at(`orders/${order}/receive`), { ...half, version: 3 })).body.code).toBe('receipt_exists');
    expect(await shelf(id)).toBe(1000);
    const over = { reference: 'SJ-002', version: 3, lines: [{ productId: id, qty: 1001, cost: 200_000, lotCode: 'L2' }] };
    expect((await w.stock.post(at(`orders/${order}/receive`), over)).body.code).toBe('over_receipt');
    const rest = await w.stock.post(at(`orders/${order}/receive`), { ...over, lines: [{ productId: id, qty: 1000, cost: 300_000, lotCode: 'L2' }] });
    expect(rest.body.state).toBe('received');
    const o = (await w.stock.get(at(`orders/${order}`))).body;
    expect(o.lines[0]).toMatchObject({ received: 2000, due: 0 });
    expect(o.receipts.map((r: any) => r.total)).toEqual([200_000, 300_000]);
  });
  it('shows what open orders still have to bring, until it arrives or the order is cancelled', async () => {
    const id = await product();
    const due = async (branch = w.branch) => {
      const list = (await w.owner.get(at('products', branch))).body.products.find((p: any) => p.id === id).ordered;
      expect((await w.owner.get(at(`products/${id}`, branch))).body.product.ordered).toBe(list);
      return list;
    };
    expect(await due()).toBe(0);
    const draft = (await w.stock.post(at('orders'), { supplierId: supplier, lines: [{ productId: id, qty: 500, cost: 50_000 }] })).body.id;
    expect(await due()).toBe(500);
    const order = await ordered(id, 2000, 400_000);
    expect(await due()).toBe(2500);
    const got = (reference: string, version: number, qty: number) =>
      w.stock.post(at(`orders/${order}/receive`), { reference, version, lines: [{ productId: id, qty, cost: 1000, lotCode: 'L' }] });
    expect((await got('SJ-1', 2, 700)).status).toBe(201);
    expect(await due()).toBe(1800);
    expect((await got('SJ-2', 3, 1300)).body.state).toBe('received');
    expect(await due()).toBe(500);
    expect((await w.stock.post(at(`orders/${draft}/finish`), { version: 1, reason: 'Salah' })).status).toBe(200);
    expect(await due()).toBe(0);
    expect(await due(w.other)).toBe(0);
  });
  it('two people receiving at once cannot exceed the order', async () => {
    const id = await product();
    const order = await ordered(id, 1000, 100_000);
    const go = (reference: string) =>
      w.stock.post(at(`orders/${order}/receive`), { reference, version: 2, lines: [{ productId: id, qty: 700, cost: 70_000, lotCode: reference }] });
    const r = await Promise.all([go('A'), go('B')]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await shelf(id)).toBe(700);
  });
  it('needs approval by someone else and refuses unapproved deliveries', async () => {
    const id = await product();
    const draft = (await w.manager.post(at('orders'), { supplierId: supplier, lines: [{ productId: id, qty: 10, cost: 10 }] })).body.id;
    expect((await w.stock.post(at(`orders/${draft}/receive`), { reference: 'Z', version: 1, lines: [{ productId: id, qty: 10, cost: 10, lotCode: 'Z' }] })).body.code).toBe(
      'order_not_approved',
    );
    expect((await w.manager.post(at(`orders/${draft}/approve`), { version: 1 })).body.code).toBe('needs_other_person');
    expect((await w.stock.post(at(`orders/${draft}/approve`), { version: 1 })).status).toBe(403);
    expect((await w.owner.post(at(`orders/${draft}/approve`), { version: 1 })).status).toBe(200);
    expect((await otherStock.get(at(`orders/${draft}`, w.other))).status).toBe(404);
  });
  it('notes once when an order went to its supplier, and starts the next one from the last', async () => {
    const id = await product();
    const draft = (await w.stock.post(at('orders'), { supplierId: supplier, lines: [{ productId: id, qty: 3, cost: 90_000 }] })).body.id;
    expect((await w.stock.post(at(`orders/${draft}/sent`))).body.code).toBe('order_not_approved');
    const last = async () => (await w.stock.get(at('last-orders'))).body.last.find((l: any) => l.productId === id);
    // What nobody approved is no example for the next order.
    expect(await last()).toBeUndefined();
    const first = await ordered(id, 10, 200_000);
    await sql('UPDATE purchase_orders SET created_at = created_at - 100 WHERE id = ?', first);
    const second = await ordered(id, 12, 260_000);
    expect(await last()).toMatchObject({ qty: 12, cost: 260_000, supplierId: supplier });
    const seen = async () => (await w.stock.get(at(`orders/${second}`))).body.sentAt;
    expect(await seen()).toBeNull();
    expect((await w.desk.post(at(`orders/${second}/sent`))).status).toBe(403);
    expect((await otherStock.post(at(`orders/${second}/sent`, w.other))).status).toBe(404);
    expect((await w.stock.post(at(`orders/${second}/sent`))).status).toBe(200);
    const when = await seen();
    expect(when).toBeGreaterThan(0);
    await sql('UPDATE purchase_orders SET sent_at = sent_at - 50 WHERE id = ?', second);
    expect((await w.manager.post(at(`orders/${second}/sent`))).status).toBe(200);
    expect(await seen()).toBe(when - 50);
    expect((await w.stock.get(at('orders'))).body.orders.find((o: any) => o.id === second).sentAt).toBe(when - 50);
    expect((await w.desk.get(at('last-orders'))).status).toBe(403);
  });
  it('averages the cost of a lot that is topped up without touching earlier movements', async () => {
    const id = await product();
    const order = await ordered(id, 2000, 300_000);
    const line = (cost: number) => [{ productId: id, qty: 1000, cost, lotCode: 'SAME' }];
    await w.stock.post(at(`orders/${order}/receive`), { reference: '1', version: 2, lines: line(100_000) });
    await w.stock.post(at(`orders/${order}/receive`), { reference: '2', version: 3, lines: line(200_000) });
    const d = (await w.stock.get(at(`products/${id}`))).body;
    expect(d.lots[0]).toMatchObject({ qty: 2000, costPer1000: 150_000 });
    expect(d.moves.map((m: any) => m.cost)).toEqual([200_000, 100_000]);
  });
});

describe('transfers and counts', () => {
  it('keeps goods in transit off both shelves and adds up when some are missing', async () => {
    const id = await product();
    const lot = await opening(id, 'T', 1000);
    const t = (await w.stock.post(at('transfers'), { toBranchId: w.other, lines: [{ lotId: lot, qty: 400 }] })).body.id;
    expect([await shelf(id), await shelf(id, w.other)]).toEqual([600, 0]);
    expect((await otherStock.get(at('products', w.other))).body.products.find((p: any) => p.id === id)).toMatchObject({ usable: 0, arriving: 400 });
    // The sender cannot confirm the arrival.
    expect((await w.stock.post(at(`transfers/${t}/receive`), { lines: [{ lotId: lot, received: 400 }] })).status).toBe(404);
    const receive = (received: number, reason = '') => otherStock.post(at(`transfers/${t}/receive`, w.other), { reason, lines: [{ lotId: lot, received }] });
    expect((await receive(401)).body.code).toBe('more_than_sent');
    expect((await receive(390)).body.code).toBe('reason_required');
    expect((await receive(390, 'One tube leaked')).status).toBe(200);
    expect((await receive(390, 'again')).body.code).toBe('transfer_received');
    expect([await shelf(id), await shelf(id, w.other)]).toEqual([600, 390]);
    const sums = await sql('SELECT kind, SUM(qty) AS q FROM stock_moves WHERE source = ? GROUP BY kind ORDER BY kind', `transfer:${t}`);
    expect(sums).toEqual([
      { kind: 'transfer_in', q: 400 },
      { kind: 'transfer_out', q: -400 },
      { kind: 'waste', q: -10 },
    ]);
  });
  it('shows the sender what the other outlet runs low on, as far as this one can spare it', async () => {
    const [low, plenty, needed, none] = [await product(), await product(), await product(), await product()];
    await opening(low, 'W1', 1000);
    await opening(plenty, 'W2', 1000);
    await opening(needed, 'W3', 1000);
    const watch = (who: typeof w.stock, id: string, qty: number, branch = w.branch) => who.put(at(`products/${id}/reorder`, branch), { qty });
    for (const id of [low, needed, none]) ok(await watch(otherStock, id, 500, w.other));
    // This outlet needs all of it itself.
    ok(await watch(w.stock, needed, 1000));
    const wanted = async () => {
      const mine = [low, plenty, needed, none];
      return ok(await w.stock.get(at(`transfers/wanted?to=${w.other}`))).products.filter((p: any) => mine.includes(p.id));
    };
    expect(await wanted()).toMatchObject([{ id: low, there: 0, reorderAt: 500 }]);
    expect((await otherStock.get(at(`transfers/wanted?to=${w.other}`))).status).toBe(403);
    expect((await w.stock.get(at(`transfers/wanted?to=${w.branch}`))).body.code).toBe('same_outlet');
    // What is on its way there is no longer wanted.
    const [lot] = await sql('SELECT id FROM lots WHERE product_id = ?', low);
    ok(await w.stock.post(at('transfers'), { toBranchId: w.other, lines: [{ lotId: lot.id, qty: 600 }] }));
    expect(await wanted()).toEqual([]);
  });
  it('tells the other outlet what is coming, and lets the sender take it back until it arrives', async () => {
    const id = await product();
    const lot = await opening(id, 'BACK', 1000);
    const news = async (who: typeof w.stock, kind: string) => (await who.get('/v1/me/notices?limit=50')).body.items.filter((x: any) => x.kind === kind);
    const before = (await news(otherStock, 'transfer_coming')).length;
    const send = async () => (await w.stock.post(at('transfers'), { toBranchId: w.other, lines: [{ lotId: lot, qty: 400 }] })).body.id as string;
    const books = async (t: string) => (await sql("SELECT COUNT(*) AS n FROM journals WHERE source_id = ? AND source_type IN ('transfer_in','transfer_out')", t))[0].n;
    const first = await send();
    expect(await news(otherStock, 'transfer_coming')).toHaveLength(before + 1);
    expect((await news(otherStock, 'transfer_coming'))[0]).toMatchObject({ unread: true, branchId: w.other });
    // Only the outlet that sent it, and only someone who keeps its stock.
    expect((await otherStock.post(at(`transfers/${first}/take-back`, w.other))).status).toBe(404);
    expect((await w.desk.post(at(`transfers/${first}/take-back`))).status).toBe(403);
    expect((await w.stock.post(at(`transfers/${first}/take-back`))).status).toBe(200);
    expect([await shelf(id), await shelf(id, w.other)]).toEqual([1000, 0]);
    expect(await books(first)).toBe(2);
    expect((await news(otherStock, 'transfer_coming'))[0].unread).toBe(false);
    expect((await w.stock.post(at(`transfers/${first}/take-back`))).body.code).toBe('transfer_returned');
    const arrive = (t: string, received: number) => otherStock.post(at(`transfers/${t}/receive`, w.other), { reason: 'Box was open', lines: [{ lotId: lot, received }] });
    expect((await arrive(first, 400)).body.code).toBe('transfer_returned');
    expect((await w.stock.get(at('transfers'))).body.transfers.find((x: any) => x.id === first)).toMatchObject({ state: 'received', returned: true });
    const second = await send();
    expect((await arrive(second, 300)).status).toBe(200);
    expect((await w.stock.post(at(`transfers/${second}/take-back`))).body.code).toBe('transfer_received');
    expect([await shelf(id), await shelf(id, w.other)]).toEqual([600, 300]);
    // A reason without a note before it starts on the first line.
    expect((await sql('SELECT note FROM transfers WHERE id = ?', second))[0].note).toBe('Box was open');
    expect((await news(w.stock, 'transfer_short'))[0]).toMatchObject({ branchId: w.branch });
  });
  it('a recalled lot is excluded from sale, use and transfer everywhere', async () => {
    const id = await product({ kind: 'retail', price: 50_000, baseUnit: 'pc', packSize: 1 });
    const lot = await opening(id, 'BAD', 5);
    expect((await w.stock.post(at(`lots/${lot}/state`), { state: 'recalled', note: 'Supplier notice' })).status).toBe(200);
    expect((await w.stock.post(at(`lots/${lot}/state`), { state: 'ok', note: 'x' })).status).toBe(403);
    expect((await w.stock.post(at(`lots/${lot}/state`), { state: 'quarantine', note: 'x' })).status).toBe(409);
    expect((await w.stock.get(at('products'))).body.products.find((p: any) => p.id === id)).toMatchObject({ usable: 0, held: 5 });
    expect(await refusal(sellWrites(context(), w.branch, [{ productId: id, quantity: 1 }], { kind: 'invoice', id: 'recall' }))).toBe('stock_insufficient');
    expect((await w.stock.post(at('transfers'), { toBranchId: w.other, lines: [{ lotId: lot, qty: 1 }] })).body.code).toBe('lot_unavailable');
    // Even a write prepared before the recall is refused by the database.
    await expect(
      sql("INSERT INTO stock_moves (id, branch_id, product_id, lot_id, qty, kind, source, actor) VALUES ('m1', ?, ?, ?, -1, 'consume', 'x', 'x')", w.branch, id, lot),
    ).rejects.toThrow(/lot_unavailable/);
  });
  it('counts blind and lets only another person approve the difference', async () => {
    const id = await product();
    const lot = await opening(id, 'C', 100);
    const sheet = (await w.stock.get(at('count-sheet'))).body.lots.find((l: any) => l.lotId === lot);
    expect(sheet).toBeTruthy();
    expect(Object.keys(sheet)).not.toContain('qty');
    const c = (await w.manager.post(at('counts'), { lines: [{ lotId: lot, counted: 90 }], reason: 'Monthly' })).body;
    expect(c.differences).toBe(1);
    // Ten more leave the shelf after the count and must stay counted.
    await w.stock.post(at(`lots/${lot}/remove`), { kind: 'waste', qty: 10, reason: 'Spilled' });
    expect((await w.manager.post(at(`counts/${c.id}/decide`), { approve: true, reason: 'ok' })).body.code).toBe('needs_other_person');
    expect(await shelf(id)).toBe(90);
    expect((await w.owner.post(at(`counts/${c.id}/decide`), { approve: true, reason: 'ok' })).status).toBe(200);
    expect((await w.owner.post(at(`counts/${c.id}/decide`), { approve: true, reason: 'ok' })).body.code).toBe('already_decided');
    expect((await sql('SELECT reason FROM stock_counts WHERE id = ?', c.id))[0].reason).toBe('Monthly\nok');
    expect(await shelf(id)).toBe(80);
  });
  it('leaves out of the differences what moved between counting a lot and handing in', async () => {
    const id = await product({ barcode: '8991234500017' });
    const lot = await opening(id, 'D', 100);
    const line = (await w.stock.get(at('count-sheet'))).body.lots.find((l: any) => l.lotId === lot);
    expect(line).toMatchObject({ barcode: '8991234500017' });
    // Counted at 100, then ten were spilled, and the count is handed in half an hour later.
    const counted = Math.floor(Date.now() / 1000);
    await w.stock.post(at(`lots/${lot}/remove`), { kind: 'waste', qty: 10, reason: 'Spilled' });
    vi.setSystemTime((counted + 1800) * 1000);
    expect((await w.stock.post(at('counts'), { lines: [{ lotId: lot, counted: 100, at: counted - 1 }] })).body.differences).toBe(0);
    // Counted after the spill, ten too many are missing.
    const c = (await w.stock.post(at('counts'), { lines: [{ lotId: lot, counted: 80, at: counted + 1740 }] })).body;
    expect(c.differences).toBe(1);
    expect((await w.owner.post(at(`counts/${c.id}/decide`), { approve: true, reason: 'ok' })).status).toBe(200);
    expect(await shelf(id)).toBe(80);
    // A correction of the records is no movement on the shelf: 80 were there all along.
    expect((await w.stock.post(at('counts'), { lines: [{ lotId: lot, counted: 80, at: counted + 100 }] })).body.differences).toBe(0);
    // A device whose clock runs ahead counts as now.
    expect((await w.stock.post(at('counts'), { lines: [{ lotId: lot, counted: 80, at: counted + 90_000 }] })).body.differences).toBe(0);
    vi.useRealTimers();
  });
});

describe('selling from checkout', () => {
  const sell = async (ctx: Ctx, productId: string, quantity: number, id: string) =>
    ctx.db.write(await sellWrites(ctx, w.branch, [{ productId, quantity }], { kind: 'invoice', id }));
  it('takes the lot that expires first, skips expired ones and never goes below zero', async () => {
    const id = await product({ kind: 'retail', price: 90_000, packSize: 250 });
    await opening(id, 'LATE', 500, day(200), 120_000);
    await opening(id, 'EARLY', 250, day(20), 50_000);
    await opening(id, 'PAST', 500, day(-3));
    await sell(context(), id, 2, 's1');
    const moves = await sql("SELECT l.code, m.qty, m.cost FROM stock_moves m JOIN lots l ON l.id = m.lot_id WHERE m.source = 'invoice:s1' ORDER BY l.code");
    expect(moves).toEqual([
      { code: 'EARLY', qty: -250, cost: 50_000 },
      { code: 'LATE', qty: -250, cost: 60_000 },
    ]);
    expect(await refusal(sell(context(), id, 2, 's2'))).toBe('stock_insufficient');
    // Two tills reach for the last one: both prepared, one commits.
    const a = context();
    const b = context();
    const [x, y] = [
      await sellWrites(a, w.branch, [{ productId: id, quantity: 1 }], { kind: 'invoice', id: 's3' }),
      await sellWrites(b, w.branch, [{ productId: id, quantity: 1 }], { kind: 'invoice', id: 's4' }),
    ];
    const done = await Promise.allSettled([a.db.write(x), b.db.write(y)]);
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
    expect(await shelf(id)).toBe(500);
  });
  it('refuses products that are not for sale', async () => {
    const id = await product();
    await opening(id, 'A', 1000);
    expect(await refusal(sellWrites(context(), w.branch, [{ productId: id, quantity: 1 }], { kind: 'invoice', id: 'q' }))).toBe('product_not_for_sale');
  });
  it('returns to the original lots and never more than was sold', async () => {
    const id = await product({ kind: 'retail', price: 90_000, baseUnit: 'pc', packSize: 1 });
    await opening(id, 'R1', 1, day(20));
    await opening(id, 'R2', 5, day(90));
    await sell(context(), id, 3, 'r1');
    const back = async (quantity: number, refund: string) => {
      const ctx = context();
      await ctx.db.write(await returnWrites(ctx, w.branch, [{ productId: id, quantity }], { kind: 'refund', id: refund, sale: { kind: 'invoice', id: 'r1' } }));
    };
    await back(2, 'f1');
    expect(await shelf(id)).toBe(5);
    expect(await refusal(back(2, 'f2'))).toBe('return_exceeds_sale');
    const [a, b] = [context(), context()];
    const writes = await Promise.all(
      [a, b].map((c, i) => returnWrites(c, w.branch, [{ productId: id, quantity: 1 }], { kind: 'refund', id: `p${i}`, sale: { kind: 'invoice', id: 'r1' } })),
    );
    const done = await Promise.allSettled([a.db.write(writes[0]!), b.db.write(writes[1]!)]);
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
    expect(await shelf(id)).toBe(6);
  });
});
