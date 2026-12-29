import { beforeAll, describe, expect, it } from 'vitest';
import { ok, openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, member, sql, type World, world } from './helpers.ts';

let w: World;
let path: string;
beforeAll(async () => {
  openDay();
  w = await world();
  path = `/v1/branches/${w.branch}/board`;
});
const day = (days: number) => new Date((at(days, '12:00') + 7 * 3600) * 1000).toISOString().slice(0, 10);
const board = async (who: { get: (path: string) => Promise<any> }) => ok(await who.get(path)).notes as any[];
const told = async (id: string) => (await sql('SELECT user_id, read_at FROM notifications WHERE event_id LIKE ? ORDER BY user_id', `board:${id}:%`)) as any[];

describe('the team board of an outlet (TBL-051)', () => {
  it('tells the whole team, and shows whoever manages it who has not read a note', async () => {
    await member('elsewhere', [{ role: 'practitioner', branchId: w.other }]);
    const { id } = ok(await w.manager.post(path, { body: '  Besok buka jam 10.\nHarap datang lebih awal.  ', until: day(2) }));
    await drain();
    const people = (await told(id)).map((n) => n.user_id);
    expect(people).toEqual(expect.arrayContaining(['usr_desk', 'usr_mira', 'usr_owner', 'usr_rani']));
    // Neither the author nor someone of another outlet.
    expect(people).not.toContain('usr_manager');
    expect(people).not.toContain('usr_elsewhere');

    const [seen] = await board(w.mira);
    expect(seen).toMatchObject({ id, body: 'Besok buka jam 10.\nHarap datang lebih awal.', until: day(2), by: 'manager', mine: false, read: false, readers: null });
    ok(await w.mira.post(`${path}/${id}/read`, {}));
    ok(await w.mira.post(`${path}/${id}/read`, {}));
    expect((await board(w.mira))[0].read).toBe(true);
    expect((await told(id)).find((n) => n.user_id === 'usr_mira').read_at).not.toBeNull();

    const [own] = await board(w.manager);
    expect(own).toMatchObject({ mine: true, read: true });
    expect(own.readers.read).toBe(1);
    expect(own.readers.waiting).toEqual(expect.arrayContaining(['desk', 'rani']));
    for (const name of ['mira', 'manager', 'owner', 'elsewhere']) expect(own.readers.waiting).not.toContain(name);
    expect(own.readers.of).toBe(own.readers.waiting.length + 1);
  });

  it('is written and cleared by managers only, and belongs to one outlet', async () => {
    const [{ id }] = await board(w.manager);
    expect((await w.desk.post(path, { body: 'Halo', until: day(1) })).status).toBe(403);
    expect((await w.mira.post(`${path}/${id}/remove`, {})).status).toBe(403);
    const other = `/v1/branches/${w.other}/board`;
    expect((await w.mira.get(other)).status).toBeGreaterThanOrEqual(403);
    expect(ok(await w.owner.get(other)).notes).toEqual([]);
    expect((await w.owner.post(`${other}/${id}/read`, {})).status).toBe(404);
    expect((await w.owner.post(`${other}/${id}/remove`, {})).body).toMatchObject({ code: 'not_found' });
    ok(await w.manager.post(`${path}/${id}/remove`, {}));
    expect(await board(w.mira)).toEqual([]);
    expect((await told(id)).every((n) => n.read_at)).toBe(true);
    expect((await w.manager.post(`${path}/${id}/remove`, {})).body).toMatchObject({ code: 'not_found' });
    expect((await w.rani.post(`${path}/${id}/read`, {})).status).toBe(404);
  });

  it('tells nobody of a note that was taken down at once', async () => {
    const { id } = ok(await w.manager.post(path, { body: 'Salah tulis', until: day(0) }));
    ok(await w.manager.post(`${path}/${id}/remove`, {}));
    await drain();
    expect(await told(id)).toEqual([]);
  });

  it('refuses an empty note, a day that has passed or is far away, and an eleventh note', async () => {
    expect((await w.manager.post(path, { body: '   ', until: day(1) })).status).toBe(422);
    expect((await w.manager.post(path, { body: 'x'.repeat(601), until: day(1) })).status).toBe(422);
    for (const until of [day(-1), day(61)]) expect((await w.manager.post(path, { body: 'Halo', until })).body).toMatchObject({ code: 'invalid_date' });
    for (let i = 0; i < 10; i++) ok(await w.manager.post(path, { body: `Catatan ${i}`, until: day(0) }));
    expect((await w.manager.post(path, { body: 'Satu lagi', until: day(0) })).body).toMatchObject({ code: 'board_full' });
  });

  it('drops a note after its last day at the outlet', async () => {
    expect(await board(w.rani)).toHaveLength(10);
    // It is ten in the morning: the day ends in 14 hours.
    pass(13 * 60);
    expect((await sql('SELECT COUNT(*) AS n FROM team_notes WHERE removed_at IS NULL AND last_day >= ?', day(0)))[0]?.n).toBe(10);
    pass(2 * 60);
    const late = await member('late', [{ role: 'reception', branchId: w.branch }]);
    expect(await board(late)).toEqual([]);
  });
});
