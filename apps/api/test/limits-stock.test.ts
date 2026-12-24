import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { begin, booked, ok, work } from './care-helpers.ts';
import { at, day, pick, sql, type World, world } from './helpers.ts';

/** Five in the morning in Jakarta, when it is still yesterday in UTC. The database clock stays years behind, so only the outlet's date can refuse. */
let w: World;
let supplier: string;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2029-12-20T05:00:00+07:00'));
  w = await world();
  supplier = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).id;
});
afterAll(() => {
  vi.useRealTimers();
});
const u = (path: string) => `/v1/branches/${w.branch}/stock/${path}`;
let n = 0;
const product = async (extra: object = {}) =>
  ok(await w.stock.post('/v1/stock/products', { sku: `L-${++n}`, barcode: '', name: `Produk ${n}`, kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null, ...extra }))
    .id as string;
const lot = async (productId: string, code: string, expiresOn: string | null, qty = 500, cost: number | null = 50_000) =>
  ok(await w.manager.post(u(`products/${productId}/opening`), { lotCode: code, qty, expiresOn, cost })).lotId as string;

describe('expiry follows the date of the outlet', () => {
  it('a lot that expired yesterday cannot be sent, sampled or sold, one that expires today can', async () => {
    const p = await product({ kind: 'retail', price: 40_000 });
    const old = await lot(p, 'OLD', day(-1));
    const send = (lotId: string) => w.stock.post(u('transfers'), { toBranchId: w.other, lines: [{ lotId, qty: 100 }] });
    const give = (lotId: string) => w.stock.post(u(`lots/${lotId}/remove`), { kind: 'sample', qty: 100, reason: 'Coba' });
    const onSale = async () => ok(await w.desk.get(`/v1/branches/${w.branch}/till/items`)).products.find((x: any) => x.id === p).available;
    expect((await send(old)).body.code).toBe('lot_unavailable');
    expect((await give(old)).body.code).toBe('lot_unavailable');
    expect(await onSale()).toBe(0);
    const last = await lot(p, 'TODAY', day(0));
    expect(await onSale()).toBe(5);
    expect((await send(last)).status).toBe(201);
    expect((await give(last)).status).toBe(200);
    // Throwing the old lot away is still possible.
    expect((await w.stock.post(u(`lots/${old}/remove`), { kind: 'waste', qty: 500, reason: 'Kedaluwarsa' })).status).toBe(200);
    expect((await sql("SELECT DISTINCT on_date AS d FROM stock_moves WHERE kind IN ('sample','transfer_out')")).map((r) => r.d)).toEqual([day(0)]);
  });

  it('what a treatment used skips the lot that expired yesterday', async () => {
    const p = await product();
    await lot(p, 'OLD', day(-1));
    const good = await lot(p, 'GOOD', day(0));
    vi.setSystemTime(Date.parse('2029-12-20T09:00:00+07:00'));
    const v = await booked(w, at(0, '09:15'), [pick(w.service.cut, w.staff.rani)]);
    await begin(w, w.rani, v);
    vi.setSystemTime(Date.parse('2029-12-20T09:20:00+07:00'));
    const s = await work(w.rani, v);
    const r = await w.rani.put(`/v1/branches/${w.branch}/usage/${v.id}/items/${s.items[0].id}`, {
      version: 0,
      lines: [{ stageId: s.stages[0].id, productId: p, lotId: null, actual: 50, waste: 0, wasteReason: '' }],
    });
    ok(r);
    expect(await sql("SELECT lot_id, qty FROM stock_moves WHERE kind = 'consume' AND product_id = ?", p)).toEqual([{ lot_id: good, qty: -50 }]);
  });
});

describe('a delivery without a known cost', () => {
  const order = async (productId: string, qty: number, cost: number) => {
    const id = ok(await w.stock.post(u('orders'), { supplierId: supplier, lines: [{ productId, qty, cost }] })).id as string;
    ok(await w.manager.post(u(`orders/${id}/approve`), { version: 1 }));
    return id;
  };
  it('stays unknown on the lot, the movement and the order, while a cost of nothing stays nothing', async () => {
    const [a, b] = [await product(), await product()];
    const [first, second] = [await order(a, 1000, 80_000), await order(b, 1000, 80_000)];
    const line = (productId: string, cost: number | null) => ({ productId, qty: 1000, cost, lotCode: `C${n}-${productId.slice(-4)}`, expiresOn: null });
    ok(await w.stock.post(u(`orders/${first}/receive`), { reference: 'SJ-1', version: 2, lines: [line(a, null)] }));
    ok(await w.stock.post(u(`orders/${second}/receive`), { reference: 'SJ-2', version: 2, lines: [line(b, 0)] }));
    const cost = async (p: string) => (await sql('SELECT l.cost_per_1000 AS lot, m.cost AS move FROM lots l JOIN stock_moves m ON m.lot_id = l.id WHERE l.product_id = ?', p))[0];
    expect(await cost(a)).toEqual({ lot: null, move: null });
    expect(await cost(b)).toEqual({ lot: 0, move: 0 });
    expect(ok(await w.stock.get(u(`orders/${first}`))).receipts).toMatchObject([{ total: 0, lines: [{ cost: null }] }]);
  });

  it('a lot that already had a cost no longer claims one when unknown goods join it', async () => {
    const p = await product();
    const id = await lot(p, 'MIX', null, 1000, 100_000);
    const o = await order(p, 2000, 200_000);
    const add = (reference: string, version: number, cost: number | null) =>
      w.stock.post(u(`orders/${o}/receive`), { reference, version, lines: [{ productId: p, qty: 1000, cost, lotCode: 'MIX', expiresOn: null }] });
    const per = async () => (await sql('SELECT cost_per_1000 AS c FROM lots WHERE id = ?', id))[0].c;
    ok(await add('SJ-3', 2, 200_000));
    expect(await per()).toBe(150_000);
    ok(await add('SJ-4', 3, null));
    expect(await per()).toBe(null);
  });
});
