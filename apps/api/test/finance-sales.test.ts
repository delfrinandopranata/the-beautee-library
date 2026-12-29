import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, openDay } from './care-helpers.ts';
import {
  balance,
  booksBalance,
  cart,
  complete,
  configure,
  doneVisit,
  draft,
  issue,
  ok,
  openDrawer,
  payCash,
  payWith,
  product,
  rate,
  retail,
  sale,
  sold,
  url,
} from './finance-helpers.ts';
import { at, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
beforeAll(async () => {
  openDay();
  w = await world();
  serum = await retail(w);
  await openDrawer(w);
  await rate(w, 3000);
});
const start = (hour: string, days = 2) => at(days, hour);

describe('TBL-061 checkout', () => {
  it('a bill that was thrown away before it was issued is not among the finished ones, and a voided one is', async () => {
    const recent = async () => ok(await w.desk.get(url(w, 'till'))).recent as { id: string; number: string; at: number }[];
    const thrown = await draft(w, { lines: [product(serum)] });
    ok(await w.desk.post(url(w, `sales/${thrown.id}/discard`), { version: thrown.version }));
    const voided = await draft(w, { lines: [product(serum)] });
    await issue(w, voided);
    ok(await w.desk.post(url(w, `sales/${voided.id}/void-request`), { version: (await sale(w, voided.id)).version, reason: 'Salah barang' }));
    ok(await w.manager.post(url(w, `sales/${voided.id}/void`), { version: (await sale(w, voided.id)).version }));
    const rows = await recent();
    expect(rows.map((r) => r.id)).toContain(voided.id);
    expect(rows.map((r) => r.id)).not.toContain(thrown.id);
    for (const r of rows) expect([r.number, r.at]).not.toContain(null);
  });

  it('bills accepted work only: an open or declined extra never reaches the invoice', async () => {
    const v = await booked(w, now(), [pick(w.service.cut, w.staff.mira)]);
    await begin(w, w.mira, v);
    const offer = async (price: number) =>
      ok(
        await w.mira.post(`${v.care}/changes`, {
          type: 'service',
          selection: { serviceId: w.service.colour, staffId: null, optionIds: [] },
          price,
          note: 'Ditawarkan',
          version: (await sql('SELECT version FROM visits WHERE id = ?', v.id))[0].version,
        }),
      );
    const first = await offer(300_000);
    const open = ok(await w.desk.post(url(w, 'sales'), { visitId: v.id }));
    const waiting = await sale(w, open.id);
    expect(waiting.lines).toHaveLength(1);
    expect(waiting.blockers).toEqual(expect.arrayContaining(['visit_not_completed', 'change_undecided']));
    expect((await w.desk.post(url(w, `sales/${open.id}/issue`), { version: waiting.version, total: waiting.totals.total })).status).toBe(409);
    ok(await v.client.post(`${v.own}/changes/${first.id}`, { decision: 'decline' }));
    await finish(w.mira, v);
    const after = await sale(w, open.id);
    expect(after.blockers).toEqual([]);
    expect(after.lines.map((l: any) => l.amount)).toEqual([180_000]);
    // A line for the declined service cannot be typed in either.
    const forged = await w.desk.put(url(w, `sales/${open.id}/cart`), {
      ...cart({ lines: [{ key: 'x', kind: 'service', refId: w.service.colour, qty: 1, amount: 1, staff: [] }] }),
      version: after.version,
    });
    expect(forged.status).toBe(422);
    expect((await issue(w, after)).due).toBe(180_000);
  });

  it('charges an accepted extra exactly once', async () => {
    const v = await booked(w, at(1, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    await sql("UPDATE visits SET state = 'arrived' WHERE id = ?", v.id);
    const change = ok(
      await w.rani.post(`${v.care}/changes`, {
        type: 'option',
        itemId: (await sql('SELECT id FROM visit_items WHERE visit_id = ?', v.id))[0].id,
        optionId: w.option.gloss,
        note: '',
        version: (await sql('SELECT version FROM visits WHERE id = ?', v.id))[0].version,
      }),
    );
    ok(await v.client.post(`${v.own}/changes/${change.id}`, { decision: 'accept' }));
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    expect(d.totals.total).toBe(375_000);
  });

  it('sells at the counter without a visit and takes the stock in the same step', async () => {
    const d = await draft(w, { lines: [product(serum, 2)] });
    expect(d).toMatchObject({ visit: null, client: null, totals: { total: 100_000 } });
    const k = key();
    const body = { version: d.version, total: 100_000 };
    const first = await w.desk.post(url(w, `sales/${d.id}/issue`), body, k);
    expect(first.status).toBe(200);
    expect((await w.desk.post(url(w, `sales/${d.id}/issue`), body, k)).status).toBe(200);
    expect((await sql('SELECT SUM(qty) AS q FROM stock_moves WHERE product_id = ? AND source = ?', serum, `invoice:${d.id}`))[0].q).toBe(-2);
    const paid = await payCash(w, d.id);
    expect(paid.due).toBe(0);
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'invoice.paid' AND payload LIKE ?", `%${d.id}%`))[0].n).toBe(1);
  });

  it('refuses the whole sale when the shelf is empty', async () => {
    const rare = await retail(w, 70_000, 1);
    const d = await draft(w, { lines: [product(rare, 2)] });
    const r = await w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total });
    expect(r.body.code).toBe('stock_insufficient');
    expect((await sql('SELECT state, number FROM invoices WHERE id = ?', d.id))[0]).toEqual({ state: 'draft', number: null });
  });

  it('keeps a discount out of the invoice until a manager approves that amount', async () => {
    const d = await draft(w, { lines: [product(serum)], discounts: [{ id: 'd1', lineKey: null, type: 'percent', value: 1000, reason: 'Pelanggan lama' }] });
    expect(d.blockers).toEqual(['discount_pending']);
    expect((await w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total })).body.code).toBe('discount_pending');
    expect((await w.desk.post(url(w, `sales/${d.id}/approve-discounts`), { version: d.version })).status).toBe(403);
    const { version } = ok(await w.manager.post(url(w, `sales/${d.id}/approve-discounts`), { version: d.version }));
    // Reception adds an item, so the same percentage is worth more and needs another look.
    const more = ok(
      await w.desk.put(url(w, `sales/${d.id}/cart`), {
        ...cart({ lines: [...d.cart.lines, product(serum, 3)], discounts: [{ id: 'd1', lineKey: null, type: 'percent', value: 1000, reason: 'Pelanggan lama' }] }),
        version,
      }),
    );
    expect(more.blockers).toEqual(['discount_pending']);
    const again = ok(await w.manager.post(url(w, `sales/${d.id}/approve-discounts`), { version: more.version }));
    expect((await issue(w, { ...more, version: again.version })).due).toBe(180_000);
  });

  it('refuses other outlets, other roles, stale carts and a changed total', async () => {
    const ubud = await member('ubud', [{ role: 'reception', branchId: w.other }]);
    const d = await draft(w, { lines: [product(serum)] });
    expect((await ubud.get(url(w, `sales/${d.id}`))).status).toBe(403);
    expect((await ubud.get(url(w, `sales/${d.id}`, w.other))).status).toBe(404);
    for (const c of [w.rani, w.stock, w.finance]) expect((await c.post(url(w, 'sales'), { visitId: null })).status).toBe(403);
    expect((await w.desk.put(url(w, `sales/${d.id}/cart`), { ...cart(), version: d.version - 1 })).body.code).toBe('stale_version');
    expect((await w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: 1 })).body.code).toBe('quote_changed');
  });

  it('issues one invoice when two tills press the button together', async () => {
    const d = await draft(w, { lines: [product(serum)] });
    const body = { version: d.version, total: d.totals.total };
    const r = await Promise.all([w.desk.post(url(w, `sales/${d.id}/issue`), body), w.manager.post(url(w, `sales/${d.id}/issue`), body)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await sql('SELECT COUNT(*) AS n FROM invoice_lines WHERE invoice_id = ?', d.id))[0].n).toBe(1);
  });

  it('applies tax and service charge as set for the outlet and freezes them on the invoice', async () => {
    const s = ok(await w.owner.get(url(w, 'finance-settings')));
    expect(
      (await w.owner.put(url(w, 'finance-settings'), { serviceBps: 500, qrisPayload: '000201010211broken', qrisName: '', bankDetails: '', version: s.version })).body.code,
    ).toBe('qris_invalid');
    ok(await w.owner.put(url(w, 'finance-settings'), { serviceBps: 500, qrisPayload: '', qrisName: '', bankDetails: '', version: s.version }));
    await configure(w, { taxBps: 1000, taxInclusive: false });
    // Whoever reads the menu or the price list on paper has to know what the bill adds.
    expect(ok(await w.owner.get('/v1/catalog')).branch).toMatchObject({ serviceBps: 500, taxBps: 1000, taxInclusive: false });
    expect(ok(await w.owner.get(url(w, 'settings')))).toMatchObject({ serviceBps: 500 });
    const d = await draft(w, { lines: [product(serum, 2)] });
    expect(d.totals).toMatchObject({ subtotal: 100_000, serviceCharge: 5000, tax: 10_500, total: 115_500 });
    await issue(w, d);
    await configure(w, { taxBps: 0, taxInclusive: true });
    ok(await w.owner.put(url(w, 'finance-settings'), { serviceBps: 0, qrisPayload: '', qrisName: '', bankDetails: '', version: s.version + 1 }));
    expect((await sale(w, d.id)).totals).toMatchObject({ tax: 10_500, serviceCharge: 5000, total: 115_500 });
    await payCash(w, d.id);
    expect(await booksBalance()).toBe(true);
  });

  it('uses a promo code within its limit', async () => {
    const t = now();
    await sql(
      "INSERT INTO promotions (id, code, name_id, name_en, type, value, starts_at, ends_at, max_uses, state, created_by) VALUES ('prm_1', 'HEMAT', 'Hemat', 'Save', 'percent', 1000, ?, ?, 1, 'active', 'x')",
      t - 10,
      t + 90_000,
    );
    const a = await draft(w, { lines: [product(serum)], promo: 'hemat' });
    const b = await draft(w, { lines: [product(serum)], promo: 'HEMAT' });
    expect(a.totals.total).toBe(45_000);
    await issue(w, a);
    expect((await w.desk.post(url(w, `sales/${b.id}/issue`), { version: b.version, total: b.totals.total })).body.code).toBe('promo_exhausted');
  });
});

describe('TBL-064 receipts', () => {
  it('follows the worked example, reconciles to the payments and reprints the same number without treatment data', async () => {
    const v = await booked(w, start('09:00'), [pick(w.service.colour, w.staff.rani)]);
    ok(await w.desk.post(url(w, 'deposits/verify'), { visitId: v.id, channel: 'transfer', amount: 100_000, reference: 'TRX 1001', seenInMerchantRecord: true }));
    await complete(v.id);
    const s = ok(await w.manager.post(url(w, 'sales'), { visitId: v.id }));
    const item = (await sale(w, s.id)).lines[0].key;
    const d = ok(
      await w.manager.put(url(w, `sales/${s.id}/cart`), {
        ...cart({
          lines: [product(serum)],
          splits: {
            [item]: [
              { staffId: w.staff.rani, weight: 70 },
              { staffId: w.staff.mira, weight: 30 },
            ],
          },
          discounts: [{ id: 'd1', lineKey: item, type: 'fixed', value: 20_000, reason: 'Janji manajer' }],
          tips: [{ staffId: w.staff.rani, amount: 10_000 }],
        }),
        version: (await sale(w, s.id)).version,
      }),
    );
    expect(d.totals).toMatchObject({ subtotal: 350_000, discount: 20_000, total: 340_000, deposit: 100_000, due: 240_000 });
    await issue(w, d);
    await payWith(w, d.id, 'qris', 'QR-5001', 140_000);
    await payCash(w, d.id);
    const first = await sale(w, d.id);
    expect(first.state).toBe('settled');
    expect(first.payments.reduce((a: number, p: any) => a + p.amount, 0)).toBe(first.totals.total);
    expect(first.number).toMatch(/^INV-\d{4}-\d{6}$/);
    expect(
      await sql(
        "SELECT staff_id, amount FROM earnings WHERE kind = 'commission' AND invoice_line_id IN (SELECT id FROM invoice_lines WHERE invoice_id = ?) ORDER BY amount DESC",
        d.id,
      ),
    ).toEqual([
      { staff_id: w.staff.rani, amount: 58_800 },
      { staff_id: w.staff.mira, amount: 25_200 },
    ]);
    const mine = ok(await v.client.get(`/v1/visits/${v.id}/receipt`));
    expect(mine).toMatchObject({ number: first.number, totals: first.totals, snapshot: { people: {}, cashier: '' } });
    expect(Object.keys(mine).sort()).toEqual(['date', 'id', 'issuedAt', 'lines', 'number', 'payments', 'refunds', 'snapshot', 'state', 'totals', 'version']);
    // The service is renamed later. The reprint keeps what was sold.
    await sql("UPDATE visit_items SET title_id = 'Lain' WHERE visit_id = ?", v.id);
    const reprint = await sale(w, d.id);
    expect([reprint.number, reprint.lines, reprint.snapshot]).toEqual([first.number, first.lines, first.snapshot]);
    const other = await booked(w, start('13:00'), [pick(w.service.cut, w.staff.mira)]);
    expect((await other.client.get(`/v1/visits/${v.id}/receipt`)).status).toBe(404);
    expect(await booksBalance()).toBe(true);
    expect(await balance(w, '2100')).toBe(0);
  });

  it('numbers without gaps, even after a failed attempt', async () => {
    for (let i = 0; i < 3; i++) await sold(w, { lines: [product(serum)] });
    const rare = await retail(w, 10_000, 1);
    const d = await draft(w, { lines: [product(rare, 5)] });
    await w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total });
    await sold(w, { lines: [product(serum)] });
    const numbers = (await sql('SELECT number FROM invoices WHERE branch_id = ? AND number IS NOT NULL ORDER BY number', w.branch)).map((r) => Number(r.number.slice(-6)));
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it('refuses edits to an issued invoice and voids it only through a second person', async () => {
    const d = await draft(w, { lines: [product(serum, 2)] });
    await issue(w, d);
    await expect(sql('UPDATE invoices SET total = 1 WHERE id = ?', d.id)).rejects.toThrow('invoice_immutable');
    await expect(sql('UPDATE invoice_lines SET amount = 1 WHERE invoice_id = ?', d.id)).rejects.toThrow('invoice_immutable');
    const before = (await sql('SELECT SUM(qty) AS q FROM stock_levels WHERE product_id = ?', serum))[0].q;
    let s = await sale(w, d.id);
    ok(await w.manager.post(url(w, `sales/${d.id}/void-request`), { version: s.version, reason: 'Salah produk' }));
    s = await sale(w, d.id);
    expect((await w.manager.post(url(w, `sales/${d.id}/void`), { version: s.version })).body.code).toBe('second_person_required');
    expect((await w.desk.post(url(w, `sales/${d.id}/void`), { version: s.version })).status).toBe(403);
    ok(await w.owner.post(url(w, `sales/${d.id}/void`), { version: s.version }));
    expect(await sale(w, d.id)).toMatchObject({ state: 'void', number: s.number, totals: { due: 0 } });
    expect((await sql('SELECT SUM(qty) AS q FROM stock_levels WHERE product_id = ?', serum))[0].q).toBe(before + 2);
    expect(await booksBalance()).toBe(true);
  });
});

describe('TBL-065 shared work', () => {
  it('splits exactly and keeps the old rate on sales that are already posted', async () => {
    const v = await doneVisit(w, start('10:00', 3));
    const s = ok(await w.manager.post(url(w, 'sales'), { visitId: v.id }));
    const now1 = await sale(w, s.id);
    const splits = {
      [now1.lines[0].key]: [
        { staffId: w.staff.rani, weight: 1 },
        { staffId: w.staff.mira, weight: 2 },
      ],
    };
    expect((await w.desk.put(url(w, `sales/${s.id}/cart`), { ...cart({ splits }), version: now1.version })).body.code).toBe('split_needs_manager');
    const d = ok(
      await w.manager.put(url(w, `sales/${s.id}/cart`), {
        ...cart({ splits, lines: [product(serum)], discounts: [{ id: 'a', lineKey: null, type: 'fixed', value: 33_333, reason: 'Bulat' }] }),
        version: now1.version,
      }),
    );
    await issue(w, d, w.manager);
    const lines = await sql('SELECT amount, discount, tax, earned, service_charge FROM invoice_lines WHERE invoice_id = ?', d.id);
    expect(lines.reduce((a, l) => a + l.earned + l.tax + l.service_charge, 0)).toBe(d.totals.total);
    expect(lines.reduce((a, l) => a + l.discount, 0)).toBe(33_333);
    const earned = () =>
      sql("SELECT amount, rate_bps, basis FROM earnings WHERE kind = 'commission' AND invoice_line_id IN (SELECT id FROM invoice_lines WHERE invoice_id = ?) ORDER BY id", d.id);
    const before = await earned();
    expect(before.reduce((a, e) => a + e.amount, 0)).toBe(Math.round((lines[0].earned * 3000) / 10_000));
    await rate(w, 5000);
    expect(await earned()).toEqual(before);
    await expect(sql('UPDATE commission_rules SET rate_bps = 1')).rejects.toThrow('version_immutable');
    await payCash(w, d.id);
  });
});

it('TBL-094 the day sheet knows which visits are paid in full, and the calendar is not asked', async () => {
  const visits: { id: string }[] = [];
  for (const hour of ['09:00', '12:00', '15:00']) visits.push(await doneVisit(w, start(hour, 6), [pick(w.service.cut, w.staff.mira)]));
  const [full, part] = visits.map((v) => v.id);
  for (const [id, amount] of [[full], [part, 50_000]] as [string, number?][]) {
    const bill = await issue(w, await draft(w, {}, id));
    await payCash(w, bill.id, amount);
  }
  const path = url(w, `calendar?from=${start('00:00', 6)}&to=${start('00:00', 7)}`);
  expect(ok(await w.desk.get(`${path}&paid=1`)).paid).toEqual([full]);
  expect(ok(await w.desk.get(path))).not.toHaveProperty('paid');
});
