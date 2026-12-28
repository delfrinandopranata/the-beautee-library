import { translate } from '@tbl/i18n';
import { beforeAll, describe, expect, it } from 'vitest';
import { draft, issue, openDrawer, payWith, product, sold } from './finance-helpers.ts';
import { type Client, day, sql, type World, world } from './helpers.ts';
import { ok, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});

/** The newest notice of this person, which must have words of its own in both languages. */
async function heard(c: Client) {
  const [n] = ok(await c.get('/v1/me/notices?limit=1')).items;
  for (const locale of ['id', 'en'] as const) expect(translate(locale, `notice.${n.kind}` as 'notice.other')).not.toMatch(/^notice\./);
  return { kind: n.kind, ...n.params };
}
/** Requests that this person is still told to decide on. */
const waits = async (c: Client): Promise<{ kind: string; [param: string]: unknown }[]> => {
  const list = ok(await c.get('/v1/me/notices?limit=50')).items.filter((n: { kind: string; unread: boolean }) => n.unread && n.kind.endsWith('_waits'));
  for (const n of list) for (const locale of ['id', 'en'] as const) expect(translate(locale, `notice.${n.kind}` as 'notice.other')).not.toMatch(/^notice\./);
  return list.map((n: { kind: string; params: object }) => ({ kind: n.kind, ...n.params }));
};
const count = async () => (await sql("SELECT COUNT(*) AS n FROM notifications WHERE event_id LIKE 'answer:%'"))[0].n;

describe('the person who asked hears the answer', () => {
  it('TBL-073, TBL-074 about purchase orders and stock counts', async () => {
    const supplierId = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Toko' })).id;
    const id = ok(await w.stock.post('/v1/stock/products', { sku: 'ANS', barcode: '', name: 'Serum', kind: 'retail', baseUnit: 'pc', packSize: 1, price: 100_000 })).id;
    const order = async (c: Client) => ok(await c.post(url(w, 'stock/orders'), { supplierId, lines: [{ productId: id, qty: 5, cost: 50_000 }] }));
    const version = async (orderId: string) => (await sql('SELECT version FROM purchase_orders WHERE id = ?', orderId))[0].version;
    const first = await order(w.stock);
    ok(await w.manager.post(url(w, `stock/orders/${first.id}/approve`), { version: await version(first.id) }));
    expect(await heard(w.stock)).toMatchObject({ kind: 'order_approved', orderId: first.id });
    const second = await order(w.stock);
    expect(await waits(w.manager)).toEqual([{ kind: 'order_waits', amount: 50_000, orderId: second.id }]);
    expect(await waits(w.stock)).toEqual([]);
    ok(await w.manager.post(url(w, `stock/orders/${second.id}/finish`), { version: await version(second.id), reason: 'Terlalu banyak' }));
    expect(await waits(w.manager)).toEqual([]);
    // Whoever writes the figures again is the author, so the earlier author is asked instead. An owner needs nobody.
    const handed = await order(w.stock);
    const change = async (c: Client) =>
      ok(
        await c.put(url(w, `stock/orders/${handed.id}`), {
          version: await version(handed.id),
          order: { supplierId, lines: [{ productId: id, qty: 5, cost: 60_000 }], expectedOn: null, note: '' },
        }),
      );
    await change(w.manager);
    expect(await waits(w.manager)).toEqual([]);
    expect(await waits(w.owner)).toEqual([{ kind: 'order_waits', amount: 60_000, orderId: handed.id }]);
    await change(w.owner);
    expect(await waits(w.owner)).toEqual([]);
    expect(await waits(w.manager)).toEqual([]);
    expect(await heard(w.stock)).toMatchObject({ kind: 'order_cancelled', orderId: second.id });
    // Nobody is told of their own decision.
    const before = await count();
    const own = await order(w.stock);
    ok(await w.stock.post(url(w, `stock/orders/${own.id}/finish`), { version: await version(own.id), reason: 'Salah' }));
    expect(await count()).toBe(before);

    const { lotId } = ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode: 'A', qty: 10, cost: 100_000 }));
    for (const [approve, kind] of [
      [false, 'count_rejected'],
      [true, 'count_approved'],
    ] as const) {
      const c = ok(await w.stock.post(url(w, 'stock/counts'), { lines: [{ lotId, counted: 9 }], reason: 'Bulanan' }));
      const listed = async (by: Client) => ok(await by.get(url(w, 'stock/counts'))).counts.find((x: { id: string }) => x.id === c.id);
      // Until it is decided, and after it was sent back, the counter only learns how many lots differ.
      expect(await listed(w.stock)).toMatchObject({ different: 1, differences: [] });
      expect((await listed(w.manager)).differences).toMatchObject([{ expected: 10, counted: 9 }]);
      expect(await waits(w.manager)).toEqual([{ kind: 'count_waits' }]);
      ok(await w.manager.post(url(w, `stock/counts/${c.id}/decide`), { approve, reason: 'Dicek' }));
      expect((await heard(w.stock)).kind).toBe(kind);
      expect((await listed(w.stock)).differences).toHaveLength(approve ? 1 : 0);
      expect(await waits(w.manager)).toEqual([]);
      expect(await waits(w.owner)).toEqual([]);
    }
  });

  it('TBL-066, TBL-068 about bills, refunds and the cash drawer', async () => {
    const id = ok(await w.stock.post('/v1/stock/products', { sku: 'ANS2', barcode: '', name: 'Sampo', kind: 'retail', baseUnit: 'pc', packSize: 1, price: 100_000 })).id;
    ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode: 'A', qty: 10, cost: 100_000 }));
    const drawer = await openDrawer(w);
    const d = await draft(w, { lines: [product(id)] });
    await issue(w, d);
    const [{ number }] = await sql('SELECT number FROM invoices WHERE id = ?', d.id);
    const version = async () => ok(await w.desk.get(url(w, `sales/${d.id}`))).version;
    const askFor = async (as: string) => ok(await w.desk.post(url(w, `sales/${d.id}/void-request`), { version: await version(), reason: 'Salah klien', as }));
    await askFor('write_off');
    expect(await waits(w.manager)).toEqual([{ kind: 'sale_write_off_waits', number, saleId: d.id }]);
    ok(await w.manager.post(url(w, `sales/${d.id}/void-request`), { version: await version(), reason: null }));
    expect(await heard(w.desk)).toEqual({ kind: 'sale_kept', number, saleId: d.id });
    // Asking again and being answered again is a second notice.
    expect(await waits(w.manager)).toEqual([]);
    await askFor('void');
    expect(await waits(w.owner)).toEqual([{ kind: 'sale_void_waits', number, saleId: d.id }]);
    ok(await w.manager.post(url(w, `sales/${d.id}/void`), { version: await version() }));
    expect(await heard(w.desk)).toEqual({ kind: 'sale_voided', number, saleId: d.id });

    const refund = async (saleId: string) => {
      const back = ok(await w.desk.get(url(w, `sales/${saleId}/refundable`)));
      const asked = ok(
        await w.desk.post(url(w, `sales/${saleId}/refunds`), {
          lines: [{ lineId: back.lines[0].id, amount: 20_000 }],
          parts: [{ tenderId: back.payments[0].id, amount: 20_000 }],
          reason: 'Rusak',
        }),
      );
      expect(asked).toBeTruthy();
      return (await sql("SELECT id FROM refunds WHERE invoice_id = ? AND state = 'pending'", saleId))[0].id as string;
    };
    const cash = await sold(w, { lines: [product(id)] });
    for (const [approve, kind] of [
      [false, 'refund_declined'],
      [true, 'refund_approved'],
    ] as const) {
      const asked = await refund(cash);
      expect(await waits(w.manager)).toEqual([{ kind: 'refund_waits', amount: 20_000 }]);
      ok(await w.manager.post(url(w, `refunds/${asked}/decide`), { approve }));
      expect(await waits(w.owner)).toEqual([]);
      expect(await heard(w.desk)).toEqual({ kind, amount: 20_000 });
    }
    const other = await draft(w, { lines: [product(id)] });
    await issue(w, other);
    await payWith(w, other.id, 'transfer', 'ANSWER1');
    const sent = await refund(other.id);
    ok(await w.manager.post(url(w, `refunds/${sent}/decide`), { approve: true }));
    ok(await w.finance.post(url(w, `refunds/${sent}/payout`), { sent: false }));
    expect(await heard(w.desk)).toEqual({ kind: 'refund_unsent', amount: 20_000 });

    for (const [accept, kind] of [
      [false, 'drawer_recount'],
      [true, 'drawer_accepted'],
    ] as const) {
      const at = async () => ok(await w.desk.get(url(w, 'drawers'))).current.version;
      ok(await w.desk.post(url(w, `drawers/${drawer}/count`), { counted: 1_000, version: await at(), note: 'Kurang' }));
      expect(await waits(w.manager)).toEqual([{ kind: 'drawer_waits', drawerId: drawer }]);
      ok(await w.manager.post(url(w, `drawers/${drawer}/close`), { accept, note: 'Dicek', version: await at() }));
      expect(await heard(w.desk)).toEqual({ kind, drawerId: drawer });
      expect(await waits(w.manager)).toEqual([]);
    }
  });

  it('TBL-069, TBL-078 about journals and changes to earnings, without an amount', async () => {
    for (const [approve, kind] of [
      [false, 'journal_declined'],
      [true, 'journal_approved'],
    ] as const) {
      const r = ok(
        await w.finance.post(url(w, 'journals'), {
          date: day(0),
          memo: 'Koreksi',
          entries: [
            { account: '6100', debit: 100, credit: 0 },
            { account: '1010', debit: 0, credit: 100 },
          ],
        }),
      );
      expect(await waits(w.owner)).toEqual([{ kind: 'journal_waits' }]);
      ok(await w.owner.post(url(w, `book-requests/${r.id}/decide`), { approve }));
      expect(await waits(w.owner)).toEqual([]);
      expect(await heard(w.finance)).toEqual({ kind });
    }
    // Only a change to one's own earnings waits for someone else.
    ok(await w.owner.post(url(w, `team-accounts/${w.finance.userId}`)));
    const [me] = await sql('SELECT id FROM staff WHERE user_id = ?', w.finance.userId);
    const r = ok(await w.finance.post(url(w, 'earnings/adjust'), { staffId: me.id, amount: 75_000, note: 'Pelatihan' }));
    // Without the amount, and not to a manager, who has no say in it.
    expect(await waits(w.owner)).toEqual([{ kind: 'adjustment_waits' }]);
    expect(await waits(w.manager)).toEqual([]);
    ok(await w.owner.post(url(w, `book-requests/${r.id}/decide`), { approve: true }));
    expect(await heard(w.finance)).toEqual({ kind: 'adjustment_approved' });
  });

  it('TBL-069, TBL-076 about expenses and hours, which wait for whoever may decide until that is done', async () => {
    const send = async () =>
      ok(await w.stock.post(url(w, 'expenses'), { date: day(0), account: '6100', supplier: '', description: 'Tisu', amount: 45_000, paidFrom: '1010', reference: '' }))
        .id as string;
    const first = await send();
    for (const c of [w.owner, w.finance]) expect(await waits(c)).toEqual([{ kind: 'expense_waits', amount: 45_000 }]);
    expect(await waits(w.manager)).toEqual([]);
    ok(await w.finance.post(url(w, `expenses/${first}/decide`), { approve: true, version: 1 }));
    expect(await waits(w.owner)).toEqual([]);
    // Taken back by the sender, it no longer waits either.
    const second = await send();
    ok(await w.stock.post(url(w, `expenses/${second}/decide`), { approve: false, version: 1 }));
    expect(await waits(w.owner)).toEqual([]);

    ok(await w.owner.post(url(w, `team-accounts/${w.stock.userId}`)));
    const [me] = await sql('SELECT id FROM staff WHERE user_id = ?', w.stock.userId);
    const at = Math.floor(Date.now() / 1000) - 60;
    const r = ok(await w.stock.post(url(w, 'clock/requests'), { action: 'add', kind: 'in', at, reason: 'Lupa' }));
    expect(await waits(w.manager)).toEqual([{ kind: 'hours_waits', staffId: me.id }]);
    ok(await w.manager.post(url(w, `clock/requests/${r.id}/decide`), { approve: false }));
    expect(await waits(w.owner)).toEqual([]);
  });
});
