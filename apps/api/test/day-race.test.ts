import { beforeAll, describe, expect, it } from 'vitest';
import { nextDay, ok, openDay } from './care-helpers.ts';
import { at, bookDesk, bookOnline, day, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  ok(await w.owner.put(`/v1/branches/${w.branch}/features`, { feature: 'walk_ins', enabled: true }));
});
const people = (n: number) => Promise.all(Array.from({ length: n }, () => guest()));
const booked = (start: number) => sql("SELECT i.staff_id FROM visits v JOIN visit_items i ON i.visit_id = v.id WHERE v.starts = ? AND v.state = 'confirmed'", start);

describe('TBL-098 guests arriving at the same moment', () => {
  it('seats two guests who both take anyone, because two stylists and two chairs are free', async () => {
    const start = at(3, '10:00');
    const results = await Promise.all((await people(2)).map((c) => bookOnline(w, c, start, [pick(w.service.cut)])));
    expect(results.map((r) => r.body.code)).toEqual([expect.stringMatching(/^\w{6}$/), expect.stringMatching(/^\w{6}$/)]);
    expect(new Set((await booked(start)).map((r) => r.staff_id)).size).toBe(2);
  });

  it('fills the last two places of a time and turns everyone else away', async () => {
    const start = at(4, '10:00');
    const results = await Promise.all((await people(6)).map((c) => bookOnline(w, c, start, [pick(w.service.cut)])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    for (const r of results.filter((x) => x.status !== 201)) expect(r).toMatchObject({ status: 409, body: { code: expect.stringMatching(/resource_conflict|slot_unavailable/) } });
    expect(await booked(start)).toHaveLength(2);
  });

  it('keeps a guest booking when a colleague edits the calendar in the same moment', async () => {
    const start = at(5, '10:00');
    const [c] = await people(1);
    const [b] = await Promise.all([
      bookOnline(w, c!, start, [pick(w.service.cut)]),
      ...[8, 9, 10].map((n) => w.owner.post(`/v1/branches/${w.branch}/closures`, { dateFrom: day(n), dateTo: day(n), reasonId: 'Libur', reasonEn: 'Holiday' })),
    ]);
    expect(b.status).toBe(201);
  });

  it('two desks booking anyone at once both succeed', async () => {
    const start = at(6, '10:00');
    const results = await Promise.all([bookDesk(w, start, [pick(w.service.cut)]), bookDesk(w, start, [pick(w.service.cut)])]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
  });

  it('seats two walk-in guests from two desks at once', async () => {
    await nextDay();
    const b = `/v1/branches/${w.branch}/queue`;
    const a = ok(await w.desk.post(b, { name: 'Ayu', selections: [] }));
    const c = ok(await w.desk.post(b, { name: 'Citra', selections: [] }));
    const seat = (who: World['desk'], id: string) => who.post(`${b}/${id}/start`, { selections: [pick(w.service.cut)], termsExplained: true });
    const results = await Promise.all([seat(w.desk, a.id), seat(w.manager, c.id)]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
  });
});
