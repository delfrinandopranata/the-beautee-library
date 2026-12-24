import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { balance, booksBalance, draft, issue, ok, openDrawer, payWith, product, retail, sale, url } from './finance-helpers.ts';
import { key, sql, type World, world } from './helpers.ts';

let w: World;
let drawer: string;
beforeAll(async () => {
  openDay();
  w = await world();
  ok(await w.owner.put('/v1/currency', { currency: 'MYR' }));
  drawer = await openDrawer(w, 10_000);
});
const bill = async (price: number) => {
  const d = await draft(w, { lines: [product(await retail(w, price, 5))] });
  await issue(w, d);
  return d.id as string;
};
const cash = async (id: string, amount: number, given: number, k = key()) =>
  w.desk.post(url(w, `sales/${id}/tenders`), { method: 'cash', amount, given, version: (await sale(w, id)).version }, k);
const expected = async () => ok(await w.manager.get(url(w, 'drawers'))).current.expected;
const refund = async (id: string, amount: number) => {
  const r = ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
  const asked = ok(
    await w.desk.post(url(w, `sales/${id}/refunds`), { lines: [{ lineId: r.lines[0].id, amount }], parts: [{ tenderId: r.payments[0].id, amount }], reason: 'Salah beli' }),
  );
  return ok(await w.manager.post(url(w, `refunds/${asked.ids[0]}/decide`), { approve: true }));
};

describe('cash in ringgit', () => {
  it.each([
    [1000, 1000],
    [1001, 1000],
    [1002, 1000],
    [1003, 1005],
    [1004, 1005],
    [1006, 1005],
    [1007, 1005],
    [1008, 1010],
    [1009, 1010],
  ])('a bill of %i sen is settled with %i sen', async (price, coins) => {
    const id = await bill(price);
    const [before, rounded] = [await balance(w, '1000'), await balance(w, '5510')];
    expect(ok(await cash(id, price, 2000))).toMatchObject({ cash: coins, rounding: coins - price, change: 2000 - coins, due: 0 });
    expect((await balance(w, '1000')) - before).toBe(coins);
    expect((await balance(w, '5510')) - rounded).toBe(price - coins);
    const s = await sale(w, id);
    expect(s).toMatchObject({ state: 'settled', totals: { total: price, paid: price, due: 0 } });
    expect(s.payments[0]).toMatchObject({ amount: price, rounding: coins - price });
  });

  it('is exact in every other way to pay', async () => {
    const id = await bill(1003);
    const rounded = await balance(w, '5510');
    await payWith(w, id, 'qris', 'RM-QR-1');
    expect((await sale(w, id)).payments[0]).toMatchObject({ amount: 1003, rounding: 0 });
    expect(await balance(w, '5510')).toBe(rounded);
  });

  it('rounds only the cash that settles a split bill', async () => {
    const id = await bill(1003);
    expect((await cash(id, 501, 505)).body.code).toBe('cash_step');
    expect((await cash(id, 500, 503)).body.code).toBe('cash_step');
    expect(ok(await cash(id, 200, 200))).toMatchObject({ cash: 200, rounding: 0, due: 803 });
    await payWith(w, id, 'card', 'RM-CARD-1', 301);
    expect((await cash(id, 502, 495)).body.code).toBe('cash_short');
    expect(ok(await cash(id, 502, 500))).toMatchObject({ cash: 500, rounding: -2, due: 0 });
    expect((await sale(w, id)).state).toBe('settled');
  });

  it('closes a bill of which only one or two sen are left', async () => {
    const id = await bill(1002);
    ok(await cash(id, 1000, 1000));
    // 10.00 is what 10.02 comes to in cash, so the first payment already settled it.
    expect((await sale(w, id)).state).toBe('settled');
    const split = await bill(1002);
    await payWith(w, split, 'qris', 'RM-QR-2', 1000);
    expect(ok(await cash(split, 2, 0))).toMatchObject({ cash: 0, rounding: -2, due: 0 });
  });

  it('gives back exactly the cash that came in, however many refunds it takes', async () => {
    const before = [await balance(w, '1000'), await balance(w, '5510'), await expected()];
    const id = await bill(1003);
    ok(await cash(id, 1003, 1005));
    const back = [await refund(id, 334), await refund(id, 334), await refund(id, 335)].map((r) => r.cash);
    expect(back.reduce((a, n) => a + n, 0)).toBe(1005);
    for (const n of back) expect(n % 5).toBe(0);
    expect([await balance(w, '1000'), await balance(w, '5510'), await expected()]).toEqual(before);
  });

  it('cancels a part paid bill after its cash went back', async () => {
    const accounts = ['1000', '1300', '4100', '5510', '1200', '5000'];
    const read = () => Promise.all(accounts.map((a) => balance(w, a)));
    const goods = await retail(w, 1003, 5);
    const before = await read();
    const d = await draft(w, { lines: [product(goods)] });
    await issue(w, d);
    ok(await cash(d.id, 500, 1000));
    await refund(d.id, 500);
    const asked = ok(await w.desk.post(url(w, `sales/${d.id}/void-request`), { version: (await sale(w, d.id)).version, reason: 'Batal' }));
    ok(await w.manager.post(url(w, `sales/${d.id}/void`), { version: asked.version }));
    // The refund did not say that the product came back, so its cost stays an expense.
    expect((await read()).slice(0, 4)).toEqual(before.slice(0, 4));
  });

  it('leaves the drawer with the cash that the books say is there', async () => {
    expect(await booksBalance()).toBe(true);
    const { version } = ok(await w.desk.get(url(w, 'drawers'))).current;
    const counted = await balance(w, '1000');
    expect(counted % 5).toBe(0);
    expect(ok(await w.desk.post(url(w, `drawers/${drawer}/count`), { counted, version }))).toMatchObject({ state: 'closed', variance: 0 });
    await expect(sql('UPDATE tenders SET rounding = 0 WHERE rounding <> 0')).rejects.toThrow('invoice_immutable');
  });
});
