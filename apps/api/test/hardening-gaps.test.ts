import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookOnline, contact, day, guest, key, pick, sql, type World, world } from './helpers.ts';

let w: World;
const url = (path: string) => `/v1/branches/${w.branch}/${path}`;
const ok = (r: { status: number; body: any }) => {
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
beforeAll(async () => {
  w = await world();
});

describe('TBL-034 the terms in force', () => {
  const rules = { freeCancelMinutes: 1440, lateCancelFeeBps: 5000, noShowFeeBps: 10_000, graceMinutes: 15, depositBps: 0, depositThreshold: 0 };
  const publish = async (n: number) => ok(await w.owner.post(url('policies'), { rules, termsId: `Ketentuan ${n}`, termsEn: `Terms ${n}` }));
  const quote = async (c: Awaited<ReturnType<typeof guest>>) => ok(await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(3) })).quote;

  it('new terms between the quote, the hold and the confirmation send the client back to read them', async () => {
    const c = await guest();
    const start = at(3, '10:00');
    const old = await quote(c);
    await publish(2);
    const hold = (q: any) => c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${start}` });
    expect((await hold(old)).body.code).toBe('quote_changed');
    const second = await quote(c);
    const held = ok(await hold(second));
    await publish(3);
    const confirm = (h: any, q: any) => c.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total });
    expect((await confirm(held, second)).body.code).toBe('quote_changed');
    expect((await sql('SELECT state FROM visits WHERE id = ?', held.holdId))[0].state).toBe('held');
    ok(await c.post(`/v1/holds/${held.holdId}/release`));
    const third = await quote(c);
    expect((await confirm(ok(await hold(third)), third)).status).toBe(201);
  });

  it('a deposit switched on after the quote is not skipped', async () => {
    const c = await guest();
    ok(await w.owner.post(url('policies'), { rules: { ...rules, depositBps: 5000 }, termsId: 'Uang muka', termsEn: 'Deposit' }));
    const q = await quote(c);
    expect(q.deposit).toBe(0);
    ok(await w.owner.put(url('features'), { feature: 'deposits', enabled: true }));
    expect((await c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${at(3, '13:00')}` })).body.code).toBe('quote_changed');
    ok(await w.owner.put(url('features'), { feature: 'deposits', enabled: false }));
  });
});

describe('TBL-007 and TBL-055 who may hold access to private records', () => {
  it('reception and finance never do, also not after a change of role', async () => {
    const c = await guest();
    const v = ok(await bookOnline(w, c, at(4, '10:00'), [pick(w.service.cut, w.staff.rani)]));
    const grant = (userId: string) => w.owner.post(url('care/grants'), { userId, visitCode: v.code, purpose: 'Menangani keluhan', hours: 24 });
    for (const who of [w.desk, w.finance, w.stock]) expect((await grant(who.userId)).status).toBe(409);
    const names = ok(await w.owner.get(url('care/grants'))).people.map((p: any) => p.id);
    expect(names).toContain(w.manager.userId);
    expect(names).not.toContain(w.desk.userId);

    ok(await grant(w.mira.userId));
    const clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', v.visitId))[0].client_id;
    const history = url(`care/clients/${clientId}/history`);
    expect((await w.mira.get(history)).status).toBe(200);
    for (const role of ['finance', 'reception', 'stock']) {
      ok(await w.owner.put(`/v1/access/users/${w.mira.userId}/grants`, { grants: [{ role, branchId: w.branch }] }));
      expect((await w.mira.get(history)).status).toBe(403);
      expect((await w.mira.get(url('care/photos/pho_any/file'))).status).toBeGreaterThanOrEqual(403);
    }
    ok(await w.owner.put(`/v1/access/users/${w.mira.userId}/grants`, { grants: [{ role: 'practitioner', branchId: w.branch }] }));
  });
});

describe('TBL-069 the same settlement under another name', () => {
  const line = (reference: string, gross = 100_000, fee = 700) => ({ reference, gross, fee });
  const send = (extra: object) =>
    w.finance.post(url('settlements'), { provider: 'Bank Merchant', method: 'qris', statementId: `ST-${key()}`, date: day(0), lines: [line('QX-1'), line('QX-2')], ...extra });
  const fees = async () => (await sql("SELECT COALESCE(SUM(e.debit - e.credit), 0) AS n FROM entries e WHERE e.account = '5300'"))[0].n;

  it('posts its fees and its bank receipt once', async () => {
    const first = ok(await send({}));
    expect(await fees()).toBe(1400);
    const again = ok(await send({ provider: 'PT Bank Merchant' }));
    expect(again).toMatchObject({ exceptions: 2, matched: 0, fee: 0, net: 0 });
    expect(await fees()).toBe(1400);
    expect((await w.finance.post(url(`settlements/${again.id}/bank`), { bankReference: 'BANK-22', amount: 0, date: day(0) })).body.code).toBe('already_matched');
    ok(await w.finance.post(url(`settlements/${first.id}/bank`), { bankReference: 'BANK-11', amount: 198_600, date: day(0) }));
    // A statement that overlaps the earlier one only counts what is new.
    expect(ok(await send({ lines: [line('QX-2'), line('QX-3', 50_000, 350)] }))).toMatchObject({ gross: 50_000, fee: 350 });
    expect(await fees()).toBe(1750);
  });

  it('two imports at the same moment count once', async () => {
    const lines = [line('QX-9', 10_000, 70)];
    const before = await fees();
    const r = await Promise.all(['A', 'B', 'C'].map((provider) => send({ provider, lines })));
    expect(r.some((x) => x.status === 201)).toBe(true);
    expect(await fees()).toBe(before + 70);
  });
});

describe('TBL-079 a purchase counted once', () => {
  let supplierId: string;
  let productId: string;
  const order = async (cost = 200_000) => {
    const o = ok(await w.stock.post(url('stock/orders'), { supplierId, lines: [{ productId, qty: 10, cost }] }));
    ok(await w.manager.post(url(`stock/orders/${o.id}/approve`), { version: 1 }));
    return o.id as string;
  };
  const receive = (id: string, invoiceReference = '', cost = 200_000) =>
    w.stock.post(url(`stock/orders/${id}/receive`), { reference: `SJ-${key()}`, invoiceReference, version: 2, lines: [{ productId, qty: 10, cost, lotCode: `L-${key()}` }] });
  const expense = (extra: object) =>
    w.finance.post(url('expenses'), { date: day(0), account: '6100', supplier: 'Salon Supply', description: 'Serum', amount: 200_000, paidFrom: '1010', reference: '', ...extra });
  const approve = async (r: { status: number; body: any }) => {
    const { id } = ok(r);
    ok(await w.owner.post(url(`expenses/${id}/decide`), { approve: true, version: 1 }));
    return id as string;
  };

  beforeAll(async () => {
    supplierId = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).id;
    productId = ok(await w.stock.post('/v1/stock/products', { sku: 'GAP-1', barcode: '', name: 'Serum', kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null })).id;
  });

  it('refuses the delivery of something approved as an expense, until that expense is reversed', async () => {
    const id = await approve(await expense({ reference: 'INV-500' }));
    const o = await order();
    expect((await receive(o, 'inv-500')).body.code).toBe('stock_is_expense');
    const journal = (await sql("SELECT id FROM journals WHERE source_type = 'expense' AND source_id = ?", id))[0].id;
    ok(await w.finance.post(url(`journals/${journal}/reverse`), { reason: 'Barang stok' }));
    ok(await receive(o, 'INV-500'));
    expect((await expense({ reference: 'INV-500' })).body.code).toBe('expense_is_stock');
  });

  it('recognises the purchase without an invoice number by supplier and amount', async () => {
    ok(await receive(await order(310_000), '', 310_000));
    expect((await expense({ amount: 310_000 })).body.code).toBe('expense_is_stock');
    expect((await expense({ amount: 310_000, supplier: 'PLN' })).status).toBe(201);
    await approve(await expense({ amount: 420_000 }));
    expect((await receive(await order(420_000), '', 420_000)).body.code).toBe('stock_is_expense');
  });
});
