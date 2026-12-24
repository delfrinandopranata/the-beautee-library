import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, nextDay, openDay, pass, work } from './care-helpers.ts';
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
  payWith,
  prepaid,
  product,
  rate,
  retail,
  sale,
  sold,
  storedValue,
  url,
} from './finance-helpers.ts';
import { at, bookOnline, day, guest, key, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
let ubud: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  openDay();
  // Only colour for long hair (350,000) is above the threshold and asks for a deposit.
  w = await world({ depositBps: 5000, depositThreshold: 340_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  await storedValue(w, true);
  await openDrawer(w, 1_000_000);
  serum = await retail(w, 50_000, 60);
  ubud = await member('ubud', [{ role: 'stock', branchId: w.other }]);
});
const events = (visitId: string, kind: string) => sql('SELECT tender_id, amount FROM deposit_events WHERE visit_id = ? AND kind = ? ORDER BY at, id', visitId, kind);
const refundable = async (id: string) => ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
/** Ask for all of the first line back through the only payment and let another person approve it. */
async function approvedRefund(saleId: string, amount: number): Promise<string> {
  const r = await refundable(saleId);
  const body = { lines: [{ lineId: r.lines[0].id, amount }], parts: [{ tenderId: r.payments[0].id, amount }], tip: 0, restock: [], reason: 'Tidak cocok' };
  const [id] = ok(await w.desk.post(url(w, `sales/${saleId}/refunds`), body)).ids;
  ok(await w.manager.post(url(w, `refunds/${id}/decide`), { approve: true }));
  return id;
}

describe('commission and statements', () => {
  it('pays the rate of the person for the item, then of the person, then of the item, then of the outlet (TBL-067)', async () => {
    // The widest rule is written last, so the newest one cannot win by its age.
    await rate(w, 4000, { staffId: w.staff.rani, refId: w.service.colour });
    await rate(w, 3000, { staffId: w.staff.rani });
    await rate(w, 2000, { refId: w.service.colour });
    await rate(w, 1000);
    const paid = async (n: number, selections: object[]) => {
      const v = await doneVisit(w, at(n, '10:00'), selections);
      const d = await draft(w, {}, v.id);
      await issue(w, d);
      await payCash(w, d.id);
      return sql(
        "SELECT l.ref_id AS item, e.staff_id AS staff, e.rate_bps AS rate, e.amount FROM earnings e JOIN invoice_lines l ON l.id = e.invoice_line_id WHERE l.invoice_id = ? AND e.kind = 'commission' ORDER BY e.amount DESC",
        d.id,
      );
    };
    expect(await paid(1, [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.mira)])).toEqual([
      { item: w.service.colour, staff: w.staff.rani, rate: 4000, amount: 120_000 },
      { item: w.service.cut, staff: w.staff.mira, rate: 1000, amount: 18_000 },
    ]);
    expect(await paid(2, [pick(w.service.colour, w.staff.mira), pick(w.service.cut, w.staff.rani)])).toEqual([
      { item: w.service.colour, staff: w.staff.mira, rate: 2000, amount: 60_000 },
      { item: w.service.cut, staff: w.staff.rani, rate: 3000, amount: 54_000 },
    ]);
  });

  it('shows the approved working minutes on the statement, without the break, and keeps them once locked (TBL-078)', async () => {
    const date = day(0);
    const tips = [w.staff.rani, w.staff.mira].map((staffId) => ({ staffId, amount: 10_000 }));
    await sold(w, { lines: [product(serum)], tips });
    const clock = async (kind: string) => ok(await w.rani.post(url(w, 'clock'), { kind }));
    await clock('in');
    pass(240);
    await clock('break_start');
    pass(30);
    await clock('break_end');
    pass(60);
    await clock('out');
    const period = ok(await w.finance.post(url(w, 'payouts'), { dateFrom: date, dateTo: date })).id;
    await nextDay();
    const minutes = async () => Object.fromEntries(ok(await w.finance.get(url(w, `payouts/${period}`))).statements.map((s: any) => [s.staffId, s.minutes]));
    // Hours nobody approved yet stay unknown.
    expect(await minutes()).toEqual({ [w.staff.rani]: null, [w.staff.mira]: null });
    ok(await w.manager.post(url(w, 'timesheets'), { staffId: w.staff.rani, from: date, to: date, overtime: false, expected: 300 }));
    expect(await minutes()).toEqual({ [w.staff.rani]: 300, [w.staff.mira]: null });
    ok(await w.finance.post(url(w, `payouts/${period}/lock`)));
    expect(await minutes()).toEqual({ [w.staff.rani]: 300, [w.staff.mira]: null });
    const [mine] = ok(await w.rani.get(url(w, 'my-earnings'))).statements;
    expect(mine.minutes).toBe(300);
    expect(ok(await w.rani.get(url(w, `payouts/${period}/statements/${mine.id}`))).minutes).toBe(300);
    expect((await w.mira.get(url(w, `payouts/${period}/statements/${mine.id}`))).status).toBe(403);
    await expect(sql('UPDATE payout_statements SET minutes_worked = 1 WHERE id = ?', mine.id)).rejects.toThrow('period_locked');
  });
});

describe('stock through a whole treatment', () => {
  const backbar = async (sku: string) =>
    ok(await w.stock.post('/v1/stock/products', { sku, barcode: '', name: sku, kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null })).id as string;
  const usable = async (c: typeof ubud, id: string, branch = w.branch) => ok(await c.get(url(w, 'stock/products', branch))).products.find((p: any) => p.id === id).usable as number;
  const moves = (id: string) => sql('SELECT branch_id AS branch, kind, qty FROM stock_moves WHERE product_id = ? ORDER BY qty DESC', id);
  /** Everything through the practitioner's own screens: arrival, stages and completion. */
  const treat = async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    await begin(w, w.rani, v);
    await finish(w.rani, v);
    await drain();
    return v;
  };

  it('receives one bottle of 1 L on an order, uses 35 mL and leaves 965 mL here and nothing in the other outlet (TBL-071)', async () => {
    const tint = await backbar('TINT');
    const supplierId = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).id;
    const order = ok(await w.stock.post(url(w, 'stock/orders'), { supplierId, lines: [{ productId: tint, qty: 1000, cost: 200_000 }] })).id;
    ok(await w.manager.post(url(w, `stock/orders/${order}/approve`), { version: 1 }));
    expect(await usable(w.stock, tint)).toBe(0);
    const lines = [{ productId: tint, qty: 1000, cost: 200_000, lotCode: 'T-1', expiresOn: day(300) }];
    expect(ok(await w.stock.post(url(w, `stock/orders/${order}/receive`), { reference: 'SJ-1', version: 2, lines })).state).toBe('received');
    expect(await usable(w.stock, tint)).toBe(1000);
    ok(await w.stock.post(`/v1/services/${w.service.colour}/recipes`, { basedOn: 0, lines: [{ productId: tint, qty: 35, stageKind: 'hands_on' }] }));
    await treat();
    expect(await usable(w.stock, tint)).toBe(965);
    expect(await usable(ubud, tint, w.other)).toBe(0);
    expect(await moves(tint)).toEqual([
      { branch: w.branch, kind: 'receive', qty: 1000 },
      { branch: w.branch, kind: 'consume', qty: -35 },
    ]);
  });

  it('uses one dose when completion is repeated, and a paid treatment that is refunded puts nothing back (TBL-072)', async () => {
    await nextDay();
    const gloss = await backbar('GLOSS');
    ok(await w.manager.post(url(w, `stock/products/${gloss}/opening`), { lotCode: 'G-1', qty: 1000, cost: 100_000 }));
    ok(await w.stock.post(`/v1/services/${w.service.colour}/recipes`, { basedOn: 1, lines: [{ productId: gloss, qty: 50, stageKind: 'hands_on' }] }));
    const v = await treat();
    expect((await w.rani.post(`${v.care}/complete`, { version: (await work(w.rani, v)).version })).status).toBe(409);
    expect(await sql("UPDATE outbox SET state = 'pending', due_at = 0, attempts = 0 WHERE topic = 'visit.completed' AND payload LIKE ? RETURNING topic", `%${v.id}%`)).toHaveLength(
      1,
    );
    await drain();
    expect(await usable(w.stock, gloss)).toBe(950);

    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await payWith(w, d.id, 'card', 'APPR-72');
    const r = await refundable(d.id);
    const line = r.lines[0].id;
    const whole = { lines: [{ lineId: line, amount: 300_000 }], parts: [{ tenderId: r.payments[0].id, amount: 300_000 }], tip: 0, reason: 'Keluhan' };
    expect((await w.desk.post(url(w, `sales/${d.id}/refunds`), { ...whole, restock: [{ lineId: line, qty: 1 }] })).body.code).toBe('restock_unknown');
    const refund = await approvedRefund(d.id, 300_000);
    ok(await w.desk.post(url(w, `refunds/${refund}/payout`), { sent: true, reference: 'APPR-72R' }));
    await drain();
    expect((await sale(w, d.id)).totals.refunded).toBe(300_000);
    expect(await usable(w.stock, gloss)).toBe(950);
    expect((await moves(gloss)).map((m) => m.qty)).toEqual([1000, -50]);
  });
});

describe('payments that did not work out', () => {
  it('leaves a sale unpaid when a pending payment is cancelled, and takes the next payment once (TBL-066)', async () => {
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const t = ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'qris', amount: 50_000, version: (await sale(w, d.id)).version })).id;
    const clearing = await balance(w, '1100');
    const path = url(w, `sales/${d.id}/tenders/${t}`);
    expect((await w.rani.post(`${path}/cancel`)).status).toBe(403);
    const tries = await Promise.all([1, 2].map(() => w.desk.post(`${path}/cancel`)));
    expect(tries.map((r) => r.status).sort()).toEqual([200, 409]);
    const s = await sale(w, d.id);
    expect([s.state, s.totals.due]).toEqual(['issued', 50_000]);
    expect((await w.desk.post(`${path}/verify`, { reference: 'QR-LATE', amount: 50_000, seenInMerchantRecord: true, version: s.version })).body.code).toBe('invalid_transition');
    expect(await balance(w, '1100')).toBe(clearing);
    await payWith(w, d.id, 'qris', 'QR-SECOND');
    expect((await sale(w, d.id)).totals.due).toBe(0);
    expect((await balance(w, '1100')) - clearing).toBe(50_000);
  });

  it('gives nothing back and reverses nothing when sending a refund failed, and frees the money for one new refund (TBL-066)', async () => {
    const v = await doneVisit(w, at(3, '10:00'));
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await payWith(w, d.id, 'transfer', 'BCA-66');
    const reversed = () =>
      sql("SELECT e.amount FROM earnings e JOIN invoice_lines l ON l.id = e.invoice_line_id WHERE l.invoice_id = ? AND e.kind = 'commission_reversal'", d.id).then((x) =>
        x.map((e) => e.amount),
      );
    const revenue = await balance(w, '4000');
    const first = await approvedRefund(d.id, 300_000);
    expect((await refundable(d.id)).payments).toEqual([]);
    expect(ok(await w.desk.post(url(w, `refunds/${first}/payout`), { sent: false })).state).toBe('failed');
    expect((await w.desk.post(url(w, `refunds/${first}/payout`), { sent: true, reference: 'OUT-66' })).body.code).toBe('invalid_transition');
    expect(await reversed()).toEqual([]);
    expect(await balance(w, '4000')).toBe(revenue);
    expect((await sale(w, d.id)).totals.refunded).toBe(0);
    expect((await refundable(d.id)).payments[0].refundable).toBe(300_000);

    const second = await approvedRefund(d.id, 300_000);
    ok(await w.desk.post(url(w, `refunds/${second}/payout`), { sent: true, reference: 'OUT-66' }));
    expect(await reversed()).toEqual([-120_000]);
    expect((await balance(w, '4000')) - revenue).toBe(300_000);
    expect((await sale(w, d.id)).totals.refunded).toBe(300_000);
    expect(await booksBalance()).toBe(true);
  });

  it('holds a disputed deposit back from the bill, and applies it once the dispute is closed (TBL-062)', async () => {
    const c = await guest();
    const id = ok(await bookOnline(w, c, at(4, '10:00'), [pick(w.service.colour, w.staff.rani, [w.option.long ?? ''])])).visitId as string;
    const seen = { visitId: id, channel: 'transfer', amount: 175_000, reference: 'BCA-62', seenInMerchantRecord: true };
    expect(ok(await w.desk.post(url(w, 'deposits/verify'), seen)).outcome).toBe('confirmed');
    const [{ id: tender }] = await sql('SELECT id FROM tenders WHERE visit_id = ?', id);
    const dispute = (open: boolean, by = w.manager) => by.post(url(w, `tenders/${tender}/dispute`), { open, note: 'Bank meminta bukti' });
    const listed = async () => ok(await w.desk.get(url(w, 'deposits'))).disputed.map((x: any) => x.id);
    expect((await dispute(true, w.desk)).status).toBe(403);
    expect((await dispute(false)).body.code).toBe('invalid_transition');
    expect(ok(await dispute(true)).state).toBe('disputed');
    expect((await dispute(true)).body.code).toBe('invalid_transition');
    expect(await events(id, 'disputed')).toEqual([{ tender_id: tender, amount: 175_000 }]);
    expect(await listed()).toEqual([tender]);
    await complete(id);
    const d = await draft(w, {}, id);
    expect(d.totals).toMatchObject({ total: 350_000, due: 350_000 });

    expect(ok(await dispute(false)).state).toBe('verified');
    expect(await listed()).toEqual([]);
    expect((await events(id, 'verified')).map((e) => e.amount)).toEqual([175_000, 175_000]);
    expect((await issue(w, await sale(w, d.id))).due).toBe(175_000);
    expect(await events(id, 'applied')).toEqual([{ tender_id: tender, amount: 175_000 }]);
    expect((await payCash(w, d.id)).due).toBe(0);
    expect(await booksBalance()).toBe(true);
  });
});

describe('pausing prepaid value', () => {
  it('stops the member price and renewal while a membership is frozen, and adds the frozen time when it resumes (TBL-070)', async () => {
    const v = await doneVisit(w, at(5, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', v.id))[0].client_id;
    const terms = { price: 300_000, periodDays: 30, serviceDiscountBps: 1000, termsId: 'Berlaku 30 hari.', termsEn: 'Valid for 30 days.' };
    const plan = ok(await w.manager.post('/v1/plans', { kind: 'membership', nameId: 'Anggota', nameEn: 'Member', ...terms })).id;
    ok(await w.manager.post(`/v1/plans/${plan}/state`, { kind: 'membership', state: 'active' }));
    await sold(w, { clientId, lines: [prepaid('membership', plan)] });
    const live = async () => (await sql('SELECT id, state, ends_at, version FROM memberships WHERE client_id = ?', clientId))[0];
    const before = await live();
    const set = (action: string, version: number, by = w.manager) => by.post(url(w, `memberships/${before.id}/state`), { action, reason: 'Cuti', version });
    const d = await draft(w, {}, v.id);
    expect(d.totals.total).toBe(162_000);
    // A renewal billed before the pause cannot be paid during it, and a new one is not even issued.
    const renewal = await draft(w, { clientId, lines: [prepaid('membership', plan)] });
    const bill = { version: renewal.version, total: renewal.totals.total };
    ok(await w.desk.post(url(w, `sales/${renewal.id}/issue`), bill));
    expect((await set('freeze', before.version, w.desk)).status).toBe(403);
    ok(await set('freeze', before.version));
    expect((await sale(w, d.id)).totals.total).toBe(180_000);
    const version = (await sale(w, renewal.id)).version;
    expect((await w.desk.post(url(w, `sales/${renewal.id}/tenders`), { method: 'cash', amount: 300_000, given: 300_000, version })).body.code).toBe('membership_frozen');
    const later = await draft(w, { clientId, lines: [prepaid('membership', plan)] });
    expect(later.blockers).toEqual(['membership_frozen']);
    const refused = await w.desk.post(url(w, `sales/${later.id}/issue`), { version: later.version, total: later.totals.total });
    expect([refused.status, refused.body.code]).toEqual([409, 'membership_frozen']);
    expect(await sale(w, later.id)).toMatchObject({ state: 'draft' });
    pass(90);
    expect((await set('unfreeze', before.version)).body.code).toBe('stale_version');
    ok(await set('unfreeze', before.version + 1));
    expect(await live()).toMatchObject({ state: 'active', ends_at: before.ends_at + 5400 });
    expect((await sale(w, d.id)).totals.total).toBe(162_000);
    ok(await w.desk.post(url(w, `sales/${later.id}/issue`), { version: later.version, total: later.totals.total }));
  });

  it('refuses a frozen gift balance, keeps its value and takes it again once released (TBL-070)', async () => {
    const g = await draft(w, { lines: [gift(100_000)] });
    await issue(w, g);
    const { code } = (await payCash(w, g.id)).gifts[0];
    const [{ id }] = await sql("SELECT id FROM credit_accounts WHERE kind = 'gift'");
    const set = (action: string, by = w.manager) => by.post(url(w, `credits/${id}/state`), { action, reason: 'Kode hilang' });
    const left = async () => ok(await w.manager.get(url(w, 'stored-value'))).credits.find((c: any) => c.id === id);
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const pay = async () => w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount: 50_000, code, version: (await sale(w, d.id)).version });
    expect((await set('freeze', w.desk)).status).toBe(403);
    ok(await set('freeze'));
    expect((await set('freeze')).body.code).toBe('invalid_transition');
    expect((await pay()).status).toBe(409);
    expect(await left()).toMatchObject({ state: 'frozen', balance: 100_000 });
    ok(await set('unfreeze'));
    ok(await pay());
    expect(await left()).toMatchObject({ state: 'active', balance: 50_000 });
    expect((await sale(w, d.id)).totals.due).toBe(0);
    const { credit } = ok(await w.manager.get(url(w, 'stored-value'))).totals;
    expect([credit.owed, credit.ledger]).toEqual([50_000, 50_000]);
  });
});

describe('equipment out of use', () => {
  it('refuses a client hold on a time offered before the unit went offline, and lists the booking that needs a decision (TBL-075)', async () => {
    const affected = await booked(w, at(8, '09:00'), [pick(w.service.colour, w.staff.rani)]);
    const c = await guest();
    const { quote, slots } = ok(await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.colour)], date: day(8) }));
    const offer = slots.find((s: any) => s.start === at(8, '14:00')).offerId;
    const hold = () => c.post('/v1/holds', { branchId: w.branch, quoteId: quote.id, offerId: offer }, key());
    const log = (body: object) => w.manager.post(url(w, `equipment/${w.unit.basin}/logs`), body);
    const out = ok(await log({ kind: 'fault', note: 'Saluran tersumbat' }));
    expect(out.affected.map((v: any) => v.id)).toEqual([affected.id]);
    expect((await hold()).body.code).toBe('slot_unavailable');
    expect(await sql("SELECT id FROM visits WHERE state = 'held' AND starts = ?", at(8, '14:00'))).toEqual([]);
    expect(ok(await w.desk.get(url(w, 'interventions'))).items.map((i: any) => i.visitId)).toEqual([affected.id]);
    ok(await log({ kind: 'repair', note: 'Bersih', backInUse: true }));
    expect((await hold()).status).toBe(201);
  });
});
