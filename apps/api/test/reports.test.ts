import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { configure, doneVisit, draft, issue, openDrawer, payWith, product, rate, retail } from './finance-helpers.ts';
import { at, bookDesk, type Client, day, member, now, pick, sql, type World, world } from './helpers.ts';
import { drain, ok, paidVisit, past, url } from './insight-helpers.ts';

let w: World;
let serum: string;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  await configure(w, { taxBps: 1100, taxInclusive: true });
  serum = await retail(w);
  await rate(w, 3000);
});
const overview = async (c: Client = w.owner, from = day(-1), to = day(1)) => ok(await c.get(url(w, `reports/overview?from=${from}&to=${to}`)));
const records = async (kind: string, c: Client = w.owner, from = day(-1), to = day(1)) => ok(await c.get(url(w, `reports/records?kind=${kind}&from=${from}&to=${to}`)));
const ledger = async (accounts: string[]) =>
  (
    await sql(
      `SELECT COALESCE(SUM(e.credit - e.debit),0) AS n FROM entries e JOIN journals j ON j.id = e.journal_id WHERE j.branch_id = ? AND e.account IN (${accounts.map((a) => `'${a}'`).join()})`,
      w.branch,
    )
  )[0].n as number;

describe('TBL-086 owner overview', () => {
  let saleId = '';
  beforeAll(async () => {
    const v = await paidVisit(w, at(2, '10:00'), undefined, { lines: [product(serum, 2)], tips: [{ staffId: w.staff.rani, amount: 20_000 }] });
    saleId = v.saleId;
    await paidVisit(w, at(2, '14:00'));
    await drain();
  });

  it('matches the ledger of the same outlet and period, without tax and tips', async () => {
    const o = await overview();
    expect(o.current.net).toBe(await ledger(['4000', '4100']));
    expect(o.current.retail).toBe(await ledger(['4100']));
    // 700.000 of prices that include 11% tax, and a tip that belongs to the stylist.
    expect(o.current.net).toBe((await sql('SELECT SUM(earned) AS n FROM invoices'))[0].n);
    expect(o.current.net).toBeLessThan(700_000);
    expect(o.current.received).toBe(720_000);
    expect(o.current.tickets).toBe(2);
    expect(o.current.averageTicket).toBe(Math.round(o.current.net / 2));
    expect(o.current.costs.result).toBe(
      (await sql("SELECT SUM(e.credit - e.debit) AS n FROM entries e JOIN accounts a ON a.code = e.account WHERE a.type IN ('revenue','expense')"))[0].n,
    );
    expect(o.previous.net).toBe(0);
    expect(o.previous.averageTicket).toBeNull();
    expect(o.previousRange).toEqual({ from: day(-4), to: day(-2) });
  });

  it('opens records that add up to each figure', async () => {
    const o = await overview();
    const pairs: [string, number][] = [
      ['net', o.current.net],
      ['service', o.current.service],
      ['retail', o.current.retail],
      ['commission', o.current.costs.commission],
      ['goods', o.current.costs.goods],
      ['result', o.current.costs.result],
      ['received', o.current.received],
      ['outstanding', o.outstanding.amount],
      ['deposits', o.depositsHeld],
    ];
    for (const [kind, amount] of pairs) {
      const r = await records(kind);
      expect([kind, r.amount ?? 0]).toEqual([kind, amount]);
      expect([kind, r.items.reduce((a: number, i: any) => a + i.amount, 0)]).toEqual([kind, amount]);
    }
    expect((await records('bookings', w.owner, day(0), day(3))).count).toBe((await overview(w.owner, day(0), day(3))).current.bookings);
  });

  it('subtracts a refund on the day of the credit note', async () => {
    const before = await overview();
    const [line] = await sql("SELECT id FROM invoice_lines WHERE invoice_id = ? AND kind = 'product'", saleId);
    const [tender] = await sql('SELECT id FROM tenders WHERE invoice_id = ?', saleId);
    const r = ok(
      await w.desk.post(url(w, `sales/${saleId}/refunds`), {
        lines: [{ lineId: line.id, amount: 50_000 }],
        tip: 0,
        parts: [{ tenderId: tender.id, amount: 50_000 }],
        restock: [],
        reason: 'Rusak',
      }),
    );
    ok(await w.manager.post(url(w, `refunds/${r.ids[0]}/decide`), { approve: true }));
    await drain();
    const after = await overview();
    const [{ earned }] = await sql('SELECT earned FROM refunds');
    expect(before.current.net - after.current.net).toBe(earned);
    expect(after.current.net).toBe(await ledger(['4000', '4100']));
    expect(after.current.returned).toBe(50_000);
    expect((await records('net')).items.some((i: any) => i.amount === -earned)).toBe(true);
  });

  it('labels unfinished data with a cutoff', async () => {
    const closed = await overview(w.owner, day(-3), day(-1));
    expect(closed).toMatchObject({ complete: true, running: false });
    expect(await overview()).toMatchObject({ complete: false, running: true });
    const v = await past(w, 1, { name: 'Belum ditagih' });
    await sql(
      "INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id, created_at) VALUES ('evt_wait', 'invoice.paid', ?, '{}', 'wait', ?, 'r', ?)",
      w.branch,
      now() + 9999,
      now() - 500,
    );
    const o = await overview(w.owner, day(-3), day(-1));
    expect(o.complete).toBe(false);
    expect(o.cutoff).toBe(now() - 500);
    expect(o.waiting).toMatchObject({ unbilled: 1, events: 1 });
    expect((await records('unbilled', w.owner, day(-3), day(-1))).items.map((i: any) => i.visitId)).toEqual([v.id]);
    await sql("DELETE FROM outbox WHERE id = 'evt_wait'");
  });

  it('keeps confirmed quotes apart from estimates and lists what needs attention', async () => {
    const o = await overview();
    const [sum] = await sql("SELECT COUNT(*) AS n, COALESCE(SUM(quote_total),0) AS total FROM visits WHERE state = 'confirmed' AND starts > ?", now());
    expect(o.future.visits).toBe(sum.n);
    expect(o.future.agreed + o.future.estimateLow).toBe(sum.total);
    const items = ok(await w.manager.get(url(w, 'reports/attention'))).items as any[];
    expect(items.map((i) => i.kind)).toContain('unbilled');
    const finance = ok(await w.finance.get(url(w, 'reports/attention'))).items as any[];
    expect(finance.map((i) => i.kind)).not.toContain('cases');
  });

  it('hides costs from managers and everything from other roles and outlets', async () => {
    expect((await overview(w.manager)).current.costs).toBeNull();
    expect((await w.manager.get(url(w, `reports/records?kind=result&from=${day(0)}&to=${day(0)}`))).status).toBe(403);
    for (const c of [w.desk, w.rani, w.stock]) expect((await c.get(url(w, `reports/overview?from=${day(0)}&to=${day(0)}`))).status).toBe(403);
    expect((await w.manager.get(url(w, `reports/overview?from=${day(0)}&to=${day(0)}`, w.other))).status).toBe(403);
    expect((await w.owner.get(url(w, `reports/overview?from=${day(0)}&to=${day(400)}`))).body.code).toBe('range_too_long');
  });
});

describe('TBL-089 margin', () => {
  it('shows an unknown cost as unknown, and a later price change leaves the past alone', async () => {
    const get = async () => ok(await w.owner.get(url(w, `reports/margin?from=${day(-1)}&to=${day(1)}`)));
    const colour = (m: any) => m.items.find((i: any) => i.id === w.service.colour);
    const first = await get();
    expect(colour(first)).toMatchObject({ cost: null, contribution: null });
    expect(first.total.contribution).toBeNull();
    // Product use as the stock area writes it down when a stage is finished.
    const [lot] = await sql('SELECT id FROM lots WHERE product_id = ?', serum);
    for (const i of await sql('SELECT i.id, i.visit_id FROM visit_items i JOIN invoices n ON n.visit_id = i.visit_id')) {
      await sql(
        "INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, hands_on, staff_id, state) VALUES (?, ?, ?, ?, 0, 'hands_on', 'x', 'x', 30, 1, ?, 'complete')",
        `vs_${i.id}`,
        i.visit_id,
        w.branch,
        i.id,
        w.staff.rani,
      );
      await sql(
        'INSERT INTO consumptions (id, stage_id, visit_id, branch_id, service_id, product_id, lot_id, expected, actual, cost, at) VALUES (?, ?, ?, ?, ?, ?, ?, 10, 12, 15000, ?)',
        `cs_${i.id}`,
        `vs_${i.id}`,
        i.visit_id,
        w.branch,
        w.service.colour,
        serum,
        lot.id,
        now(),
      );
      await sql("INSERT INTO usage_sheets (item_id, visit_id, branch_id, state, actor, at) VALUES (?, ?, ?, 'recorded', 'x', ?)", i.id, i.visit_id, w.branch, now());
    }
    const known = await get();
    const c = colour(known);
    expect(c.cost).toBe(30_000);
    expect(c.commission).toBe(
      (await sql("SELECT SUM(e.amount) AS n FROM earnings e JOIN invoice_lines l ON l.id = e.invoice_line_id WHERE l.kind = 'service' AND e.kind = 'commission'"))[0].n,
    );
    expect(c.contribution).toBe(c.net - 30_000 - c.commission - c.fees);
    expect(known.products[0]).toMatchObject({ expected: 20, actual: 24 });
    expect(known.staff[0]).toMatchObject({ id: w.staff.rani });
    await sql('UPDATE lots SET cost_per_1000 = cost_per_1000 * 9 WHERE product_id = ?', serum);
    await sql('UPDATE products SET price = 1 WHERE id = ?', serum);
    expect(colour(await get())).toEqual(c);
    await sql('UPDATE consumptions SET cost = NULL WHERE id = (SELECT MIN(id) FROM consumptions)');
    expect(colour(await get())).toMatchObject({ cost: null, missing: 1, contribution: null });
    expect((await w.manager.get(url(w, `reports/margin?from=${day(0)}&to=${day(0)}`))).status).toBe(403);
  });

  it('flags a card payment whose fee is not known yet, then splits the fee over the bill', async () => {
    const v = await doneVisit(w, at(3, '10:00'), [pick(w.service.cut, w.staff.mira)]);
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    const tender = await payWith(w, d.id, 'qris', 'QR-77');
    const cut = async () => ok(await w.owner.get(url(w, `reports/margin?from=${day(0)}&to=${day(0)}`))).items.find((i: any) => i.id === w.service.cut);
    expect(await cut()).toMatchObject({ feesWaiting: 1, fees: 0 });
    await sql(
      "INSERT INTO settlements (id, branch_id, provider, method, statement_id, date, gross, fee, net, created_by) VALUES ('stl', ?, 'x', 'qris', 'S1', ?, 180000, 1260, 178740, 'x')",
      w.branch,
      day(0),
    );
    await sql("INSERT INTO settlement_lines (id, settlement_id, reference, gross, fee, tender_id, state) VALUES ('sl', 'stl', 'QR-77', 180000, 1260, ?, 'matched')", tender);
    const after = await cut();
    expect(after.feesWaiting).toBe(0);
    expect(after.fees).toBe(Math.round((1260 * after.net) / 180_000));
  });
});

describe('TBL-090 custom reports', () => {
  const report = (extra: object = {}) => ({ dataset: 'sales', dimensions: ['item'], measures: ['net', 'sold'], from: day(-1), to: day(1), branchIds: [w.branch], ...extra });
  it('runs allowed groupings that add up to the ledger', async () => {
    const r = ok(await w.manager.ask('/v1/reports/custom', report()));
    expect(r.rows.reduce((a: number, x: any) => a + x.values[0], 0)).toBe(await ledger(['4000', '4100']));
    expect(r.branches[0]).toMatchObject({ currency: 'IDR', timeZone: 'Asia/Jakarta' });
    // Names follow the reader's language. The sums do not change with it.
    const en = ok(await w.manager.raw('POST', '/v1/reports/custom', report(), { 'X-Locale': 'en' }));
    expect(en.rows.map((x: any) => x.keys[0]).sort()).not.toEqual(r.rows.map((x: any) => x.keys[0]).sort());
    expect(en.rows.reduce((a: number, x: any) => a + x.values[0], 0)).toBe(r.rows.reduce((a: number, x: any) => a + x.values[0], 0));
    for (const bad of [{ dimensions: ['client'] }, { measures: ['net); DROP TABLE x'] }, { dimensions: ['constructor'] }, { dimensions: ['item', 'item'] }])
      expect((await w.manager.ask('/v1/reports/custom', report(bad))).status).toBe(422);
    const visits = ok(
      await w.manager.ask('/v1/reports/custom', report({ dataset: 'visits', dimensions: ['day', 'state'], measures: ['visits', 'minutes'], from: day(-3), to: day(9) })),
    );
    expect(visits.rows.every((x: any) => /^\d{4}-\d\d-\d\d$/.test(x.keys[0]))).toBe(true);
  });

  it('starts a list of names with the largest, keeps days in order, and remembers a period that follows the calendar', async () => {
    const values = async (extra: object) => ok(await w.manager.ask('/v1/reports/custom', report(extra))).rows as { keys: string[]; values: number[] }[];
    const items = (await values({})).map((x) => x.values[0] ?? 0);
    expect(items.length).toBeGreaterThan(1);
    expect(items).toEqual([...items].sort((a, b) => b - a));
    const days = (await values({ dimensions: ['day'], from: day(-30) })).map((x) => x.keys[0]);
    expect(days).toEqual([...days].sort());

    const saved = ok(await w.manager.post('/v1/reports/saved', { name: 'Bulan ini', definition: report(), period: 'month' }));
    const mine = async () => ok(await w.manager.get('/v1/reports/saved')).items[0].definition;
    expect(await mine()).toEqual({ ...report(), period: 'month' });
    ok(await w.manager.put(`/v1/reports/saved/${saved.id}`, { name: 'Bulan ini', definition: report(), version: 1 }));
    expect((await mine()).period).toBeNull();
    expect((await w.manager.post('/v1/reports/saved', { name: 'x', definition: report(), period: 'forever' })).status).toBe(422);
    ok(await w.manager.del(`/v1/reports/saved/${saved.id}`));
  });

  it('gives each person their part of the sales, and the parts add up to the whole', async () => {
    const run = async (extra: object) => ok(await w.manager.ask('/v1/reports/custom', report({ measures: ['net', 'tax', 'discount', 'sold'], ...extra }))).rows as any[];
    const sum = (rows: any[]) => [0, 1, 2].map((i) => rows.reduce((a, r) => a + r.values[i], 0));
    const net = async (name: string) => (await run({ dimensions: ['staff'] })).find((r) => r.keys[0] === name)?.values[0] ?? 0;
    const [rani, mira] = [await net('Rani'), await net('Mira')];
    // A price that does not divide by three.
    const cream = await retail(w, 101_000);
    const people = [
      { staffId: w.staff.rani, weight: 1 },
      { staffId: w.staff.mira, weight: 2 },
    ];
    await issue(w, await draft(w, { lines: [product(cream, 1, people)] }));
    const [{ earned }] = await sql('SELECT earned FROM invoice_lines WHERE ref_id = ?', cream);
    expect(earned % 3).not.toBe(0);
    expect((await net('Mira')) - mira).toBe(Math.floor((earned * 2) / 3));
    expect((await net('Rani')) - rani).toBe(earned - Math.floor((earned * 2) / 3));
    expect(sum(await run({ dimensions: ['staff'] }))).toEqual(sum(await run({})));
    expect(sum(await run({ dimensions: ['day', 'staff'] }))).toEqual(sum(await run({})));
  });

  it('cannot reach another outlet by changing the filter of a saved report', async () => {
    const saved = ok(await w.manager.post('/v1/reports/saved', { name: 'Penjualan', definition: report() }));
    const away = report({ branchIds: [w.other] });
    expect((await w.manager.put(`/v1/reports/saved/${saved.id}`, { name: 'Penjualan', definition: away, version: 1 })).status).toBe(403);
    expect((await w.manager.ask('/v1/reports/custom', report({ branchIds: [w.branch, w.other] }))).status).toBe(403);
    expect((await w.manager.ask('/v1/reports/custom/export', away)).status).toBe(403);
    // Even a definition changed behind the API is checked when it runs.
    await sql('UPDATE saved_reports SET definition = ? WHERE id = ?', JSON.stringify(away), saved.id);
    const mine = ok(await w.manager.get('/v1/reports/saved')).items[0];
    expect((await w.manager.ask('/v1/reports/custom', mine.definition)).status).toBe(403);
    // Reports belong to the person who saved them.
    expect(ok(await w.finance.get('/v1/reports/saved')).items).toEqual([]);
    expect((await w.finance.put(`/v1/reports/saved/${saved.id}`, { name: 'x', definition: report(), version: 1 })).status).toBe(404);
    ok(await w.manager.put(`/v1/reports/saved/${saved.id}`, { name: 'Baru', definition: report(), version: 1 }));
    expect((await w.manager.put(`/v1/reports/saved/${saved.id}`, { name: 'Baru', definition: report(), version: 1 })).body.code).toBe('stale_version');
    ok(await w.manager.del(`/v1/reports/saved/${saved.id}`));
    // Figures keep their own permission.
    expect((await w.manager.ask('/v1/reports/custom', report({ dataset: 'products', dimensions: ['item'], measures: ['cost'] }))).status).toBe(403);
  });

  it('exports text that a spreadsheet cannot run, with currency and time zone, and records the download', async () => {
    await sql('UPDATE visit_items SET title_id = \'=HYPERLINK("http://x")\' WHERE visit_id IN (SELECT id FROM visits WHERE starts > ?)', at(5, '00:00'));
    ok(await bookDesk(w, at(6, '10:00'), [pick(w.service.cut)]));
    await sql('UPDATE visit_items SET title_id = \'=HYPERLINK("http://x")\' WHERE visit_id IN (SELECT id FROM visits WHERE starts > ?)', at(5, '00:00'));
    const r = ok(await w.manager.ask('/v1/reports/custom/export', report({ dataset: 'visits', measures: ['visits'], from: day(5), to: day(9) })));
    expect(r.csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(r.csv).not.toMatch(/(^|,|\n)"?=/);
    expect(r.csv).toContain('IDR,Asia/Jakarta');
    const [log] = await sql("SELECT actor, branch_id, detail FROM audit WHERE action = 'report.export'");
    expect(log).toMatchObject({ actor: 'staff:usr_manager', branch_id: w.branch });
    expect(JSON.parse(log.detail).rows).toBe(1);
  });

  it('groups by the local day of the outlet', async () => {
    const ubud = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    const b = ok(await bookDesk(w, at(7, '09:00'), [pick(w.service.cut)]));
    await sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', at(8, '00:30'), at(8, '01:30'), b.visitId);
    const r = ok(await w.manager.ask('/v1/reports/custom', report({ dataset: 'visits', dimensions: ['day'], measures: ['visits'], from: day(8), to: day(8) })));
    expect(r.rows).toEqual([{ branchId: w.branch, keys: [day(8)], values: [1] }]);
    expect((await ubud.ask('/v1/reports/custom', report())).status).toBe(403);
  });
});
