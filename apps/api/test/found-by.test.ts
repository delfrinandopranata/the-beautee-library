import { beforeAll, describe, expect, it } from 'vitest';
import { booked, ok, openDay } from './care-helpers.ts';
import { at, day, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const visit = (clock: string, n = 5) => booked(w, at(n, clock), [pick(w.service.cut, w.staff.mira)]);
const seen = async (v: Awaited<ReturnType<typeof visit>>) => ok(await v.client.get(`/v1/visits/${v.id}`));
const clientOf = async (id: string) => (await sql('SELECT client_id FROM visits WHERE id = ?', id))[0].client_id as string;
/** Someone who was here: every step counts, a visit cannot jump to its end. */
const finished = async (id: string, when: number) => {
  for (const state of ['arrived', 'in_service', 'completed']) await sql('UPDATE visits SET state = ? WHERE id = ?', state, id);
  await sql('UPDATE visits SET completed_at = ? WHERE id = ?', when, id);
};
const profile = async (id: string) => ok(await w.desk.get(`/v1/branches/${w.branch}/clients/${id}`));

describe('how a client came to know the salon (TBL-082, TBL-087)', () => {
  it('is asked once before a first visit, and the first answer stays', async () => {
    const v = await visit('09:00');
    expect((await seen(v)).found).toEqual({ asked: true });
    expect((await v.client.post(`/v1/bookings/${v.id}/found`, { by: 'spy' })).status).toBe(422);
    ok(await v.client.post(`/v1/bookings/${v.id}/found`, { by: 'social' }));
    expect((await seen(v)).found).toEqual({ asked: false });
    ok(await v.client.post(`/v1/bookings/${v.id}/found`, { by: 'maps' }));
    expect(await profile(await clientOf(v.id))).toMatchObject({ foundBy: 'social' });
  });

  it('is not asked again after "rather not say", nor of someone who has been here, nor by a stranger', async () => {
    const [a, b] = [await visit('10:00'), await visit('11:00')];
    expect((await b.client.post(`/v1/bookings/${a.id}/found`, { by: 'maps' })).status).toBe(404);
    ok(await a.client.post(`/v1/bookings/${a.id}/found`, { by: 'unsaid' }));
    expect((await seen(a)).found).toEqual({ asked: false });
    const old = await visit('13:00');
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', await clientOf(b.id), old.id);
    await finished(old.id, at(4, '10:00'));
    expect((await seen(b)).found).toEqual({ asked: false });
  });

  it('is written down by reception, and an edit that leaves it out keeps it', async () => {
    const contact = { name: 'Sari Kenal', phone: '0812 5550 0177', email: '', preference: 'whatsapp' };
    const { id } = ok(await w.desk.post(`/v1/branches/${w.branch}/clients`, { contact, locale: 'id', foundBy: 'friend' }));
    const c = await profile(id);
    expect(c.foundBy).toBe('friend');
    const put = async (more: object) => ok(await w.desk.put(`/v1/branches/${w.branch}/clients/${id}`, { ...contact, locale: 'id', version: (await profile(id)).version, ...more }));
    await put({});
    expect((await profile(id)).foundBy).toBe('friend');
    await put({ foundBy: null });
    expect((await profile(id)).foundBy).toBeNull();
  });

  it('is counted for clients whose first visit is in the period', async () => {
    const list = [await visit('14:00'), await visit('15:00'), await visit('16:00')];
    for (const [i, v] of list.entries()) {
      if (i < 2) ok(await v.client.post(`/v1/bookings/${v.id}/found`, { by: i ? 'passing' : 'maps' }));
      await finished(v.id, at(-400, '10:00'));
    }
    const r = ok(await w.manager.get(`/v1/branches/${w.branch}/reports/retention?from=${day(-401)}&to=${day(-399)}`));
    expect(r.firstVisits).toBe(3);
    expect(r.found.map((x: any) => [x.found, x.size]).sort()).toEqual([
      ['maps', 1],
      ['passing', 1],
      ['unsaid', 1],
    ]);
    expect(r.sources.reduce((n: number, x: any) => n + x.size, 0)).toBe(3);
  });
});
