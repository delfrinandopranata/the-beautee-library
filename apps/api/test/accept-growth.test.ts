import { weekday } from '@tbl/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { sendDue } from '../src/modules/crm/outreach.ts';
import { begin, booked, finish, openDay, pass } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { cart, complete, doneVisit, draft, openDrawer, prepaid, product, retail, sold } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, type Client, contact, day, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';
import { drain, feature, ok, paidVisit, past, refusal, system, tick, url } from './insight-helpers.ts';

let w: World;
let serum: string;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  await feature(w, 'marketing');
  await feature(w, 'stored_value');
  serum = await retail(w);
});
const agree = async (clientId: string) => ok(await w.desk.post(url(w, `clients/${clientId}/marketing`), { granted: true, how: 'in_person' }));
const report = async (name: string, from: number, to: number, c: Client = w.owner, branch = w.branch) =>
  ok(await c.get(url(w, `reports/${name}${name.includes('?') ? '&' : '?'}from=${day(from)}&to=${day(to)}`, branch)));
const segment = { seenWithin: null, notSeenFor: null, minVisits: 1, serviceId: null, tag: '' };
async function campaign(tag: string, minGapDays: number, sendAt: number | null = null) {
  const audience = { kind: 'offer', segment: { ...segment, tag }, minGapDays };
  const c = ok(await w.manager.post(url(w, 'campaigns'), { ...audience, name: `Kampanye ${tag}`, messageId: 'Ada penawaran.', messageEn: 'An offer.', promotionId: null, sendAt }));
  const seen = ok(await w.manager.ask(url(w, 'campaigns/audience'), audience));
  return { id: c.id as string, seen, approve: async () => ok(await w.manager.post(url(w, `campaigns/${c.id}/approve`), { version: 1, seenAudience: seen.willReceive })) };
}

describe('client directory', () => {
  it('finds clients who are due, lapsed or new, and shows when each should come back (TBL-081)', async () => {
    const fresh = await past(w, 5, { name: 'Arah Baru' });
    const notYet = await past(w, 27, { name: 'Arah Belum' });
    const due = await past(w, 29, { name: 'Arah Tiba' });
    // The colour asks for 42 days and the cut for 35. The earlier one counts.
    const lapsed = await past(w, 100, { name: 'Arah Lama', services: [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)] });
    const returning = await past(w, 100, { name: 'Arah Pesan' });
    const next = ok(await bookDesk(w, at(25, '15:00'), [pick(w.service.cut)], { clientId: returning.clientId, contact: undefined }));
    expect(next.visitId).toBeTruthy();
    const show = async (filter: string) => ok(await w.desk.ask(url(w, 'clients/search'), { q: 'Arah', show: filter })).items as any[];
    const names = async (filter: string) => (await show(filter)).map((c) => c.name);
    expect(await names('all')).toEqual(['Arah Baru', 'Arah Belum', 'Arah Lama', 'Arah Pesan', 'Arah Tiba']);
    expect(await names('due')).toEqual(['Arah Lama', 'Arah Tiba']);
    expect(await names('lapsed')).toEqual(['Arah Lama']);
    expect(await names('new')).toEqual(['Arah Baru', 'Arah Belum', 'Arah Tiba']);
    const all = await show('all');
    for (const [v, ago] of [
      [fresh, 5],
      [notYet, 27],
      [due, 29],
      [lapsed, 100],
    ] as const) {
      const back = at(-ago, '11:00') + 35 * 86_400;
      expect(all.find((c) => c.id === v.clientId)).toMatchObject({ last: at(-ago, '11:00'), due: back, next: null });
      expect(ok(await w.desk.get(url(w, `clients/${v.clientId}`))).rebookDue).toBe(back);
    }
    expect(all.find((c) => c.id === returning.clientId).next).toBe(at(25, '15:00'));
  });
});

describe('loyalty ledger', () => {
  it('refuses to change what a row of points says (TBL-082)', async () => {
    ok(await w.owner.post('/v1/loyalty', { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 }));
    const v = await paidVisit(w, at(2, '10:00'));
    await drain();
    const rows = () => sql('SELECT * FROM points WHERE client_id = ?', v.clientId);
    const before = await rows();
    expect(before).toMatchObject([{ kind: 'earn', amount: 30 }]);
    for (const change of ['amount = 900', "kind = 'reverse'", "source = 'x'", 'policy = \'{"x":1}\'', 'at = 1'])
      expect(await refusal(`UPDATE points SET ${change} WHERE client_id = ?`, v.clientId)).toContain('points_immutable');
    expect(await rows()).toEqual(before);
  });
});

describe('promotion rules at the till', () => {
  const publish = async (code: string, extra: object) => {
    const body = { code, nameId: code, nameEn: code, type: 'percent', value: 2000, cap: null, serviceIds: null, minSpend: 0, priority: 100, stackable: false };
    const limits = { weekdays: null, minuteFrom: null, minuteTo: null, startsAt: now() - 60, endsAt: now() + 86_400 * 60, maxUses: null, perClient: null };
    const p = ok(await w.manager.post(url(w, 'promotions'), { ...body, ...limits, ...extra }));
    ok(await w.manager.post(url(w, `promotions/${p.id}/state`), { to: 'active' }));
  };
  const issue = (d: any) => w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total });
  const cut = () => [pick(w.service.cut, w.staff.rani)];
  const refused = async (d: any, code: string, total = 180_000) => {
    expect([d.blockers, d.promo, d.totals.total]).toEqual([[code], null, total]);
    expect((await issue(d)).body.code).toBe(code);
  };

  it('takes an off-peak code only on its weekday and between its hours, by the time of the visit (TBL-083)', async () => {
    await publish('PAGI', { weekdays: [weekday(day(6))], minuteFrom: 600, minuteTo: 720 });
    const quiet = await draft(w, { promo: 'PAGI' }, (await doneVisit(w, at(6, '10:00'), cut())).id);
    await refused(await draft(w, { promo: 'PAGI' }, (await doneVisit(w, at(6, '12:00'), cut())).id), 'promo_other_time');
    await refused(await draft(w, { promo: 'PAGI' }, (await doneVisit(w, at(7, '10:00'), cut())).id), 'promo_other_time');
    expect([quiet.blockers, quiet.totals.total]).toEqual([[], 144_000]);
    expect((await issue(quiet)).status).toBe(200);
  });

  it('refuses a code that cannot be combined with another discount, and replaces the member price instead of adding to it (TBL-083)', async () => {
    await publish('SENDIRI', {});
    await publish('GABUNG', { stackable: true });
    const discounts = [{ id: 'd1', lineKey: null, type: 'fixed', value: 10_000, reason: 'Janji manajer' }];
    const v = await doneVisit(w, at(8, '10:00'), cut());
    const alone = await draft(w, { promo: 'SENDIRI', discounts }, v.id, w.manager);
    await refused(alone, 'promo_not_stackable', 170_000);
    const both = ok(await w.manager.put(url(w, `sales/${alone.id}/cart`), { ...cart({ promo: 'GABUNG', discounts }), version: alone.version }));
    expect([both.blockers, both.promo.code]).toEqual([[], 'GABUNG']);
    expect(both.totals.total).toBeLessThan(170_000);

    const m = await doneVisit(w, at(8, '14:00'), cut());
    const [{ client_id: clientId }] = await sql('SELECT client_id FROM visits WHERE id = ?', m.id);
    const plan = { kind: 'membership', nameId: 'Anggota', nameEn: 'Member', price: 300_000, periodDays: 30, serviceDiscountBps: 1000, termsId: 'Syarat.', termsEn: 'Terms.' };
    const id = ok(await w.manager.post('/v1/plans', plan)).id;
    ok(await w.manager.post(`/v1/plans/${id}/state`, { kind: 'membership', state: 'active' }));
    await sold(w, { clientId, lines: [prepaid('membership', id)] });
    const d = await draft(w, {}, m.id);
    expect(d.totals.total).toBe(162_000);
    const change = async (promo: string, version: number) => ok(await w.desk.put(url(w, `sales/${d.id}/cart`), { ...cart({ promo }), version }));
    const single = await change('SENDIRI', d.version);
    expect([single.blockers, single.totals.total]).toEqual([[], 144_000]);
    // 10% for the member first, then 20% of what is left.
    expect((await change('GABUNG', single.version)).totals.total).toBe(129_600);
  });

  it('stops at the number of times one client may use a code, while others still can (TBL-083)', async () => {
    await publish('SEKALI', { perClient: 1 });
    const first = await doneVisit(w, at(9, '10:00'), cut());
    const [{ client_id: clientId }] = await sql('SELECT client_id FROM visits WHERE id = ?', first.id);
    const again = await booked(w, at(9, '12:00'), cut(), { clientId, contact: undefined });
    await complete(again.id);
    const other = await doneVisit(w, at(9, '14:00'), cut());
    const [a, b] = [await draft(w, { promo: 'SEKALI' }, first.id), await draft(w, { promo: 'SEKALI' }, again.id)];
    expect([a.blockers, b.blockers]).toEqual([[], []]);
    expect((await issue(a)).status).toBe(200);
    // Prepared before the first use, so the limit is checked again when the bill is issued.
    expect((await issue(b)).body.code).toBe('promo_exhausted');
    expect((await issue(await draft(w, { promo: 'SEKALI' }, other.id))).status).toBe(200);
    expect(await sql("SELECT COUNT(*) AS n FROM promo_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.code = 'SEKALI' AND u.released_at IS NULL")).toEqual([{ n: 2 }]);
  });
});

describe('messages after a visit', () => {
  it('follows up a missed visit a day later, only for a client who agreed (TBL-084)', async () => {
    const s = ok(await w.manager.get(url(w, 'outreach/settings')));
    const rule = { kind: 'missed_visit', enabled: true, days: 1, messageId: 'Kami menunggu Anda.', messageEn: 'We missed you.' };
    ok(await w.manager.put(url(w, 'outreach/settings'), { version: s.version, quietFrom: 0, quietTo: 0, gapDays: 1, referral: s.referral, rules: [rule] }));
    const missed: { visitId: string; clientId: string }[] = [];
    for (const [name, staff] of [
      ['Setuju', w.staff.rani],
      ['Diam', w.staff.mira],
    ] as const) {
      const { visitId } = ok(await bookDesk(w, at(0, '11:00'), [pick(w.service.cut, staff)], { contact: contact(name) }));
      missed.push({ visitId, clientId: (await sql('SELECT client_id FROM visits WHERE id = ?', visitId))[0].client_id });
    }
    const [yes, no] = missed as [(typeof missed)[0], (typeof missed)[0]];
    await agree(yes.clientId);
    const close = async (visitId: string) =>
      w.desk.post(url(w, `visits/${visitId}/close`), { reason: 'no_show', version: (await sql('SELECT version FROM visits WHERE id = ?', visitId))[0].version });
    expect((await close(yes.visitId)).body.code).toBe('grace_period');
    pass(80);
    for (const m of missed) ok(await close(m.visitId));
    await drain();
    const closed = now();
    const rows = (id: string) => sql('SELECT kind, state, due_at FROM outreach WHERE visit_id = ?', id);
    expect(await rows(yes.visitId)).toEqual([{ kind: 'missed_visit', state: 'waiting', due_at: closed + 86_400 }]);
    expect(await rows(no.visitId)).toEqual([]);
    await sendDue(system(closed + 86_399));
    expect((await rows(yes.visitId))[0].state).toBe('waiting');
    await sendDue(system(closed + 86_401));
    expect((await rows(yes.visitId))[0].state).toBe('ready');
    const items = ok(await w.desk.get(url(w, 'outreach/by-hand'))).items as any[];
    expect(items.find((i) => i.clientId === yes.clientId).text).toContain('Kami menunggu Anda.');
  });

  it('leaves out a client who had a message within the chosen number of days (TBL-084)', async () => {
    const v = await past(w, 30, { name: 'Sering' });
    await agree(v.clientId);
    ok(await w.desk.put(url(w, `clients/${v.clientId}/tags`), { tags: ['sering'] }));
    const state = (id: string) => sql('SELECT state, reason FROM outreach WHERE campaign_id = ? AND client_id = ?', id, v.clientId);
    const first = await campaign('sering', 7);
    expect(first.seen).toMatchObject({ matching: 1, recent: 0, willReceive: 1 });
    const second = await campaign('sering', 7);
    const week = now() + 7 * 86_400 + 60;
    const later = await campaign('sering', 7, week);
    await later.approve();
    await first.approve();
    await second.approve();
    await tick();
    await tick();
    await tick();
    expect((await state(first.id))[0].state).toBe('ready');
    expect(await state(second.id)).toEqual([{ state: 'stopped', reason: 'recent_message' }]);
    expect((await campaign('sering', 7)).seen).toMatchObject({ matching: 1, recent: 1, willReceive: 0 });
    await tick(week);
    await tick(week);
    expect((await state(later.id))[0].state).toBe('ready');
  });
});

describe('client preferences', () => {
  it('stay out of the campaign audience, the messages to pass on and every report export (TBL-048)', async () => {
    const v = await past(w, 30, { name: 'Pilihan' });
    await agree(v.clientId);
    ok(await w.desk.put(url(w, `clients/${v.clientId}/tags`), { tags: ['pilihan'] }));
    ok(await w.desk.put(url(w, `visits/${v.id}/preferences`), { accessibility: 'RAHASIA kursi roda', communication: 'RAHASIA tulisan', quiet: 'yes' }));
    const me = await account('Melati');
    await past(w, 30, { clientId: me.clientId });
    await agree(me.clientId);
    ok(await w.desk.put(url(w, `clients/${me.clientId}/tags`), { tags: ['pilihan'] }));
    ok(await me.put('/v1/me/preferences', { products: 'RAHASIA tanpa parfum' }));
    expect(await sql("SELECT COUNT(*) AS n FROM client_preferences WHERE value LIKE 'RAHASIA%'")).toEqual([{ n: 3 }]);

    const c = await campaign('pilihan', 1);
    await c.approve();
    await tick();
    await tick();
    const byHand = await w.desk.get(url(w, 'outreach/by-hand'));
    expect(ok(byHand).items.map((i: any) => i.clientId)).toContain(v.clientId);
    const notices = await me.get('/v1/me/notices');
    expect(ok(notices).items.map((n: any) => n.kind)).toContain('outreach');
    const list = await w.manager.get(url(w, 'campaigns'));
    expect(JSON.stringify(ok(list))).toContain(c.id);
    const seen = [c.seen, byHand.body, notices.body, list.body];
    expect(c.seen).toMatchObject({ matching: 2, willReceive: 2 });
    for (const [dataset, dimensions, measures] of [
      ['visits', ['source', 'item'], ['visits', 'treatments']],
      ['sales', ['kind', 'item'], ['net', 'sold']],
    ]) {
      const file = ok(await w.manager.ask('/v1/reports/custom/export', { dataset, dimensions, measures, from: day(-60), to: day(1), branchIds: [w.branch] }));
      expect(file.rows).toBeGreaterThan(0);
      seen.push(file);
    }
    expect(JSON.stringify(seen)).not.toMatch(/RAHASIA|accessibility|kursi roda|parfum/);
    // Preferences are not something a campaign can select on either.
    const asked = await w.manager.ask(url(w, 'campaigns/audience'), { kind: 'offer', segment: { ...segment, accessibility: 'RAHASIA kursi roda' }, minGapDays: 1 });
    expect(asked.status).toBe(422);
  });
});

describe('product lots in the history', () => {
  it('shows the lot and the amount used to the assigned practitioner and to nobody else (TBL-055)', async () => {
    const id = ok(await w.stock.post('/v1/stock/products', { sku: 'TINT', barcode: '', name: 'Tint 7N', kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null })).id;
    const lot = async (lotCode: string) => ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode, qty: 1000, cost: 200_000 })).lotId as string;
    await lot('LOT-A');
    const chosen = await lot('LOT-B');
    const v = await booked(w, at(0, '14:00'), [pick(w.service.colour, w.staff.rani)]);
    const { clientId } = await begin(w, w.rani, v);
    const [item] = ok(await w.rani.get(url(w, `usage/${v.id}`))).items;
    const [stage] = await sql("SELECT id FROM visit_stages WHERE visit_id = ? AND kind = 'hands_on' ORDER BY seq LIMIT 1", v.id);
    const lines = [{ stageId: stage.id, productId: id, actual: 40, lotId: chosen }];
    const itemId = item.itemId ?? item.id;
    ok(await w.rani.put(url(w, `usage/${v.id}/items/${itemId}`), { version: 0, lines }));
    await finish(w.rani, v);
    await drain();
    const path = url(w, `care/clients/${clientId}/history`);
    const history = ok(await w.rani.get(path));
    expect(history.products).toEqual([{ visitId: v.id, product: 'Tint 7N', unit: 'ml', lot: 'LOT-B', qty: 40, staff: 'Rani', at: expect.any(Number) }]);
    expect(history.visits.map((x: any) => x.id)).toContain(v.id);
    for (const c of [w.desk, w.manager, w.owner, w.finance]) expect((await c.get(path)).status).toBe(403);
    expect((await w.mira.get(path)).status).toBe(404);
    for (const p of [`visits/${v.id}`, `clients/${clientId}`]) expect(JSON.stringify(ok(await w.desk.get(url(w, p))))).not.toMatch(/LOT-B|Tint 7N/);
  });
});

describe('reports', () => {
  it('opens expenses that add up to the ledger, and keeps the postings of two outlets apart (TBL-086)', async () => {
    const finance = await member('ubudfin', [{ role: 'finance', branchId: w.other }]);
    const there: World = {
      ...w,
      branch: w.other,
      desk: await member('ubuddesk', [{ role: 'reception', branchId: w.other }]),
      stock: await member('ubudstock', [{ role: 'stock', branchId: w.other }]),
      manager: await member('ubudmgr', [{ role: 'manager', branchId: w.other }]),
    };
    const spend = async (c: Client, branch: string, amount: number, approve = true) => {
      const body = { date: day(0), account: '6100', supplier: 'PLN', description: 'Listrik', amount, paidFrom: '1010', reference: key() };
      const { id } = ok(await c.post(url(w, 'expenses', branch), body));
      if (approve) ok(await w.owner.post(url(w, `expenses/${id}/decide`, branch), { approve: true, version: 1 }));
    };
    const here0 = (await report('overview', 0, 0)).current;
    await spend(w.finance, w.branch, 750_000);
    await spend(w.finance, w.branch, 40_000);
    await spend(w.finance, w.branch, 9_000, false);
    await sold(w, { lines: [product(serum, 2)] });
    await openDrawer(there);
    const theirs = await retail(there, 70_000);
    await sold(there, { lines: [product(theirs, 3)] });
    await spend(finance, w.other, 125_000);
    await drain();
    const ledger = async (branch: string, type: string, prefix = '') =>
      (
        await sql(
          `SELECT COALESCE(SUM(e.debit - e.credit),0) AS n FROM entries e JOIN journals j ON j.id = e.journal_id JOIN accounts a ON a.code = e.account
            WHERE j.branch_id = ? AND j.date = ? AND a.type = ? AND e.account LIKE ?`,
          branch,
          day(0),
          type,
          `${prefix}%`,
        )
      )[0].n as number;
    const [here, away] = [(await report('overview', 0, 0)).current, (await report('overview', 0, 0, w.owner, w.other)).current];
    expect([here.costs.expenses - here0.costs.expenses, away.costs.expenses]).toEqual([790_000, 125_000]);
    expect([here.net - here0.net, away.net, away.tickets]).toEqual([100_000, 210_000, 1]);
    for (const [branch, o] of [
      [w.branch, here],
      [w.other, away],
    ] as const) {
      expect(o.costs.expenses).toBe(await ledger(branch, 'expense', '6'));
      expect(o.costs.result).toBe(-(await ledger(branch, 'expense')) - (await ledger(branch, 'revenue')));
      for (const [kind, amount] of [
        ['expenses', o.costs.expenses],
        ['net', o.net],
        ['result', o.costs.result],
      ]) {
        const r = await report(`records?kind=${kind}`, 0, 0, w.owner, branch);
        expect([kind, r.amount, r.items.reduce((a: number, i: any) => a + i.amount, 0)]).toEqual([kind, amount, amount]);
      }
    }
  });

  it('counts how many waitlist offers became a visit, leaving out offers nobody answered yet (TBL-087)', async () => {
    const offered = async (n: number, name: string) => {
      const selections = [pick(w.service.cut, w.staff.rani)];
      ok(await w.desk.post(url(w, 'waitlist'), { selections, dateFrom: day(n), dateTo: day(n), contactOk: true, contact: contact(name) }));
      const v = ok(await bookDesk(w, at(n, '10:00'), selections));
      ok(await w.desk.post(url(w, `visits/${v.visitId}/close`), { reason: 'salon', version: 2 }));
      await drain();
      const [o] = await sql('SELECT o.id FROM waitlist_offers o JOIN waitlist l ON l.id = o.waitlist_id JOIN clients c ON c.id = l.client_id WHERE c.name = ?', name);
      return o.id as string;
    };
    expect((await report('capacity', 0, 0, w.manager)).waitlist).toEqual({ decided: 0, booked: 0, rate: null });
    await offered(10, 'Tunggu Jawab');
    expect((await report('capacity', 0, 0, w.manager)).waitlist).toEqual({ decided: 0, booked: 0, rate: null });
    for (const [n, name] of [
      [11, 'Tolak Satu'],
      [12, 'Tolak Dua'],
    ] as const)
      ok(await w.desk.post(url(w, `offers/${await offered(n, name)}/decline`)));
    await offered(13, 'Terima');
    const { items } = ok(await w.desk.get(url(w, 'handoffs')));
    const handoff = items.find((h: any) => h.kind === 'waitlist_offer' && h.starts === at(13, '10:00'));
    const visitor = await guest();
    visitor.visitToken = ok(await w.desk.post(url(w, `handoffs/${handoff.id}/compose`))).link.split('#')[1];
    const o = ok(await visitor.get('/v1/offer-link'));
    ok(await visitor.post(`/v1/offers/${o.id}/accept`, { acceptTotal: o.total, policyId: o.policyId }));
    expect((await report('capacity', 0, 0, w.manager)).waitlist).toEqual({ decided: 3, booked: 1, rate: 1 / 3 });
    expect((await report('capacity', -1, -1, w.manager)).waitlist).toEqual({ decided: 0, booked: 0, rate: null });
  });

  it('reports who repeated the same service, and hides a group that is too small (TBL-088)', async () => {
    // The first two had the same service before. The third had another one, which is not a repeat.
    for (let i = 0; i < 5; i++) {
      const v = await past(w, 200, { name: `Ulang ${i}` });
      if (i < 2) await past(w, 230, { clientId: v.clientId });
      if (i === 2) await past(w, 230, { clientId: v.clientId, services: [pick(w.service.colour, w.staff.rani)] });
    }
    const { services } = await report('retention', -205, -195, w.manager);
    expect(services).toEqual([{ id: w.service.cut, name: { id: 'Potong rambut', en: 'Haircut' }, clients: 5, again: 2, rate: 0.4 }]);
    const before = (await report('retention', -235, -225, w.manager)).services;
    expect(before.map((s: any) => [s.id, s.clients, s.again, s.rate])).toEqual(
      expect.arrayContaining([
        [w.service.cut, 2, null, null],
        [w.service.colour, 1, null, null],
      ]),
    );
  });

  it('counts bookings by where they were made, without holds that were never confirmed (TBL-088)', async () => {
    const n = 27;
    const cut = [pick(w.service.cut)];
    const online = ok(await bookOnline(w, await guest(), at(n, '09:00'), cut));
    ok(await bookOnline(w, await guest(), at(n, '11:00'), cut));
    const desk = ok(await bookDesk(w, at(n, '13:00'), cut));
    ok(await w.desk.post(url(w, `visits/${desk.visitId}/close`), { reason: 'client', version: 2 }));
    const holder = await guest();
    const q = ok(await holder.ask('/v1/availability', { branchId: w.branch, selections: cut, date: day(n) })).quote;
    ok(await holder.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${at(n, '15:00')}` }));
    await complete(online.visitId);
    expect((await report('retention', n, n, w.manager)).channels).toEqual([
      { source: 'online', bookings: 2, completed: 1 },
      { source: 'reception', bookings: 1, completed: 0 },
    ]);
  });

  it('shows waste apart from use, at the cost of its lot, and unknown when that cost is unknown (TBL-089)', async () => {
    const add = async (sku: string, cost: number | null) => {
      const id = ok(await w.stock.post('/v1/stock/products', { sku, barcode: '', name: sku, kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null })).id as string;
      return { id, lot: ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode: sku, qty: 1000, cost })).lotId as string };
    };
    const remove = async (lot: string, kind: string, qty: number) => ok(await w.stock.post(url(w, `stock/lots/${lot}/remove`), { kind, qty, reason: 'Tumpah' }));
    const [known, unknown] = [await add('BUANG', 200_000), await add('TANPA', null)];
    const before = await report('margin', 0, 0);
    await remove(known.lot, 'waste', 30);
    await remove(known.lot, 'waste', 5);
    await remove(known.lot, 'sample', 100);
    await remove(unknown.lot, 'waste', 10);
    const after = await report('margin', 0, 0);
    const row = (id: string) => after.products.find((p: any) => p.id === id);
    expect(row(known.id)).toMatchObject({ waste: 35, wasteCost: 7000, actual: 0, cost: 0, onHand: 865 });
    expect(row(unknown.id)).toMatchObject({ waste: 10, wasteCost: null, onHand: 990 });
    // Waste is named as left out, so it does not quietly change the contribution of a service.
    expect(after.excluded).toContain('waste');
    expect(after.total).toEqual(before.total);
  });
});
