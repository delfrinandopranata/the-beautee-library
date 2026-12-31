import { beforeAll, describe, expect, it } from 'vitest';
import { openDay, pass } from './care-helpers.ts';
import { ok, url } from './finance-helpers.ts';
import { day, key, member, sql, type World, world } from './helpers.ts';

let w: World;
let fast: string;
let slow: string;
let oil: string;
let from: string;
let to: string;
beforeAll(async () => {
  openDay();
  w = await world();
  from = day(-30);
  to = day(30);
  fast = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Cepat' })).id;
  slow = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Lambat' })).id;
  oil = ok(await w.stock.post('/v1/stock/products', { sku: 'OIL', barcode: '', name: 'Minyak', kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null })).id;
});
const report = async (query = `from=${from}&to=${to}`) => ok(await w.stock.get(url(w, `stock/suppliers-report?${query}`)));
async function order(supplierId: string, qty: number, expectedOn: string | null = null) {
  const { id } = ok(await w.stock.post(url(w, 'stock/orders'), { supplierId, lines: [{ productId: oil, qty, cost: 1000 }], expectedOn }));
  ok(await w.manager.post(url(w, `stock/orders/${id}/approve`), { version: 1 }));
  return id as string;
}
const receive = async (id: string, version: number, lots: [qty: number, cost: number | null][], discrepancy = '') =>
  ok(
    await w.stock.post(url(w, `stock/orders/${id}/receive`), {
      reference: key(),
      version,
      discrepancy,
      lines: lots.map(([qty, cost]) => ({ productId: oil, qty, cost, lotCode: key() })),
    }),
  );
const of = (r: Awaited<ReturnType<typeof report>>, id: string) => r.suppliers.find((s: { id: string }) => s.id === id);

describe('the supplier report (TBL-073)', () => {
  it('is empty before the first delivery, also with an order on its way', async () => {
    await order(fast, 100);
    expect(await report()).toMatchObject({ spent: 0, suppliers: [], prices: [], more: 0 });
  });

  it('adds up cost, waiting time, lateness and differences for each supplier', async () => {
    const a = await order(fast, 300, day(0));
    const late = await order(slow, 100, day(-1));
    // Two hours later: a twelfth of a day.
    pass(120);
    await receive(a, 2, [[100, 50_000]]);
    await receive(late, 2, [[100, 80_000]], 'Botol bocor');
    pass(60);
    // The rest of the order says nothing about how long the supplier took.
    await receive(a, 3, [
      [100, 60_000],
      [100, null],
    ]);
    const r = await report();
    expect(r.spent).toBe(190_000);
    expect(r.suppliers.map((s: { name: string }) => s.name)).toEqual(['Cepat', 'Lambat']);
    expect(of(r, fast)).toMatchObject({ spent: 110_000, unpriced: 1, deliveries: 2, promised: 1, late: 0, differs: 0 });
    expect(of(r, fast).days).toBeCloseTo(1 / 12, 3);
    expect(of(r, slow)).toMatchObject({ spent: 80_000, unpriced: 0, deliveries: 1, promised: 1, late: 1, differs: 1 });
  });

  it('names a price that changed at one supplier, by the pack, and never compares two suppliers', async () => {
    expect((await report()).prices).toEqual([
      { productId: oil, name: 'Minyak', supplier: 'Cepat', from: 50_000, to: 60_000, change: expect.closeTo(0.2, 5), at: expect.any(Number) },
    ]);
    // Two lots in one delivery make one price: 100 ml for 65,000 on average.
    pass(5);
    const id = await order(fast, 200);
    await receive(id, 2, [
      [100, 60_000],
      [100, 70_000],
    ]);
    expect((await report()).prices[0]).toMatchObject({ from: 50_000, to: 65_000 });
  });

  it('counts only deliveries of the period', async () => {
    await sql('UPDATE receipts SET at = at - 86400 * 100 WHERE order_id IN (SELECT id FROM purchase_orders WHERE supplier_id = ?)', slow);
    const r = await report();
    expect(of(r, slow)).toBeUndefined();
    expect(of(await report(`from=${day(-120)}&to=${to}`), slow)).toMatchObject({ deliveries: 1 });
  });

  it('refuses a wrong or too long period, and people who do not manage stock here', async () => {
    expect((await w.stock.get(url(w, `stock/suppliers-report?from=${to}&to=${from}`))).status).toBe(422);
    expect((await w.stock.get(url(w, `stock/suppliers-report?from=${day(-400)}&to=${to}`))).status).toBe(422);
    expect((await w.rani.get(url(w, `stock/suppliers-report?from=${from}&to=${to}`))).status).toBe(403);
    const elsewhere = await member('ubud', [{ role: 'stock', branchId: w.other }]);
    expect((await elsewhere.get(url(w, `stock/suppliers-report?from=${from}&to=${to}`))).status).toBe(403);
  });
});
