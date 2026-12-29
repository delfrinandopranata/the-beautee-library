import { beforeAll, describe, expect, it } from 'vitest';
import { booked, ok, openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { at, contact, day, pick, sql, type World, world } from './helpers.ts';

let w: World;
let path: string;
beforeAll(async () => {
  openDay();
  w = await world();
  path = `/v1/branches/${w.branch}/found`;
});
type Who = { get: (path: string) => Promise<any>; post: (path: string, body?: unknown) => Promise<any> };
const list = async (who: Who, show = 'kept') => ok(await who.get(`${path}?show=${show}`)).items as any[];
const add = async (who: Who, what: string, extra: object = {}) => ok(await who.post(path, { what, place: 'Laci 2', foundOn: day(0), clientId: null, ...extra })).id as string;
const waiting = async () => ok(await w.desk.get(`/v1/branches/${w.branch}/handoffs`)).items.filter((n: any) => n.kind === 'found_item') as any[];
/** A guest known to the outlet through a visit. */
const known = async (n: number, name: string) => {
  const v = await booked(w, at(n, '10:00'), [pick(w.service.cut, w.staff.rani)], { contact: { ...contact(name), phone: `+62 812 7000 00${n}0` } });
  return { ...v, clientId: (await sql('SELECT client_id FROM visits WHERE id = ?', v.id))[0].client_id as string };
};

describe('things that clients leave behind (TBL-051)', () => {
  it('can be written down by whoever finds them, and only the desk says whose they are', async () => {
    const id = await add(w.rani, '  Payung biru  ');
    const [f] = await list(w.rani);
    expect(f).toMatchObject({ id, what: 'Payung biru', place: 'Laci 2', foundOn: day(0), by: 'rani', owned: false, client: null, state: 'kept' });
    const g = await known(1, 'Sekar');
    expect((await w.rani.post(`${path}/${id}/owner`, { clientId: g.clientId })).status).toBe(403);
    expect((await w.rani.post(path, { what: 'Syal', place: '', foundOn: day(0), clientId: g.clientId })).status).toBe(403);
    expect((await w.rani.post(`${path}/${id}/end`, { state: 'gone', note: '' })).status).toBe(403);
    ok(await w.desk.post(`${path}/${id}/owner`, { clientId: g.clientId }));
    expect((await list(w.desk))[0].client).toEqual({ id: g.clientId, name: 'Sekar' });
    // A practitioner learns that the desk knows, not who it is.
    expect((await list(w.rani))[0]).toMatchObject({ owned: true, client: null });
    // Whoever opens the visit sees what to hand over.
    expect(ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${g.id}`)).leftBehind).toEqual([{ id, what: 'Payung biru', place: 'Laci 2' }]);
  });

  it('are news for the client that does not say what it is, and a wrong choice is taken back', async () => {
    const [f] = await list(w.desk);
    const [n] = await waiting();
    expect(n).toMatchObject({ client: 'Sekar', params: { itemId: f.id } });
    expect(JSON.stringify(n)).not.toMatch(/Payung/);
    const g = await known(2, 'Laras');
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: g.clientId }));
    expect((await waiting()).map((x) => x.client)).toEqual(['Laras']);
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: g.clientId }));
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: null }));
    expect(await waiting()).toEqual([]);
    // The same client again gets the news again.
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: g.clientId }));
    expect(await waiting()).toHaveLength(1);

    // Two records of one person become one, and the news that moved along can still be taken back.
    const twin = await known(4, 'Laras S');
    const [from, into] = await sql('SELECT id, version FROM clients WHERE id IN (?, ?) ORDER BY id = ?', g.clientId, twin.clientId, twin.clientId);
    ok(await w.manager.post(`/v1/branches/${w.branch}/merges`, { from: from.id, into: into.id, fromVersion: from.version, intoVersion: into.version, reason: 'Orang yang sama' }));
    expect((await list(w.desk))[0].client.id).toBe(twin.clientId);
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: null }));
    expect(await waiting()).toEqual([]);
    ok(await w.desk.post(`${path}/${f.id}/owner`, { clientId: twin.clientId }));

    const mine = await account('Tiara');
    const v = await known(3, 'Tamu');
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', mine.clientId, v.id);
    await add(w.desk, 'Anting', { clientId: mine.clientId });
    expect(ok(await mine.get('/v1/me/notices?limit=10')).items[0]).toMatchObject({ kind: 'found_item', branch: expect.any(String) });
  });

  it('leave the list once, and the message that waits goes with them', async () => {
    const f = (await list(w.desk)).find((x) => x.what === 'Payung biru');
    const both = await Promise.all(['returned', 'gone'].map((state) => w.desk.post(`${path}/${f.id}/end`, { state, note: 'Diambil adiknya' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await waiting()).filter((n) => n.params.itemId === f.id)).toEqual([]);
    expect((await list(w.desk)).map((x) => x.id)).not.toContain(f.id);
    const [closed] = await list(w.desk, 'ended');
    expect(closed).toMatchObject({ id: f.id, note: 'Diambil adiknya', endedBy: 'desk' });
    expect((await list(w.rani, 'ended'))[0]).toMatchObject({ note: '', client: null });
    expect((await w.desk.post(`${path}/${f.id}/owner`, { clientId: null })).body).toMatchObject({ code: 'found_ended' });
    expect((await w.desk.post(`${path}/${f.id}/end`, { state: 'gone', note: '' })).body).toMatchObject({ code: 'found_ended' });
  });

  it('belong to one outlet, and refuse an impossible day, an empty name and an unknown client', async () => {
    const id = await add(w.desk, 'Pengisi daya');
    const other = `/v1/branches/${w.other}/found`;
    expect((await w.rani.get(other)).status).toBeGreaterThanOrEqual(403);
    expect(ok(await w.owner.get(other)).items).toEqual([]);
    expect((await w.owner.post(`${other}/${id}/end`, { state: 'gone', note: '' })).status).toBe(404);
    expect((await w.owner.post(`${other}/${id}/owner`, { clientId: null })).status).toBe(404);
    for (const foundOn of [day(1), day(-61)]) expect((await w.desk.post(path, { what: 'Topi', place: '', foundOn, clientId: null })).body).toMatchObject({ code: 'invalid_date' });
    expect((await w.desk.post(path, { what: '  ', place: '', foundOn: day(0), clientId: null })).status).toBe(422);
    expect((await w.desk.post(path, { what: 'Topi', place: '', foundOn: day(0), clientId: 'cli_nobody' })).status).toBe(404);
  });
});
