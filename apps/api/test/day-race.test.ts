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

  it('gives the last place to one of the guests who move there and the guests who book it, and the others keep their visit', async () => {
    const start = at(11, '10:00');
    // One of the two stylists is taken, so this time has a single place left.
    ok(await bookDesk(w, start, [pick(w.service.cut, w.staff.mira)]));
    const movers = await people(3);
    const own: { id: string; from: number }[] = [];
    for (const [i, c] of movers.entries()) {
      const from = at(12 + i, '10:00');
      own.push({ id: ok(await bookOnline(w, c, from, [pick(w.service.cut)])).visitId, from });
    }
    const results = await Promise.all([
      ...movers.map((c, i) => c.post(`/v1/bookings/${own[i]?.id}/move`, { start, version: 2, anyone: true })),
      ...(await people(3)).map((c) => bookOnline(w, c, start, [pick(w.service.cut)])),
    ]);
    expect(results.filter((r) => r.status < 300)).toHaveLength(1);
    for (const r of results.filter((x) => x.status >= 300)) expect(r).toMatchObject({ status: 409, body: { code: expect.stringMatching(/resource_conflict|slot_unavailable/) } });
    // Two visits for two stylists, and nobody stands in the calendar twice.
    expect(new Set((await booked(start)).map((r) => r.staff_id)).size).toBe(2);
    expect(await booked(start)).toHaveLength(2);
    const twice = await sql(
      'SELECT a.id FROM claims a JOIN claims b ON b.resource_id = a.resource_id AND b.id > a.id AND b.starts < a.ends AND b.ends > a.starts JOIN visits v ON v.id = a.visit_id JOIN visits x ON x.id = b.visit_id WHERE v.state = ? AND x.state = ?',
      'confirmed',
      'confirmed',
    );
    expect(twice).toEqual([]);
    for (const [i, { id, from }] of own.entries()) {
      const [v] = await sql('SELECT starts, state, (SELECT COUNT(*) FROM claims WHERE visit_id = visits.id) AS claims FROM visits WHERE id = ?', id);
      expect(v).toEqual({ starts: (results[i]?.status ?? 0) < 300 ? start : from, state: 'confirmed', claims: 2 });
      // Whoever was turned away can still open the visit with the same private link, and move it elsewhere.
      if ((results[i]?.status ?? 0) >= 300) expect((await movers[i]!.post(`/v1/bookings/${id}/move`, { start: from + 7200, version: 2 })).status).toBe(200);
    }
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
