import { beforeAll, describe, expect, it } from 'vitest';
import { booked, openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import {
  balance,
  booksBalance,
  complete,
  doneVisit,
  draft,
  gift,
  issue,
  ok,
  openDrawer,
  payCash,
  prepaid,
  product,
  rate,
  retail,
  sale,
  sold,
  storedValue,
  url,
} from './finance-helpers.ts';
import { at, bookDesk, type Client, day, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
let clientId: string;
let slotDay = 3;
beforeAll(async () => {
  openDay();
  w = await world();
  serum = await retail(w, 50_000, 60);
  await openDrawer(w, 2_000_000);
  await storedValue(w, true);
  await rate(w, 3333);
  ok(await w.owner.post('/v1/loyalty', { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 }));
  const v = await booked(w, at(2, '09:00'), [pick(w.service.cut, w.staff.rani)]);
  clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', v.id))[0].client_id;
  await drain();
});
async function meanwhile<T>(statement: string, run: () => Promise<T>): Promise<T> {
  await sql(`CREATE TRIGGER meanwhile BEFORE INSERT ON idempotency BEGIN ${statement}; END`);
  try {
    return await run();
  } finally {
    await sql('DROP TRIGGER meanwhile');
  }
}
const visit = () => booked(w, at(slotDay++, '10:00'), [pick(w.service.cut, w.staff.rani)], { clientId });
const plan = async (visits: number, price: number, branchIds = [w.branch], by: Client = w.manager) => {
  const id = ok(await by.post('/v1/plans', { kind: 'package', nameId: 'Paket', nameEn: 'Course', price, serviceIds: [w.service.cut], branchIds, visits, validDays: 90 })).id;
  ok(await by.post(`/v1/plans/${id}/state`, { kind: 'package', state: 'active' }));
  return id as string;
};
const buy = async (visits: number, price: number) => {
  const invoice = await sold(w, { clientId, lines: [prepaid('package', await plan(visits, price))] });
  return (await sql('SELECT p.id FROM packages p JOIN invoice_lines l ON l.id = p.invoice_line_id WHERE l.invoice_id = ?', invoice))[0].id as string;
};
const itemOf = async (visitId: string) => (await sql('SELECT id FROM visit_items WHERE visit_id = ?', visitId))[0].id as string;
const reserve = async (visitId: string, packageId: string) => w.desk.post(url(w, `visits/${visitId}/packages`), { itemId: await itemOf(visitId), packageId });
const issueNow = (d: { id: string; version: number; totals: { total: number } }) => w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total });
const refundable = async (id: string) => ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
const ask = (id: string, lines: object[], parts: object[]) => w.desk.post(url(w, `sales/${id}/refunds`), { lines, parts, tip: 0, restock: [], reason: 'Tidak cocok' });
const approve = (id: string, by: Client = w.manager) => by.post(url(w, `refunds/${id}/decide`), { approve: true });

describe('prepaid value', () => {
  it('never hands out a gift balance that was partly refunded before it was paid', async () => {
    const before = await balance(w, '2120');
    const d = await draft(w, { lines: [gift(100_000)] });
    await issue(w, d);
    await payCash(w, d.id, 40_000);
    const r = await refundable(d.id);
    const asked = await ask(d.id, [{ lineId: r.lines[0].id, amount: 40_000 }], [{ tenderId: r.payments[0].id, amount: 40_000 }]);
    if (asked.status === 201) await approve(asked.body.ids[0]);
    await payCash(w, d.id);
    const [{ n }] = await sql(
      'SELECT COALESCE(SUM(e.amount), 0) AS n FROM credit_entries e JOIN credit_accounts a ON a.id = e.account_id JOIN invoice_lines l ON l.id = a.invoice_line_id WHERE l.invoice_id = ?',
      d.id,
    );
    expect(before - (await balance(w, '2120'))).toBe(n);
  });

  it('does not issue a prepaid visit whose package visit was just given back', async () => {
    const id = await buy(1, 100_000);
    const v = await visit();
    ok(await reserve(v.id, id));
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    expect(d.totals.due).toBe(0);
    const r = await meanwhile(`UPDATE package_uses SET state = 'released' WHERE visit_id = '${v.id}'`, () => issueNow(d));
    expect(r.status).toBe(409);
    ok(await issueNow(d));
  });

  it('does not charge for a visit that was just put on a package', async () => {
    const id = await buy(1, 100_000);
    const v = await visit();
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    const item = await itemOf(v.id);
    const r = await meanwhile(`INSERT INTO package_uses (id, package_id, visit_id, item_id, state) VALUES ('use_race', '${id}', '${v.id}', '${item}', 'reserved')`, () =>
      issueNow(d),
    );
    expect(r.status).toBe(409);
  });

  it('does not set a package visit aside for a booking that was just cancelled', async () => {
    const id = await buy(1, 100_000);
    const v = await visit();
    const r = await meanwhile(`UPDATE visits SET state = 'cancelled', version = version + 1 WHERE id = '${v.id}'`, () => reserve(v.id, id));
    expect(r.status).toBe(409);
  });

  it('bills visits issued together for no more than the package cost', async () => {
    const start = await balance(w, '2110');
    const id = await buy(3, 100_000);
    const drafts = [];
    for (let i = 0; i < 3; i++) {
      const v = await visit();
      ok(await reserve(v.id, id));
      await complete(v.id);
      drafts.push(await draft(w, {}, v.id));
    }
    const done = await Promise.all(drafts.map(issueNow));
    for (const [i, r] of done.entries()) {
      if (r.status === 200) continue;
      const s = await sale(w, drafts[i].id);
      ok(await issueNow(s));
    }
    expect(await balance(w, '2110')).toBe(start);
  });

  it('lets a manager change only the plans of their own outlets', async () => {
    const id = await plan(2, 100_000, [w.branch], w.owner);
    const ubud = await member('ubudplan', [{ role: 'manager', branchId: w.other }]);
    expect((await ubud.post(`/v1/plans/${id}/state`, { kind: 'package', state: 'retired' })).status).toBe(403);
    ok(await w.manager.post(`/v1/plans/${id}/state`, { kind: 'package', state: 'retired' }));
  });
});

describe('refunds', () => {
  it('takes commission back to the rupiah when two refunds of one line are approved together', async () => {
    const v = await doneVisit(w, at(slotDay++, '10:00'));
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await payCash(w, d.id);
    const r = await refundable(d.id);
    const [line, pay] = [r.lines[0].id, r.payments[0].id];
    const ids: string[] = [];
    for (const amount of [100_001, 199_999]) ids.push(ok(await ask(d.id, [{ lineId: line, amount }], [{ tenderId: pay, amount }])).ids[0]);
    const done = await Promise.all([approve(ids[0] ?? ''), approve(ids[1] ?? '', w.owner)]);
    for (const [i, x] of done.entries()) if (x.status !== 200) ok(await approve(ids[i] ?? ''));
    expect(await sql('SELECT SUM(amount) AS n FROM earnings WHERE invoice_line_id = ?', line)).toEqual([{ n: 0 }]);
    expect(await booksBalance()).toBe(true);
  });

  it('gives no points for the part of a sale that was refunded before the last payment', async () => {
    const d = await draft(w, { clientId, lines: [product(serum, 4)] });
    await issue(w, d);
    await payCash(w, d.id, 100_000);
    const r = await refundable(d.id);
    ok(await approve(ok(await ask(d.id, [{ lineId: r.lines[0].id, amount: 100_000 }], [{ tenderId: r.payments[0].id, amount: 100_000 }])).ids[0]));
    await payCash(w, d.id);
    await drain();
    expect(await sql('SELECT COALESCE(SUM(amount), 0) AS n FROM points WHERE source LIKE ?', `invoice:${d.id}%`)).toEqual([{ n: 10 }]);
  });
});

describe('closed books', () => {
  const journal = (date: string) =>
    w.finance.post(url(w, 'journals'), {
      date,
      memo: 'Sewa',
      entries: [
        { account: '6000', debit: 1000, credit: 0 },
        { account: '1010', debit: 0, credit: 1000 },
      ],
    });
  it('refuses dates that do not exist', async () => {
    expect((await journal('2020-00-10')).status).toBe(422);
    expect((await journal('2020-02-31')).status).toBe(422);
  });
  it('refuses postings into any month before the last closed one', async () => {
    const [y = 0, m = 0] = day(0).split('-').map(Number);
    const month = (back: number) => new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7);
    const old = ok(
      await w.manager.post(url(w, 'expenses'), { date: `${month(3)}-15`, account: '6100', supplier: 'PLN', description: 'Listrik', amount: 5000, paidFrom: '1010', reference: '' }),
    );
    ok(await w.finance.post(url(w, 'periods/close'), { month: month(1) }));
    expect((await journal(`${month(3)}-10`)).body.code).toBe('period_closed');
    expect((await w.owner.post(url(w, `expenses/${old.id}/decide`), { approve: true, version: 1 })).body.code).toBe('period_closed');
    const statement = (date: string, id: string) =>
      w.finance.post(url(w, 'settlements'), { provider: 'Bank', method: 'qris', statementId: id, date, lines: [{ reference: `X-${id}`, gross: 10_000, fee: 100 }] });
    expect((await statement(`${month(3)}-10`, 'ST-OLD1')).body.code).toBe('period_closed');
    const s = ok(await statement(day(0), 'ST-NEW1'));
    expect((await w.finance.post(url(w, `settlements/${s.id}/bank`), { bankReference: 'BANK-1', amount: 9900, date: `${month(3)}-10` })).body.code).toBe('period_closed');
    ok(await journal(day(0)));
  });
});

describe('statement lines', () => {
  it('cannot be explained with a payment that never arrived', async () => {
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const t = ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'qris', amount: 50_000, version: (await sale(w, d.id)).version }));
    ok(
      await w.finance.post(url(w, 'settlements'), {
        provider: 'Bank',
        method: 'qris',
        statementId: 'ST-PEND',
        date: day(0),
        lines: [{ reference: 'NOPE-1', gross: 50_000, fee: 0 }],
      }),
    );
    const [l] = await sql("SELECT id FROM settlement_lines WHERE reference = 'NOPE-1'");
    expect((await w.finance.post(url(w, `settlement-lines/${l.id}/resolve`), { tenderId: t.id, note: 'Cocok' })).body.code).toBe('payment_not_open');
  });
});

describe('stock counts', () => {
  it('applies a difference once when the same shelf was counted twice', async () => {
    const id = await retail(w, 50_000, 10);
    const [{ lot }] = await sql('SELECT id AS lot FROM lots WHERE product_id = ?', id);
    const count = async () => ok(await w.stock.post(url(w, 'stock/counts'), { lines: [{ lotId: lot, counted: 8 }], reason: 'Bulanan' })).id as string;
    const ids = await Promise.all([count(), count()]);
    pass(1);
    const done = await Promise.all([w.manager, w.owner].map((c, i) => c.post(url(w, `stock/counts/${ids[i]}/decide`), { approve: true, reason: 'ok' })));
    expect(done.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await sql('SELECT qty FROM stock_levels WHERE lot_id = ?', lot)).toEqual([{ qty: 8 }]);
    // A fresh count afterwards works as before.
    pass(1);
    const next = ok(await w.stock.post(url(w, 'stock/counts'), { lines: [{ lotId: lot, counted: 7 }], reason: 'Ulang' })).id;
    pass(1);
    ok(await w.manager.post(url(w, `stock/counts/${next}/decide`), { approve: true, reason: 'ok' }));
    expect(await sql('SELECT qty FROM stock_levels WHERE lot_id = ?', lot)).toEqual([{ qty: 7 }]);
  });
});

describe('till search', () => {
  it('finds clients of this outlet only', async () => {
    ok(
      await bookDesk(w, at(slotDay++, '14:00'), [pick(w.service.cut, w.staff.mira)], {
        contact: { name: 'Citra Kemang', phone: '+62 811 5555 0000', email: '', preference: 'whatsapp' },
      }),
    );
    const ubud = await member('ubuddesk', [{ role: 'reception', branchId: w.other }]);
    const find = async (c: Client, branch: string) => ok(await c.raw('POST', url(w, 'till/clients', branch), { search: 'Citra Kemang' })).clients.length;
    expect(await find(w.desk, w.branch)).toBe(1);
    expect(await find(ubud, w.other)).toBe(0);
  });
});

describe('requests at the same moment', () => {
  it('keeps payments, refunds, drawers and payouts single', async () => {
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const version = (await sale(w, d.id)).version;
    const pay = () => w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'cash', amount: 50_000, given: 50_000, version });
    expect((await Promise.all([pay(), pay(), pay()])).map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await sql("SELECT SUM(amount) AS n FROM tenders WHERE invoice_id = ? AND state = 'verified'", d.id)).toEqual([{ n: 50_000 }]);

    const v = await doneVisit(w, at(slotDay++, '10:00'));
    const starts = await Promise.all([1, 2].map(() => w.desk.post(url(w, 'sales'), { visitId: v.id })));
    expect(starts.filter((r) => r.status === 201)).toHaveLength(1);

    // Everything earned so far belongs to one finished period.
    await sql('UPDATE earnings SET date = ? WHERE period_id IS NULL', day(-2));
    const period = ok(await w.finance.post(url(w, 'payouts'), { dateFrom: day(-20), dateTo: day(-1) })).id;
    const twice = async (path: string) => (await Promise.all([w.finance, w.owner].map((c) => c.post(url(w, `payouts/${period}/${path}`))))).map((r) => r.status).sort();
    expect(await twice('lock')).toEqual([200, 409]);
    expect(await twice('paid')).toEqual([200, 409]);

    const [drawer] = await sql("SELECT id, version FROM drawers WHERE state = 'open'");
    const count = () => w.desk.post(url(w, `drawers/${drawer.id}/count`), { counted: 1, version: drawer.version });
    expect((await Promise.all([count(), count()])).map((r) => r.status).sort()).toEqual([200, 409]);
    const close = (c: Client) => c.post(url(w, `drawers/${drawer.id}/close`), { accept: true, note: 'Selisih', version: drawer.version + 1 });
    expect((await Promise.all([close(w.manager), close(w.owner)])).map((r) => r.status).sort()).toEqual([200, 409]);
    const open = () => w.desk.post(url(w, 'drawers'), { opening: 1 });
    expect((await Promise.all([open(), open()])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await booksBalance()).toBe(true);
  });

  it('sells a time, a delivery and a transfer once', async () => {
    const start = at(slotDay++, '10:00');
    const book = () => bookDesk(w, start, [pick(w.service.cut, w.staff.rani)]);
    expect((await Promise.all([book(), book(), book()])).map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(
      await sql(`SELECT a.id FROM claims a JOIN claims b ON a.resource_id = b.resource_id AND a.id < b.id AND a.starts < b.ends AND b.starts < a.ends
        JOIN visits v ON v.id = a.visit_id JOIN visits x ON x.id = b.visit_id WHERE v.state = 'confirmed' AND x.state = 'confirmed'`),
    ).toEqual([]);

    const supplierId = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Pemasok' })).id;
    const order = ok(await w.stock.post(url(w, 'stock/orders'), { supplierId, lines: [{ productId: serum, qty: 5, cost: 100_000 }] })).id;
    ok(await w.manager.post(url(w, `stock/orders/${order}/approve`), { version: 1 }));
    const receive = (reference: string) =>
      w.stock.post(url(w, `stock/orders/${order}/receive`), { reference, version: 2, lines: [{ productId: serum, qty: 5, cost: 100_000, lotCode: 'NEW' }] });
    expect((await Promise.all([receive('SJ-1'), receive('SJ-2')])).map((r) => r.status).sort()).toEqual([201, 409]);

    const [{ lot }] = await sql("SELECT id AS lot FROM lots WHERE product_id = ? AND code = 'NEW'", serum);
    const t = ok(await w.stock.post(url(w, 'stock/transfers'), { toBranchId: w.other, lines: [{ lotId: lot, qty: 2 }] })).id;
    const take = () => w.owner.post(url(w, `stock/transfers/${t}/receive`, w.other), { lines: [{ lotId: lot, received: 2 }] });
    expect((await Promise.all([take(), take()])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await booksBalance()).toBe(true);
  });
});
