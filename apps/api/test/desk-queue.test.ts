import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDay } from './care-helpers.ts';
import { guest, key, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  // Visits stay within one day, so late in the evening the second guest would have no time left.
  openDay();
  w = await world();
  // Walk-ins happen now, so this outlet is open around the clock.
  const all = [0, 1, 2, 3, 4, 5, 6];
  await w.owner.put(`/v1/branches/${w.branch}/hours`, { hours: all.map((weekday) => ({ weekday, opens: 0, closes: 1440 })) });
  for (const s of [w.staff.rani, w.staff.mira])
    await w.owner.put(`/v1/branches/${w.branch}/team/${s}/roster`, { from: '2024-01-01', rules: all.map((weekday) => ({ weekday, kind: 'work', starts: 0, ends: 1440 })) });
});
afterAll(() => void vi.useRealTimers());
const path = (p = '') => `/v1/branches/${w.branch}/queue${p}`;
const add = async (name: string, extra: object = {}) => (await w.desk.post(path(), { name, selections: [pick(w.service.cut)], ...extra })).body;
const queue = async () => (await w.desk.get(path())).body;

describe('walk-ins and queue (TBL-045)', () => {
  it('two desks giving out the last chair cannot both confirm', async () => {
    await w.manager.post(`/v1/branches/${w.branch}/blocks`, {
      resourceId: w.unit.chair2,
      kind: 'maintenance',
      starts: Math.floor(Date.now() / 1000) - 60,
      ends: Math.floor(Date.now() / 1000) + 7200,
      reason: 'Broken',
    });
    const second = await member('desk2', [{ role: 'reception', branchId: w.branch }]);
    const [a, b] = [await add('Putri'), await add('Laras')];
    const start = (who: typeof w.desk, id: string) => who.post(path(`/${id}/start`), { selections: [pick(w.service.cut)], termsExplained: true });
    const r = await Promise.all([start(w.desk, a.id), start(second, b.id)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(r.find((x) => x.status === 409)?.body.code).toMatch(/slot_unavailable|resource_conflict/);
    expect((await sql("SELECT COUNT(*) AS n FROM visits WHERE state = 'arrived' AND source = 'walk_in'"))[0].n).toBe(1);
    // The guest who could not be seated is still in line with a realistic time.
    const q = await queue();
    expect(q.tickets).toHaveLength(1);
    expect(q.tickets[0].estimate - q.asOf).toBeGreaterThan(60 * 60);
    expect(q.capacity.places.free).toBe(0);
    await w.desk.post(path(`/${q.tickets[0].id}/leave`));
  });

  it('the public board shows numbers and times but no names', async () => {
    await add('Citra Rahasia', { phone: '+62 812 9999 0000' });
    // The desk needs the number to find the client this guest already is.
    expect((await queue()).tickets[0].phone).toBe('+62 812 9999 0000');
    expect((await w.rani.get(path())).body.tickets?.[0]?.phone ?? '').toBe('');
    const board = await (await guest()).get('/v1/queue/kemang');
    expect(board.body.waiting).toHaveLength(1);
    expect(board.body.waiting[0].estimate).toBeTypeOf('number');
    expect(JSON.stringify(board.body)).not.toMatch(/Citra|9999|Haircut|Potong/);
    expect((await (await guest()).get('/v1/queue/nowhere')).status).toBe(404);
  });

  it('calls in order, and out of order only with a reason', async () => {
    const mine = await add('Dian');
    const call = (body: object) => w.desk.post(path(`/${mine.id}/call`), body);
    expect((await call({})).body.code).toBe('earlier_waiting');
    expect((await call({ skipReason: 'away' })).body).toEqual({ state: 'called', number: mine.number });
    expect((await call({ skipReason: 'away' })).body.code).toBe('ticket_closed');
    expect((await (await guest()).get('/v1/queue/kemang')).body.called).toEqual([mine.number]);
    expect((await w.desk.post(path(`/${mine.id}/return`))).body.state).toBe('waiting');
  });

  it('plans each guest around the guests before them, and lets the desk correct a time', async () => {
    const q = await queue();
    const [first, second] = q.tickets;
    expect(second.estimate).toBeGreaterThan(first.estimate);
    const at = q.asOf + 5400;
    await w.desk.post(path(`/${second.id}/estimate`), { at });
    const after = (await queue()).tickets.find((t: any) => t.id === second.id);
    expect([after.estimate, after.byHand]).toEqual([at, true]);
  });

  it('numbers guests once each, even when two desks add at the same moment', async () => {
    const k = key();
    const body = { name: 'Eka', selections: [] };
    const [a, b] = [await w.desk.post(path(), body, k), await w.desk.post(path(), body, k)];
    expect(b.body).toEqual(a.body);
    const more = await Promise.all([w.desk.post(path(), { ...body, name: 'Fitri' }), w.manager.post(path(), { ...body, name: 'Gita' })]);
    const numbers = (await sql('SELECT number FROM queue_tickets')).map((x) => x.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    for (const r of more.filter((x) => x.status !== 201)) expect(r.body.code).toMatch(/try_again|already_exists/);
  });

  it('is closed to other outlets and roles', async () => {
    const outsider = await member('ubudq', [{ role: 'reception', branchId: w.other }]);
    const t = (await queue()).tickets[0];
    expect((await outsider.get(path())).status).toBe(403);
    expect((await outsider.post(`/v1/branches/${w.other}/queue/${t.id}/call`, {})).status).toBe(404);
    expect((await w.finance.get(path())).status).toBe(403);
    expect((await w.rani.post(path(`/${t.id}/leave`))).status).toBe(403);
  });
});
