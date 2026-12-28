import { toLocal } from '@tbl/domain';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { arrive, begin, booked, clean, finish, nextDay, ok, openDay, pass, work } from './care-helpers.ts';
import { account, drain } from './desk-helpers.ts';
import { at, bookDesk, COLOUR, key, member, now, pick, sql, type World, world, ZONE } from './helpers.ts';

let w: World;
const base = () => `/v1/branches/${w.branch}`;

describe('a visit at work', () => {
  beforeAll(async () => {
    openDay();
    w = await world();
  });

  it('TBL-053 keeps elapsed time on the server across reloads, and a repeated completion uses product once', async () => {
    const tint = ok(await w.stock.post('/v1/stock/products', { sku: 'TINT', barcode: '', name: 'Tint', kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null })).id;
    ok(await w.manager.post(`${base()}/stock/products/${tint}/opening`, { lotCode: 'TINT-1', qty: 1000, cost: 200_000 }));
    ok(await w.stock.post(`/v1/services/${w.service.colour}/recipes`, { basedOn: 0, lines: [{ productId: tint, qty: 35, stageKind: 'hands_on' }] }));

    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    let s = await begin(w, w.rani, v);
    expect(s.stages.map((x: any) => [x.kind, x.state])).toEqual([
      ['hands_on', 'active'],
      ['processing', 'planned'],
      ['rinse', 'planned'],
      ['hands_on', 'planned'],
    ]);
    const first = s.stages[0];
    const act = (stage: any, action: string, c = w.rani, k = key(), more = {}) => c.post(`${v.care}/stages/${stage.id}`, { action, version: stage.version, ...more }, k);
    pass(12);
    s = await work(w.rani, v);
    expect(s.now - s.stages[0].startedAt).toBe(720);
    ok(await act(first, 'pause'));
    pass(5);
    s = await work(w.rani, v);
    ok(await act(s.stages[0], 'resume'));
    pass(18);
    s = await work(w.rani, v);
    // 35 minutes on the clock, five of them paused. Nothing came from the tablet.
    expect(s.now - s.stages[0].startedAt - s.stages[0].pausedSeconds).toBe(1800);
    expect((await act(s.stages[2], 'start')).body.code).toBe('earlier_stage_open');
    expect((await w.rani.post(`${v.care}/complete`, { version: s.version })).body.code).toBe('stages_open');

    // Two taps at once: one finish counts. The same request sent again gives the same answer.
    const k = key();
    const pair = await Promise.all([act(s.stages[0], 'finish', w.rani, k, { startNext: true }), act(s.stages[0], 'finish', w.rani, key(), { startNext: true })]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await act(s.stages[0], 'finish', w.mira)).status).toBe(404);
    expect((await work(w.rani, v)).stages.map((x: any) => x.state)).toEqual(['complete', 'active', 'planned', 'planned']);
    expect((await sql('SELECT completed_at - started_at - paused_seconds AS t FROM visit_stages WHERE id = ?', first.id))[0].t).toBe(1800);

    for (const n of [1, 2, 3]) {
      s = await work(w.rani, v);
      if (s.stages[n].state === 'planned') ok(await act(s.stages[n], 'start'));
      ok(await act((await work(w.rani, v)).stages[n], 'finish'));
    }
    const version = (await work(w.rani, v)).version;
    const done = key();
    const twice = await Promise.all([w.rani.post(`${v.care}/complete`, { version }, done), w.rani.post(`${v.care}/complete`, { version }, key())]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await w.rani.post(`${v.care}/complete`, { version }, key())).status).toBe(409);
    await drain(now() + 5);
    expect((await sql('SELECT SUM(qty) AS q FROM stock_levels WHERE product_id = ?', tint))[0].q).toBe(965);
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'visit.completed'"))[0].n).toBe(1);
  });

  it('TBL-057 a used chair stays unavailable after its planned clean-up time until the list is done', async () => {
    const open = ok(await w.desk.get(`${base()}/resets`));
    expect(open.open.map((r: any) => [r.kind, r.mandatory])).toEqual(
      expect.arrayContaining([
        ['chair', true],
        ['basin', true],
      ]),
    );
    const chair = open.open.find((r: any) => r.kind === 'chair');
    // Hours later the planned buffer is long over, and still nobody can be seated there.
    pass(180);
    const other = open.units.find((u: any) => u.kind === 'chair' && u.id !== chair.resourceId);
    const visit = {
      selections: [pick(w.service.cut, w.staff.rani)],
      contact: { name: 'Dewi', phone: '+62 812 0000 0000', email: '', preference: 'whatsapp' },
      source: 'reception',
      termsExplained: true,
    };
    expect((await w.desk.post(`${base()}/visits`, { ...visit, start: at(0, '13:45'), pins: [chair.resourceId] })).body.code).toBe('slot_unavailable');
    const v = await booked(w, at(0, '14:00'), [pick(w.service.cut, w.staff.rani)], { pins: [other.id] });
    expect((await work(w.rani, v)).units).toMatchObject([{ id: other.id, waiting: false }]);

    expect((await w.finance.post(`${base()}/resets/${chair.id}`, { done: ['clean'] })).status).toBe(403);
    expect((await w.manager.post(`/v1/branches/${w.other}/resets/${chair.id}`, { done: ['clean'] })).status).toBe(403);
    expect(ok(await w.desk.post(`${base()}/resets/${chair.id}`, { done: [] })).finished).toBe(false);
    expect(ok(await w.desk.post(`${base()}/resets/${chair.id}`, { done: ['clean'] })).finished).toBe(true);
    expect((await w.desk.post(`${base()}/resets/${chair.id}`, { done: ['clean'] })).body.code).toBe('reset_done');
    expect((await w.desk.post(`${base()}/visits`, { ...visit, selections: [pick(w.service.cut, w.staff.mira)], start: at(0, '14:00'), pins: [chair.resourceId] })).status).toBe(
      201,
    );

    // A chair set aside after a spill also stops a visit that was already booked on it.
    ok(await w.rani.post(`${base()}/resets`, { resourceId: other.id }));
    await arrive(w, v);
    const version = (await work(w.rani, v)).version;
    expect((await w.rani.post(`${v.care}/start`, { version })).body.code).toBe('reset_open');
    await clean();
    expect((await w.rani.post(`${v.care}/start`, { version })).status).toBe(200);
    pass(60);
    await finish(w.rani, v);
    await clean();
  });

  it('a broken unit leaves the calendar and later visits are listed for a decision', async () => {
    const v = await booked(w, at(1, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    ok(await w.rani.post(`${base()}/resets`, { resourceId: w.unit.basin }));
    const reset = ok(await w.rani.get(`${base()}/resets`)).open.find((r: any) => r.resourceId === w.unit.basin);
    expect(ok(await w.rani.post(`${base()}/resets/${reset.id}/problem`, { note: 'Bocor' })).affected).toBe(1);
    expect(await sql('SELECT reason, state FROM interventions WHERE visit_id = ?', v.id)).toEqual([{ reason: 'maintenance', state: 'open' }]);
    expect((await sql('SELECT state FROM visits WHERE id = ?', v.id))[0].state).toBe('confirmed');
    const heard = async (who: typeof w.rani, kind: string) => (await who.get('/v1/me/notices?limit=50')).body.items.filter((n: any) => n.kind === kind);
    expect((await heard(w.manager, 'unit_fault'))[0]).toMatchObject({ unread: true, params: { unitId: w.unit.basin } });
    const unit = `${base()}/equipment/${w.unit.basin}`;
    const log = ok(await w.manager.get(unit)).logs[0];
    expect(log).toMatchObject({ kind: 'fault', passed: null });
    expect(log.actor).toBe('rani');
    expect(ok(await w.manager.get(`${base()}/reports/attention`)).items.find((i: any) => i.kind === 'faults')).toMatchObject({ n: 1 });
    // The repair settles the visits that were flagged, reads the news for everyone, and tells whoever reported it.
    ok(await w.manager.post(`${unit}/logs`, { kind: 'repair', note: 'Baru', backInUse: true }));
    expect(await sql('SELECT reason, state FROM interventions WHERE visit_id = ?', v.id)).toEqual([{ reason: 'maintenance', state: 'resolved' }]);
    expect((await heard(w.manager, 'unit_fault'))[0].unread).toBe(false);
    expect(await heard(w.rani, 'unit_ready')).toHaveLength(1);
    await clean();
  });

  it('the manager writes the cleaning list for each kind of unit', async () => {
    const plan = {
      mandatory: true,
      tasks: [
        { labelId: 'Bersihkan sisir', labelEn: 'Clean combs' },
        { labelId: 'Ganti handuk', labelEn: 'Change towels' },
      ],
    };
    expect((await w.rani.put(`${base()}/reset-plans/chair`, plan)).status).toBe(403);
    ok(await w.manager.put(`${base()}/reset-plans/chair`, plan));
    ok(await w.desk.post(`${base()}/resets`, { resourceId: w.unit.chair1 }));
    expect((await w.desk.post(`${base()}/resets`, { resourceId: w.unit.chair1 })).body.code).toBe('reset_exists');
    const r = ok(await w.desk.get(`${base()}/resets`)).open[0];
    expect(r.tasks.map((t: any) => t.label.en)).toEqual(['Clean combs', 'Change towels']);
    expect(ok(await w.desk.post(`${base()}/resets/${r.id}`, { done: ['t1'] })).finished).toBe(false);
    expect(ok(await w.desk.post(`${base()}/resets/${r.id}`, { done: ['t2'] })).finished).toBe(true);
  });
});

describe('one visit a day', () => {
  beforeEach(nextDay);

  it('TBL-051 a substitute gets access only after the hand-off, and the previous practitioner loses it at once', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    const mine = async (c: typeof w.rani) => ok(await c.get(`${base()}/my-day`)).visits.map((x: any) => x.id);
    expect(await mine(w.rani)).toContain(v.id);
    expect(await mine(w.mira)).not.toContain(v.id);
    expect((await w.mira.get(v.care)).status).toBe(404);
    let s = await begin(w, w.rani, v);
    ok(await w.rani.post(`${v.care}/notes`, { kind: 'formula', body: '7N 30 ml' }));
    const history = `${base()}/care/clients/${s.clientId}/history`;
    expect((await w.mira.get(history)).status).toBe(404);
    pass(10);
    const item = s.items[0];
    expect(item.colleagues.map((c: any) => c.id)).toEqual([w.staff.mira]);
    const body = { itemId: item.id, fromStaffId: w.staff.rani, toStaffId: w.staff.mira, note: 'Akar sudah selesai' };
    expect((await w.mira.post(`${v.care}/handoff`, body)).status).toBe(404);
    expect((await w.rani.post(`${v.care}/handoff`, { ...body, toStaffId: 'stf_nobody' })).body.code).toBe('not_qualified');
    // Someone without the skill, or already busy, cannot take over.
    const busy = await booked(w, at(0, '10:30'), [pick(w.service.cut, w.staff.mira)]);
    expect((await w.rani.post(`${v.care}/handoff`, body)).status).toBe(409);
    ok(
      await w.desk.post(`${base()}/visits/${busy.id}/close`, {
        version: (await sql('SELECT version FROM visits WHERE id = ?', busy.id))[0].version,
        reason: 'salon',
      }),
    );
    ok(await w.rani.post(`${v.care}/handoff`, body));
    expect((await w.rani.post(`${v.care}/handoff`, body)).status).toBe(404);
    expect((await w.rani.get(v.care)).status).toBe(404);
    expect((await w.rani.get(history)).status).toBe(404);
    expect(await mine(w.rani)).not.toContain(v.id);
    expect(ok(await w.mira.get(history)).notes[0].body).toBe('7N 30 ml');
    s = await work(w.mira, v);
    expect(s.handoffs).toMatchObject([{ fromName: 'Rani', toName: 'Mira', note: 'Akar sudah selesai' }]);
    pass(95);
    await finish(w.mira, v);
    await clean();
  });

  it('TBL-054 more time never moves a later guest. They are listed for a decision instead', async () => {
    const early = await booked(w, at(0, '12:00'), [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] });
    const next = await booked(w, at(0, '13:15'), [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] });
    pass(Math.round((at(0, '12:00') - now()) / 60));
    let s = await begin(w, w.rani, early);
    const claims = () => sql('SELECT resource_id, starts, ends FROM claims WHERE visit_id = ? ORDER BY starts, resource_id', next.id);
    const before = await claims();
    const extend = (minutes: number, c = w.rani, k = key(), version = s.version) => c.post(`${early.care}/extend`, { minutes, version }, k);
    expect(ok(await extend(5))).toMatchObject({ extended: true });
    expect((await extend(5)).body.code).toBe('stale_version');
    s = await work(w.rani, early);
    const blocked = ok(await extend(30));
    expect(blocked).toMatchObject({ extended: false, ends: s.ends, clashes: [{ code: next.code }, { code: next.code }].slice(0, blocked.clashes.length) });
    expect(blocked.clashes.length).toBeGreaterThan(0);
    expect(await claims()).toEqual(before);
    expect((await work(w.rani, early)).ends).toBe(s.ends);
    expect(await sql('SELECT reason, state FROM interventions WHERE visit_id = ?', next.id)).toEqual([{ reason: 'overrun', state: 'open' }]);
    // The desk sees at once what the practitioner asked for, before the clock shows any delay.
    expect(ok(await w.desk.get(`${base()}/delays`)).delays[0]).toMatchObject({
      code: early.code,
      late: 1800,
      clashes: [{ code: next.code }, { code: next.code }].slice(0, blocked.clashes.length),
    });

    // The clock alone is enough to notice it. The desk gets real choices for the later guest.
    pass(80);
    const late = ok(await w.desk.get(`${base()}/delays`)).delays[0];
    expect(late).toMatchObject({ code: early.code, clashes: [{ code: next.code }, { code: next.code }].slice(0, late.clashes.length) });
    const options = ok(await w.desk.get(`${base()}/delays/${early.id}/options?later=${next.id}`));
    const choice = options.times[0] ?? options.sameTime;
    expect(choice.start).toBeGreaterThanOrEqual(at(0, '13:15'));
    const version = (await sql('SELECT version FROM visits WHERE id = ?', next.id))[0].version;
    ok(
      await w.desk.post(`${base()}/visits/${next.id}/move`, { start: choice.start, version, staffIds: choice.staffIds, pins: choice.pins, reason: 'Kunjungan sebelumnya mundur' }),
    );
    expect(ok(await extend(20, w.rani, key(), (await work(w.rani, early)).version)).extended).toBe(true);
    expect((await w.mira.post(`${early.care}/extend`, { minutes: 5, version: 1 })).status).toBe(404);
    await finish(w.rani, early);
    await clean();
  });

  it('TBL-058 a declined extra changes nothing. An accepted one changes price, time and the reservation', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    let s = await begin(w, w.rani, v);
    const facts = async () =>
      Promise.all([
        sql('SELECT quote_total, quote_max, price_state, starts, ends, version FROM visits WHERE id = ?', v.id),
        sql('SELECT price, options, starts, ends FROM visit_items WHERE visit_id = ?', v.id),
        sql('SELECT resource_id, stage, starts, ends FROM claims WHERE visit_id = ? ORDER BY starts, resource_id', v.id),
        sql('SELECT SUM(qty) AS q FROM stock_levels'),
        sql('SELECT COUNT(*) AS n FROM consumptions WHERE visit_id = ?', v.id),
      ]);
    const before = await facts();
    const offer = (body: object, c = w.rani) => c.post(`${v.care}/changes`, { version: s.version, note: '', ...body });
    const long = { type: 'option', itemId: s.items[0].id, optionId: w.option.long };
    const first = ok(await offer(long));
    expect(first).toMatchObject({ priceDelta: 50_000, minutesDelta: 15 });
    expect((await offer(long, w.mira)).status).toBe(404);
    expect((await w.rani.post(`${v.care}/complete`, { version: s.version })).status).toBe(409);
    expect(ok(await v.client.get(v.own)).changes).toMatchObject([{ id: first.id, state: 'proposed', priceDelta: 50_000, minutesDelta: 15 }]);
    expect(await facts()).toEqual(before);
    ok(await v.client.post(`${v.own}/changes/${first.id}`, { decision: 'decline' }));
    expect(await facts()).toEqual(before);
    expect((await v.client.post(`${v.own}/changes/${first.id}`, { decision: 'accept' })).body.code).toBe('already_decided');

    const second = ok(await offer(long));
    const both = await Promise.all([1, 2].map(() => v.client.post(`${v.own}/changes/${second.id}`, { decision: 'accept' }, key())));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    s = await work(w.rani, v);
    expect(s.price.total).toBe(350_000);
    expect(s.ends).toBe(before[0][0].ends + 900);
    expect(s.stages.reduce((a: number, x: any) => a + x.plannedMinutes, 0)).toBe(105);

    // An extra service goes straight after, only if that time is really free.
    const cut = ok(await offer({ type: 'service', selection: pick(w.service.cut) }));
    ok(await w.desk.post(`${base()}/visits/${v.id}/client-care/changes/${cut.id}`, { decision: 'accept' }));
    s = await work(w.rani, v);
    expect([s.price.total, s.items.length, s.stages.length]).toEqual([530_000, 2, 5]);
    expect((await offer({ type: 'price', itemId: s.items[0].id, price: 1, minutes: 0, note: 'x' })).status).toBe(403);
    pass(60 * 3);
    await finish(w.rani, v);
    await clean();
  });

  it('TBL-059 aftercare is that of the delivered version, and the suggested return still searches fresh times', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    await begin(w, w.rani, v);
    // The catalog moves on while the client is in the chair.
    const draft = ok(
      await w.owner.post(`/v1/services/${w.service.colour}/versions`, { content: { ...COLOUR, aftercareId: 'Versi baru', aftercareEn: 'New advice', rebookDays: 7 } }),
    );
    ok(await w.owner.post(`/v1/services/${w.service.colour}/publish`, { versionId: draft.versionId ?? draft.id }));
    expect(ok(await v.client.get(v.own)).aftercare).toEqual([]);
    pass(100);
    await finish(w.rani, v);
    await drain(now() + 5);
    const care = ok(await v.client.get(v.own)).aftercare;
    expect(care).toMatchObject([{ text: { en: 'Use colour-safe shampoo.' }, rebook: { days: 42 } }]);
    // The suggestion is a window of dates. The times come from the normal search, which sees what is taken by then.
    const date = toLocal(care[0].rebook.from, ZONE).date;
    const free = async () =>
      ok(await v.client.ask('/v1/availability', { branchId: w.branch, selections: [pick(care[0].serviceId, w.staff.rani)], date })).slots.map((x: any) => x.start);
    const [slot] = await free();
    ok(await bookDesk(w, slot, [pick(w.service.colour, w.staff.rani)]));
    expect(await free()).not.toContain(slot);
    expect((await sql("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'aftercare_ready' AND visit_id = ?", v.id))[0].n).toBe(1);
    // Booking again starts with the same outlet, person and options, on a day that can be booked.
    expect(care[0]).toMatchObject({ staffId: w.staff.rani, optionIds: [], rebook: { date: toLocal(care[0].rebook.from + 7 * 86_400, ZONE).date } });
    await clean();
  });

  it('TBL-059 the practitioner chooses when this client should come back', async () => {
    const v = await booked(w, at(0, '14:00'), [pick(w.service.colour, w.staff.rani)]);
    const path = `${v.care}/return`;
    await begin(w, w.rani, v);
    expect((await w.rani.post(path, { days: 21 })).body.code).toBe('invalid_transition');
    pass(100);
    await finish(w.rani, v);
    const window = async () => {
      const [{ rebook }] = ok(await v.client.get(v.own)).aftercare;
      return [rebook.days, (rebook.to - rebook.from) / 86_400];
    };
    // The menu asked for a week by the time this was booked. The window never opens before the day after the visit.
    expect(await window()).toEqual([7, 13]);
    ok(await w.rani.post(path, { days: 21 }));
    expect(await window()).toEqual([21, 14]);
    expect(ok(await w.rani.get(v.care)).returnDays).toBe(21);
    for (const days of [0, 366]) expect((await w.rani.post(path, { days })).status).toBe(422);
    for (const other of [w.manager, w.desk]) expect((await other.post(path, { days: 7 })).status).toBeGreaterThanOrEqual(403);
    ok(await w.rani.post(path, { days: null }));
    expect(await window()).toEqual([7, 13]);
    await clean();
  });

  it('TBL-059 the practitioner leaves the client a note for at home, which the client hears of once', async () => {
    const c = await account('Tari');
    const v = await booked(w, at(0, '12:00'), [pick(w.service.colour, w.staff.rani)], { clientId: c.clientId });
    const path = `${v.care}/home-note`;
    await begin(w, w.rani, v);
    expect((await w.rani.post(path, { note: 'Too early', was: '' })).body.code).toBe('invalid_transition');
    pass(100);
    await finish(w.rani, v);
    const mine = async () => ok(await v.client.get(v.own)).homeNote;
    expect(await mine()).toBe('');
    ok(await w.rani.post(path, { note: 'Wait two days before washing.', was: '' }));
    expect(await mine()).toBe('Wait two days before washing.');
    // Someone who still sees the empty field cannot replace the words of a colleague.
    expect((await w.rani.post(path, { note: 'Other', was: '' })).body.code).toBe('stale_version');
    ok(await w.rani.post(path, { note: '', was: 'Wait two days before washing.' }));
    ok(await w.rani.post(path, { note: 'Wait three days.', was: '' }));
    expect((await sql("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'home_note' AND visit_id = ?", v.id))[0].n).toBe(1);
    // A supervisor and a colleague who did not do the work cannot write in the practitioner's name.
    for (const other of [w.manager, w.desk]) expect((await other.post(path, { note: 'x', was: 'Wait three days.' })).status).toBeGreaterThanOrEqual(403);
    await sql('UPDATE visits SET completed_at = completed_at - 8 * 86400 WHERE id = ?', v.id);
    expect((await w.rani.post(path, { note: 'Late', was: 'Wait three days.' })).status).toBeGreaterThanOrEqual(403);
    expect(await mine()).toBe('Wait three days.');
    await clean();
  });
});

it('the day view needs its own role and shows only the signed-in person', async () => {
  expect((await w.desk.get(`${base()}/my-day`)).status).toBe(403);
  const ubud = await member('ubud', [{ role: 'practitioner', branchId: w.other }]);
  expect((await ubud.get(`${base()}/my-day`)).status).toBe(403);
  expect(ok(await ubud.get(`/v1/branches/${w.other}/my-day`)).linked).toBe(false);
});
