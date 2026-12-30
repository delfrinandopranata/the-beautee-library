import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ok } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, day, pick, sql, type World, world } from './helpers.ts';

let w: World;
let path: string;
type Who = { get: (path: string) => Promise<any>; post: (path: string, body?: unknown) => Promise<any> };
const OFF = [{ kind: 'off', starts: 0, ends: 1440 }];
const SHIFT = [
  { kind: 'work', starts: 540, ends: 900 },
  { kind: 'break', starts: 720, ends: 750 },
];
const set = async (staff: string, n: number, entries: object[]) => ok(await w.manager.post(`/v1/branches/${w.branch}/team/${staff}/exceptions`, { date: day(n), entries }));
const list = async (who: Who) => ok(await who.get(path)).covers as any[];
const ask = async (n: number, note = '') => ok(await w.rani.post(path, { date: day(n), note })).id as string;
const act = (who: Who, id: string, what: string, body: object = {}) => who.post(`${path}/${id}/${what}`, body);
const told = (id: string, what: string) =>
  sql('SELECT user_id, read_at FROM notifications WHERE event_id > ? AND event_id < ? ORDER BY user_id', `cover:${id}:${what}:`, `cover:${id}:${what};`);
const hours = async (n: number) => {
  const { people } = ok(await w.manager.get(`/v1/branches/${w.branch}/roster?from=${day(n)}`));
  return [w.staff.rani, w.staff.mira].map((id) => people.find((p: any) => p.id === id).days[0].entries.map((e: any) => [e.kind, e.starts, e.ends]));
};

beforeAll(async () => {
  w = await world();
  path = `/v1/branches/${w.branch}/shift-covers`;
});
beforeEach(() => sql('DELETE FROM shift_covers'));

describe('cover for a shift (TBL-031)', () => {
  it('goes from the request over the offer of a free colleague to new hours, once a manager agrees', async () => {
    await set(w.staff.rani, 20, SHIFT);
    await set(w.staff.mira, 20, OFF);
    const booked = await bookDesk(w, at(20, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const visit = booked.body.visitId ?? booked.body.id;
    const id = await ask(20, '  Bisa tukar?  ');
    await drain();
    expect((await told(id, 'asked')).map((n) => n.user_id)).toEqual(['usr_mira']);
    expect((await w.rani.post(path, { date: day(20), note: '' })).body.code).toBe('cover_asked');
    expect((await list(w.mira))[0]).toMatchObject({ id, note: 'Bisa tukar?', taker: null, mine: false, takes: true, entries: SHIFT });
    expect((await list(w.rani))[0]).toMatchObject({ mine: true, takes: false });
    expect((await list(w.manager))[0]).toMatchObject({ mine: false, takes: false });
    // Reception neither plans the roster nor has a shift to give.
    expect(await list(w.desk)).toEqual([]);

    expect((await act(w.manager, id, 'decide', { approve: true })).body.code).toBe('cover_answered');
    expect((await act(w.rani, id, 'offer')).status).toBe(403);
    ok(await act(w.mira, id, 'offer'));
    expect((await act(w.mira, id, 'offer')).body.code).toBe('cover_answered');
    expect((await told(id, 'asked'))[0]?.read_at).not.toBeNull();
    expect((await told(id, 'waits')).map((n) => n.user_id)).toContain('usr_manager');
    expect((await list(w.mira))[0]).toMatchObject({ offered: true, takes: false });
    expect((await hours(20))[0]).toEqual(SHIFT.map((e) => [e.kind, e.starts, e.ends]));

    expect((await act(w.mira, id, 'decide', { approve: true })).status).toBe(403);
    const done = ok(await act(w.manager, id, 'decide', { approve: true }));
    expect(done.affected.map((v: any) => v.id)).toEqual([visit]);
    expect(await hours(20)).toEqual([[['off', 0, 1440]], SHIFT.map((e) => [e.kind, e.starts, e.ends])]);
    expect(await list(w.manager)).toEqual([]);
    expect((await told(id, 'waits')).every((n) => n.read_at !== null)).toBe(true);
    const news = await sql("SELECT user_id FROM notifications WHERE kind = 'shift_day' AND json_extract(params, '$.from') = ? AND read_at IS NULL ORDER BY user_id", day(20));
    expect(news.map((n) => n.user_id)).toEqual(['usr_mira', 'usr_rani']);
    expect((await act(w.manager, id, 'decide', { approve: false })).body.code).toBe('cover_answered');
  });

  it('leaves out who already works or is on leave that day', async () => {
    await set(w.staff.rani, 21, SHIFT);
    await set(w.staff.mira, 21, SHIFT);
    const id = await ask(21);
    await drain();
    expect(await told(id, 'asked')).toEqual([]);
    expect(await list(w.mira)).toEqual([]);
    expect((await act(w.mira, id, 'offer')).body.code).toBe('cover_not_free');
    await set(w.staff.mira, 21, OFF);
    await sql(
      "INSERT INTO leave_requests (id, staff_id, branch_id, kind, date_from, date_to, state) VALUES ('lv_cover', ?, ?, 'annual', ?, ?, 'approved')",
      w.staff.mira,
      w.branch,
      day(21),
      day(21),
    );
    expect(await list(w.mira)).toEqual([]);
    expect((await act(w.mira, id, 'offer')).body.code).toBe('cover_not_free');
    await sql("DELETE FROM leave_requests WHERE id = 'lv_cover'");
    expect(await list(w.mira)).toHaveLength(1);
  });

  it('refuses a day without a shift, one that passed and one that does not exist', async () => {
    await set(w.staff.rani, 22, OFF);
    expect((await w.rani.post(path, { date: day(22), note: '' })).body.code).toBe('cover_no_shift');
    expect((await w.rani.post(path, { date: day(-1), note: '' })).status).toBe(422);
    expect((await w.rani.post(path, { date: '2027-02-30', note: '' })).status).toBe(422);
    expect((await w.rani.post(path, { date: day(61), note: '' })).status).toBe(422);
    expect((await w.owner.post(path, { date: day(22), note: '' })).status).toBe(403);
    expect((await act(w.mira, 'cov_none', 'offer')).status).toBe(404);
  });

  it('an offer can be taken back, a request withdrawn or declined, and the hours stay', async () => {
    await set(w.staff.rani, 23, SHIFT);
    await set(w.staff.mira, 23, OFF);
    const id = await ask(23);
    ok(await act(w.mira, id, 'offer'));
    ok(await act(w.mira, id, 'withdraw'));
    expect((await list(w.manager))[0]).toMatchObject({ id, taker: null });
    // A second offer is news again.
    ok(await act(w.mira, id, 'offer'));
    expect((await told(id, 'waits')).filter((n) => n.user_id === 'usr_manager' && n.read_at === null)).toHaveLength(1);
    ok(await act(w.manager, id, 'decide', { approve: false }));
    expect((await told(id, 'declined')).map((n) => n.user_id)).toEqual(['usr_mira', 'usr_rani']);
    // After that the same day can be asked for again, and withdrawn by whoever asked only.
    const again = await ask(23);
    expect((await act(w.mira, again, 'withdraw')).status).toBe(404);
    ok(await act(w.rani, again, 'withdraw'));
    expect(await list(w.manager)).toEqual([]);
    expect(await hours(23)).toEqual([SHIFT.map((e) => [e.kind, e.starts, e.ends]), [['off', 0, 1440]]]);
  });

  it('does not move a shift that changed after the offer, or onto someone who works by now', async () => {
    await set(w.staff.rani, 24, SHIFT);
    await set(w.staff.mira, 24, OFF);
    const id = await ask(24);
    ok(await act(w.mira, id, 'offer'));
    await set(w.staff.rani, 24, [{ kind: 'work', starts: 540, ends: 1080 }]);
    expect((await act(w.manager, id, 'decide', { approve: true })).body.code).toBe('cover_changed');
    await set(w.staff.rani, 24, SHIFT);
    await set(w.staff.mira, 24, [{ kind: 'work', starts: 600, ends: 660 }]);
    expect((await act(w.manager, id, 'decide', { approve: true })).body.code).toBe('swap_busy');
    expect((await hours(24))[0]).toEqual(SHIFT.map((e) => [e.kind, e.starts, e.ends]));
    expect((await w.owner.post(`/v1/branches/${w.other}/shift-covers/${id}/decide`, { approve: false })).status).toBe(404);
  });
});
