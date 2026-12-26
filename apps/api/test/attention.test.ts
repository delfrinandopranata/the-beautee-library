import { beforeAll, describe, expect, it } from 'vitest';
import { draft, issue, openDrawer, product, sold } from './finance-helpers.ts';
import { type Client, day, now, sql, type World, world } from './helpers.ts';
import { ok, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});

/** How many of each kind this person is told about. */
const told = async (c: Client): Promise<Record<string, number>> =>
  Object.fromEntries(ok(await c.get(url(w, 'reports/attention'))).items.map((i: { kind: string; n: number }) => [i.kind, i.n]));
const seen = async (kind: string) => Promise.all([w.manager, w.owner, w.finance].map(async (c) => (await told(c))[kind] ?? 0));

describe('TBL-086 what needs attention', () => {
  it('names requests from the team until someone decides', async () => {
    const leave = ok(await w.rani.post(url(w, 'leave'), { kind: 'annual', from: day(20), to: day(21) }));
    expect(await seen('leave')).toEqual([1, 1, 0]);
    ok(await w.manager.post(url(w, `team-accounts/${w.manager.userId}`)));
    const own = ok(await w.manager.post(url(w, 'clock/requests'), { action: 'add', kind: 'in', at: now() - 86_400, reason: 'Lupa' }));
    expect(own.state).toBe('requested');
    // Nobody decides on their own hours, so only the owner is told.
    expect(await seen('hours')).toEqual([0, 1, 0]);
    ok(await w.manager.post(url(w, `leave/${leave.id}/decide`), { approve: false }));
    expect(await seen('leave')).toEqual([0, 0, 0]);
  });

  it('names orders, counts, refunds and bills to cancel for whoever may approve them', async () => {
    const supplierId = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Toko' })).id;
    const id = ok(await w.stock.post('/v1/stock/products', { sku: 'ATT', barcode: '', name: 'Serum', kind: 'retail', baseUnit: 'pc', packSize: 1, price: 100_000 })).id;
    const order = (c: Client) => c.post(url(w, 'stock/orders'), { supplierId, lines: [{ productId: id, qty: 5, cost: 50_000 }] });
    ok(await order(w.manager));
    // An owner may approve any order, a manager only those of others.
    expect(await seen('orders')).toEqual([0, 1, 0]);
    ok(await order(w.owner));
    expect(await seen('orders')).toEqual([1, 2, 0]);
    const { lotId } = ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode: 'A', qty: 10, cost: 100_000 }));
    ok(await w.stock.post(url(w, 'stock/counts'), { lines: [{ lotId, counted: 9 }], reason: 'Bulanan' }));
    expect(await seen('counts')).toEqual([1, 1, 0]);

    await openDrawer(w);
    const paid = await sold(w, { lines: [product(id)] });
    const back = ok(await w.desk.get(url(w, `sales/${paid}/refundable`)));
    ok(
      await w.manager.post(url(w, `sales/${paid}/refunds`), {
        lines: [{ lineId: back.lines[0].id, amount: 20_000 }],
        parts: [{ tenderId: back.payments[0].id, amount: 20_000 }],
        reason: 'Rusak',
      }),
    );
    // The manager asked for it, so it waits for the owner.
    expect(await seen('refunds')).toEqual([0, 1, 0]);
    const d = await draft(w, { lines: [product(id)] });
    const open = await issue(w, d);
    ok(await w.desk.post(url(w, `sales/${d.id}/void-request`), { version: open.version, reason: 'Salah klien' }));
    expect(await seen('closing')).toEqual([1, 1, 0]);
  });

  it('does not leave someone waiting for a colleague who does not exist', async () => {
    ok(
      await w.finance.post(url(w, 'journals'), {
        date: day(0),
        memo: 'Koreksi',
        entries: [
          { account: '6100', debit: 100, credit: 0 },
          { account: '1010', debit: 0, credit: 100 },
        ],
      }),
    );
    expect(await seen('journals')).toEqual([0, 1, 0]);
    await sql("UPDATE users SET status = 'ended' WHERE id IN (SELECT user_id FROM grants WHERE role = 'owner')");
    expect((await told(w.finance)).journals).toBe(1);
  });
});
