import { toInstant, toLocal } from '@tbl/domain';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { begin, booked, nextDay, ok, openDay, pass } from './care-helpers.ts';
import { account, drain, eventsOf, noticesOf } from './desk-helpers.ts';
import { at, contact, day, guest, now, pick, sql, type World, world, ZONE } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const base = () => `/v1/branches/${w.branch}`;
const close = (n: number, to = n) => w.manager.post(`${base()}/closures`, { dateFrom: day(n), dateTo: day(to), reasonId: 'Libur', reasonEn: 'Holiday' });
const cancel = async (id: string) => ok(await w.desk.post(`${base()}/visits/${id}/close`, { reason: 'salon', version: 2 }));

describe('a day without room', () => {
  it('names the next dates the way every screen reads them', async () => {
    ok(await close(20));
    const g = await guest();
    const a = ok(await g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(20) }));
    expect(a).toMatchObject({ slots: [], next: [day(21), day(22), day(23)] });
    const v = await booked(w, at(19, '10:00'), [pick(w.service.cut)]);
    expect(ok(await w.desk.get(`${base()}/visits/${v.id}/alternatives?date=${day(20)}`)).next).toEqual([day(21), day(22), day(23)]);
  });

  it('offers a specialist until the last day of their skill, and from its first', async () => {
    const skill = (from: string, to: string | null) =>
      sql('UPDATE staff_skills SET valid_from = ?, valid_to = ? WHERE staff_id = ? AND service_id = ?', from, to, w.staff.rani, w.service.cut);
    const g = await guest();
    const next = async () => ok(await g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(20) })).next;
    await skill('2024-01-01', day(22));
    expect(await next()).toEqual([day(21), day(22)]);
    await skill(day(23), null);
    expect(await next()).toEqual([day(23), day(24), day(25)]);
    await skill('2024-01-01', null);
  });
});

describe('waiting list', () => {
  const add = async (n: number, name: string, dateFrom = day(n)) =>
    ok(await w.desk.post(`${base()}/waitlist`, { selections: [pick(w.service.cut)], dateFrom, dateTo: day(n), contactOk: true, contact: contact(name) })).id as string;
  const offers = (n: number) =>
    sql(
      "SELECT c.name, o.starts FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id JOIN clients c ON c.id = w.client_id WHERE o.state = 'open' AND o.starts BETWEEN ? AND ? ORDER BY c.name",
      at(n, '00:00'),
      at(n + 1, '00:00'),
    );

  it('offers two freed places at one time to two people, and still sends every notice', async () => {
    const one = await booked(w, at(6, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const two = await booked(w, at(6, '10:00'), [pick(w.service.cut, w.staff.mira)]);
    for (const [i, name] of ['A', 'B', 'C'].entries()) await sql('UPDATE waitlist SET created_at = ? WHERE id = ?', now() - 100 + i, await add(6, name));
    await drain();
    await cancel(one.id);
    await cancel(two.id);
    await drain();
    expect(await offers(6)).toEqual([
      { name: 'A', starts: at(6, '10:00') },
      { name: 'B', starts: at(6, '10:00') },
    ]);
    for (const v of [one, two]) {
      expect((await noticesOf(v.id)).map((n) => n.kind)).toContain('visit_cancelled');
      expect((await eventsOf(v.id, 'visit.cancelled')).map((e) => e.last_error || '')).toEqual(['']);
    }
  });

  it('forgets a wish once its dates are over, on the list and in the count', async () => {
    const list = async () => ok(await w.desk.get(`${base()}/waitlist`)).items.map((x: any) => x.client);
    const id = await add(9, 'Lampau');
    expect(await list()).toContain('Lampau');
    await sql('UPDATE waitlist SET date_from = ?, date_to = ? WHERE id = ?', day(-3), day(-1), id);
    expect(await list()).not.toContain('Lampau');
    // Five old wishes leave room for a new one.
    const me = await account('Nadia');
    const join = (n: number) => me.post('/v1/waitlist', { branchId: w.branch, selections: [pick(w.service.cut)], dateFrom: day(n), dateTo: day(n), contactOk: true });
    for (let i = 0; i < 5; i++) ok(await join(9 + i));
    expect((await join(14)).body.code).toBe('waitlist_full');
    await sql('UPDATE waitlist SET date_from = ?, date_to = ? WHERE client_id = ?', day(-3), day(-1), me.clientId);
    expect((await join(9)).status).toBe(201);
  });
});

describe('a closure', () => {
  it('lists a visit that was only held when the outlet closed', async () => {
    const g = await guest();
    const q = ok(await g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(8) })).quote;
    const h = ok(await g.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${at(8, '10:00')}` }));
    ok(await close(8));
    const b = await g.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total });
    if (b.status === 201) {
      await drain();
      expect(await sql('SELECT reason, state FROM interventions WHERE visit_id = ?', b.body.visitId)).toEqual([{ reason: 'closure', state: 'open' }]);
    } else expect(b.body.code).toBe('slot_unavailable');
  });
});

describe('a group', () => {
  it('leaves the requested specialist to the guest who asked for them', async () => {
    // The skill order puts one person first, so ask for each of them once.
    for (const [n, staff] of [
      [11, w.staff.rani],
      [12, w.staff.mira],
    ] as const) {
      const members = [null, staff].map((s) => ({ selections: [pick(w.service.cut, s)], start: at(n, '10:00') }));
      const p = ok(await w.desk.ask(`${base()}/parties/preview`, { members })).members;
      expect(p.map((m: any) => m.ok)).toEqual([true, true]);
      expect(p[1].staff).toEqual([staff === w.staff.rani ? 'Rani' : 'Mira']);
    }
  });
});

describe('a guest who is still in the chair', () => {
  beforeEach(() => nextDay());
  const walkIn = () => w.desk.post(`${base()}/visits`, { selections: [pick(w.service.cut)], start: now(), contact: contact('Tamu'), source: 'walk_in', termsExplained: true });
  const unit = async (id: string, kind = 'chair') =>
    (await sql('SELECT DISTINCT c.resource_id AS id FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ? AND r.kind = ?', id, kind))[0].id;

  it('keeps chair and person after the planned end', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] });
    await begin(w, w.rani, v);
    pass(75);
    const next = ok(await walkIn());
    expect([await unit(next.visitId), await unit(next.visitId, 'person')]).toEqual([w.unit.chair2, w.staff.mira]);
    // Both chairs are taken now, whatever the plan says.
    expect((await walkIn()).body.code).toBe('slot_unavailable');
  });

  it('keeps them before the planned start as well', async () => {
    const v = await booked(w, at(0, '12:00'), [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] });
    await begin(w, w.rani, v);
    pass(5);
    const next = ok(await walkIn());
    expect([await unit(next.visitId), await unit(next.visitId, 'person')]).toEqual([w.unit.chair2, w.staff.mira]);
  });
});

describe('the local day', () => {
  afterEach(() => openDay());

  it('decides which closures and skills the public page shows, not the day in Greenwich', async () => {
    // 01:00 in Jakarta is still the day before in UTC.
    const today = toLocal(now(), ZONE).date;
    const early = toInstant(day(1), 60, ZONE);
    await sql("INSERT INTO branch_closures (id, branch_id, date_from, date_to) VALUES ('clo_past', ?, ?, ?)", w.branch, today, today);
    await sql('UPDATE staff_skills SET valid_from = ? WHERE staff_id = ? AND service_id = ?', day(1), w.staff.rani, w.service.cut);
    await sql("UPDATE staff SET profile_state = 'published' WHERE id = ?", w.staff.rani);
    vi.setSystemTime(early * 1000);
    const c = ok(await (await guest()).get('/v1/catalog?branch=kemang'));
    expect(c.branch.closures.map((x: any) => x.dateFrom)).not.toContain(today);
    expect(c.specialists[0].serviceIds).toContain(w.service.cut);
    await sql("UPDATE staff_skills SET valid_from = '2024-01-01'");
    await sql("DELETE FROM branch_closures WHERE id = 'clo_past'");
  });
});
