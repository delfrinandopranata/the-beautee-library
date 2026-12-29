import { beforeAll, describe, expect, it } from 'vitest';
import { arrive, booked, ok, openDay, pass } from './care-helpers.ts';
import { drain, noticesOf } from './desk-helpers.ts';
import { at, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const say = (v: { id: string; client: { post: (path: string, body: object) => Promise<any> } }, minutes: number) => v.client.post(`/v1/bookings/${v.id}/late`, { minutes });
const arrivals = async (id: string) => ok(await w.desk.get(`/v1/branches/${w.branch}/arrivals`)).visits.find((x: any) => x.id === id);
const mine = async (id: string) => ok(await w.mira.get(`/v1/branches/${w.branch}/my-day`)).visits.find((x: any) => x.id === id);

describe('a client who is running late (TBL-043, TBL-047)', () => {
  it('tells reception and the practitioner, keeps the visit as it was, and can be taken back', async () => {
    // It is ten in the morning.
    const v = await booked(w, at(0, '11:00'), [pick(w.service.cut, w.staff.mira)]);
    const [before] = await sql('SELECT starts, ends, version FROM visits WHERE id = ?', v.id);
    expect(ok(await v.client.get('/v1/visit-link')).late).toEqual({ choices: [5, 10, 15, 20, 30], expectedAt: null });
    expect((await arrivals(v.id)).expectedAt).toBeNull();
    const expected = at(0, '11:15');
    expect(ok(await say(v, 15))).toEqual({ expectedAt: expected });
    expect(ok(await v.client.get('/v1/visit-link')).late.expectedAt).toBe(expected);
    expect((await arrivals(v.id)).expectedAt).toBe(expected);
    expect((await mine(v.id)).expectedAt).toBe(expected);
    const calendar = ok(await w.desk.get(`/v1/branches/${w.branch}/calendar?from=${at(0, '00:00')}&to=${at(1, '00:00')}`));
    expect(calendar.visits.find((x: any) => x.id === v.id).expectedAt).toBe(expected);
    // No reservation moves, so a colleague who is changing the visit is not in the way.
    expect(await sql('SELECT starts, ends, version FROM visits WHERE id = ?', v.id)).toEqual([before]);
    await drain();
    const told = async () => (await noticesOf(v.id)).filter((n) => /late|on_time/.test(n.kind)).map((n) => [n.audience, n.kind, JSON.parse(n.params)]);
    expect(await told()).toEqual([['staff', 'team_visit_late', { starts: before.starts, expected }]]);
    // The same answer again is no news.
    ok(await say(v, 15));
    await drain();
    expect(await told()).toHaveLength(1);
    expect(ok(await say(v, 0))).toEqual({ expectedAt: null });
    await drain();
    expect((await told()).map((n) => n[1]).sort()).toEqual(['team_visit_late', 'team_visit_on_time']);
    expect((await arrivals(v.id)).expectedAt).toBeNull();
    expect(
      ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${v.id}`))
        .history.map((e: any) => e.kind)
        .slice(0, 2),
    ).toEqual(['on_time', 'late']);
  });

  it('only the last word reaches the practitioner when the client changes their mind quickly', async () => {
    const v = await booked(w, at(0, '11:00'), [pick(w.service.cut, w.staff.rani)]);
    ok(await say(v, 5));
    ok(await say(v, 20));
    await drain();
    expect((await noticesOf(v.id)).filter((n) => n.kind === 'team_visit_late').map((n) => JSON.parse(n.params).expected)).toEqual([at(0, '11:20')]);
  });

  it('is offered close to the visit only, for an arrival still to come, and to its own client only', async () => {
    const far = await booked(w, at(0, '15:00'), [pick(w.service.cut, w.staff.mira)]);
    expect(ok(await far.client.get('/v1/visit-link')).late.choices).toEqual([]);
    expect((await say(far, 10)).body).toMatchObject({ code: 'late_closed' });
    for (const minutes of [-5, 2.5, 45, '10']) expect((await far.client.post(`/v1/bookings/${far.id}/late`, { minutes })).status).toBe(422);
    const stranger = await guest();
    expect((await stranger.post(`/v1/bookings/${far.id}/late`, { minutes: 10 })).status).toBe(404);
    // Seven minutes is a number, but not one of the choices.
    pass(70);
    const near = await booked(w, at(0, '13:00'), [pick(w.service.cut, w.staff.mira)]);
    expect((await say(near, 7)).body).toMatchObject({ code: 'late_closed' });
  });

  it('another time clears it, and nothing can be said any more once the client is there', async () => {
    const v = await booked(w, at(0, '13:00'), [pick(w.service.cut, w.staff.rani)]);
    ok(await say(v, 10));
    const { version } = ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${v.id}`));
    ok(await w.desk.post(`/v1/branches/${w.branch}/visits/${v.id}/move`, { start: at(0, '14:00'), version, reason: 'Klien terlambat' }));
    expect(ok(await v.client.get('/v1/visit-link')).late.expectedAt).toBeNull();
    await drain();
    expect((await noticesOf(v.id)).filter((n) => n.kind === 'team_visit_late')).toEqual([]);
    pass(100);
    ok(await say(v, 30));
    ok(await arrive(w, v));
    expect((await say(v, 10)).status).toBe(409);
    expect(await arrivals(v.id)).toMatchObject({ state: 'arrived', expectedAt: null });
    expect(ok(await v.client.get('/v1/visit-link')).late).toEqual({ choices: [], expectedAt: null });
  });

  it('leaves out arrivals that have passed', async () => {
    const v = await booked(w, at(0, '16:00'), [pick(w.service.cut, w.staff.mira)]);
    pass(Math.round((at(0, '16:12') - Date.now() / 1000) / 60));
    expect(ok(await v.client.get('/v1/visit-link')).late.choices).toEqual([15, 20, 30]);
  });
});
