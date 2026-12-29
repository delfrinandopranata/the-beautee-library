import { beforeAll, describe, expect, it } from 'vitest';
import { booked, ok, openDay, pass } from './care-helpers.ts';
import { at, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const say = (v: { id: string; client: { post: (path: string, body: object) => Promise<any> } }) => v.client.post(`/v1/bookings/${v.id}/coming`, {});
const seen = async (v: { client: { get: (path: string) => Promise<any> } }) => ok(await v.client.get('/v1/visit-link')).coming;
const onCalendar = async (id: string) =>
  ok(await w.desk.get(`/v1/branches/${w.branch}/calendar?from=${at(0, '00:00')}&to=${at(4, '00:00')}`)).visits.find((x: any) => x.id === id).comingAt;

describe('a client says that they are coming (TBL-043, TBL-047)', () => {
  it('shows it to reception once, leaves the visit alone, and another time clears it', async () => {
    const v = await booked(w, at(1, '11:00'), [pick(w.service.cut, w.staff.mira)]);
    expect(await seen(v)).toEqual({ asked: true, saidAt: null });
    expect(await onCalendar(v.id)).toBeNull();
    const [before] = await sql('SELECT starts, ends, state, version FROM visits WHERE id = ?', v.id);
    ok(await say(v));
    ok(await say(v));
    expect((await seen(v)).saidAt).toBeGreaterThan(0);
    expect(await onCalendar(v.id)).toBeGreaterThan(0);
    expect(await sql('SELECT starts, ends, state, version FROM visits WHERE id = ?', v.id)).toEqual([before]);
    expect(ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${v.id}`)).history.filter((e: any) => e.kind === 'coming')).toHaveLength(1);
    await sql('UPDATE visits SET starts = starts + 900, ends = ends + 900 WHERE id = ?', v.id);
    expect(await onCalendar(v.id)).toBeNull();
  });

  it('is asked from two days to two hours before, and of the client of the visit only', async () => {
    const far = await booked(w, at(3, '11:00'), [pick(w.service.cut, w.staff.rani)]);
    expect((await seen(far)).asked).toBe(false);
    expect((await say(far)).body).toMatchObject({ code: 'invalid_transition' });
    const today = await booked(w, at(0, '14:00'), [pick(w.service.cut, w.staff.rani)]);
    expect((await seen(today)).asked).toBe(true);
    const other = await guest();
    expect((await other.post(`/v1/bookings/${today.id}/coming`, {})).status).toBeGreaterThanOrEqual(400);
    // It is ten in the morning. Within two hours the page asks how late the client will be instead.
    pass(121);
    expect((await seen(today)).asked).toBe(false);
    expect((await say(today)).status).toBe(409);
  });
});
