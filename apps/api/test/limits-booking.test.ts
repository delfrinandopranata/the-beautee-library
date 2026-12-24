import { beforeAll, describe, expect, it } from 'vitest';
import { ok } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, bookOnline, type Client, CUT, contact, day, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const u = (path: string, branch = w.branch) => `/v1/branches/${branch}/${path}`;
const week = (opens: number, closes: number) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens, closes }));
const cut = (staff: string | null = w.staff.rani) => [pick(w.service.cut, staff)];
const flags = async (visitId: string) =>
  (await sql("SELECT reason, source, resource_id FROM interventions WHERE visit_id = ? AND state = 'open' ORDER BY reason, source", visitId)) as any[];
const booked = async (start: number, selections: object[] = cut()) => ok(await bookDesk(w, start, selections)).visitId as string;

/** Hold a time as a client, let the salon change something, then confirm. */
async function heldWhile(start: number, date: string, change: () => Promise<unknown>, selections = cut()): Promise<string> {
  const c: Client = await guest();
  const q = ok(await c.ask('/v1/availability', { branchId: w.branch, selections, date }));
  const h = ok(await c.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: `at_${start}` }));
  await change();
  ok(await c.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.quote.policyId, acceptTotal: q.quote.total }));
  await drain();
  return h.holdId;
}

describe('changes made while a time is only held', () => {
  it('a day off, a shorter week and a pause show up once the client confirms', async () => {
    const off = await heldWhile(at(3, '10:00'), day(3), async () =>
      ok(await w.manager.post(u(`team/${w.staff.rani}/exceptions`), { date: day(3), entries: [{ kind: 'off', starts: 0, ends: 1440 }] })),
    );
    expect(await flags(off)).toEqual([{ reason: 'roster', source: `roster:${w.staff.rani}`, resource_id: w.staff.rani }]);
    const paused = await heldWhile(at(4, '10:00'), day(4), async () => ok(await w.manager.post(u(`team/${w.staff.rani}/assign`), { active: false })));
    expect((await flags(paused)).map((f) => f.source)).toEqual([`assignment:${w.staff.rani}`]);
    ok(await w.manager.post(u(`team/${w.staff.rani}/assign`), { active: true }));
    expect(await flags(paused)).toEqual([]);
    const shorter = await heldWhile(at(5, '16:00'), day(5), async () => ok(await w.owner.put(u('hours'), { hours: week(540, 900) })));
    expect((await flags(shorter)).map((f) => f.source)).toEqual(['hours:check']);
    ok(await w.owner.put(u('hours'), { hours: week(540, 1080) }));
    expect(await flags(shorter)).toEqual([]);
    ok(await w.desk.post(u(`visits/${shorter}/close`), { reason: 'client', version: 2, note: '' }));
  });

  it('a time that still fits is left alone, and one already on the list is not listed twice', async () => {
    const fine = await heldWhile(at(6, '10:00'), day(6), async () =>
      ok(await w.manager.post(u(`team/${w.staff.rani}/exceptions`), { date: day(6), entries: [{ kind: 'work', starts: 540, ends: 780, note: '' }] })),
    );
    expect(await flags(fine)).toEqual([]);
    const id = await booked(at(7, '10:00'));
    ok(await w.manager.post(u(`team/${w.staff.rani}/exceptions`), { date: day(7), entries: [{ kind: 'off', starts: 0, ends: 1440 }] }));
    await drain();
    expect((await flags(id)).length).toBe(1);
  });
});

describe('a closure in the same moment as a move', () => {
  it('leaves no visit on a closed date without a flag', async () => {
    for (let i = 0; i < 6; i++) {
      const id = await booked(at(10 + i, '10:00'), cut(w.staff.mira));
      const target = at(20 + i, '10:00');
      const [moved, closed] = await Promise.all([
        w.desk.post(u(`visits/${id}/move`), { start: target, version: (await sql('SELECT version FROM visits WHERE id = ?', id))[0].version }),
        w.manager.post(u('closures'), { dateFrom: day(20 + i), dateTo: day(20 + i), reasonId: 'Libur', reasonEn: 'Holiday' }),
      ]);
      expect(closed.status).toBe(201);
      await drain();
      const { starts } = (await sql('SELECT starts FROM visits WHERE id = ?', id))[0];
      expect(starts === target).toBe(moved.status === 200);
      expect((await flags(id)).map((f) => f.source)).toEqual(starts === target ? [closed.body.id] : []);
    }
  });
});

describe('shorter opening hours and a nearer horizon', () => {
  it('says how many visits end up outside, saves only when that number is accepted, and lists them', async () => {
    const late = await booked(at(30, '16:30'), cut(w.staff.mira));
    const early = await booked(at(30, '09:30'), cut(w.staff.mira));
    const hours = week(540, 1000);
    const ask = await w.owner.put(u('hours'), { hours });
    expect([ask.status, ask.body.code, ask.body.details]).toEqual([409, 'visits_outside', { count: 1 }]);
    expect((await sql('SELECT MAX(closes) AS c FROM branch_hours WHERE branch_id = ?', w.branch))[0].c).toBe(1080);
    expect((await w.owner.put(u('hours'), { hours, acceptOutside: 2 })).body.details).toEqual({ count: 1 });
    const done = ok(await w.owner.put(u('hours'), { hours, acceptOutside: 1 }));
    expect(done.affected.map((v: any) => v.id)).toEqual([late]);
    expect(await flags(early)).toEqual([]);
    const listed = ok(await w.desk.get(u('interventions'))).items.filter((i: any) => i.visitId === late);
    expect(listed.map((i: any) => i.reason)).toEqual(['hours']);
    expect(ok(await w.desk.get(u(`visits/${late}`))).attention.map((a: any) => a.reason)).toEqual(['hours']);
    // Saving the same hours again asks nothing and adds nothing. Longer hours take the visit off the list.
    ok(await w.owner.put(u('hours'), { hours }));
    expect((await flags(late)).length).toBe(1);
    ok(await w.owner.put(u('hours'), { hours: week(540, 1080) }));
    expect(await flags(late)).toEqual([]);
  });

  it('the same for how far ahead people can book, while a series may reach further', async () => {
    const far = await booked(at(50, '10:00'), cut(w.staff.mira));
    const series = await booked(at(51, '10:00'), cut(w.staff.mira));
    await sql('UPDATE visits SET series_id = NULL WHERE id = ?', series);
    const s = ok(await w.owner.get(u('settings'))).settings;
    const ask = await w.owner.put(u('settings'), { ...s, horizonDays: 40 });
    expect([ask.body.code, ask.body.details]).toEqual(['visits_outside', { count: 2 }]);
    const done = ok(await w.owner.put(u('settings'), { ...s, horizonDays: 40, acceptOutside: 2 }));
    expect(done.affected.map((v: any) => v.id)).toEqual([far, series]);
    expect(ok(await w.desk.get(u('interventions'))).items.filter((i: any) => i.reason === 'horizon').length).toBe(2);
    ok(await w.owner.put(u('settings'), { ...s, version: done.version, horizonDays: 60 }));
    expect(await flags(far)).toEqual([]);
    // Other settings never ask.
    ok(await w.owner.put(u('settings'), { ...s, version: done.version + 1, horizonDays: 60, city: 'Jakarta' }));
  });
});

describe('what clients and the menu may ask for', () => {
  it('a client starts only at a time on offer, the desk may book in between', async () => {
    const c = await guest();
    const q = ok(await c.ask('/v1/availability', { branchId: w.branch, selections: cut(), date: day(33) }));
    const hold = (start: number) => c.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: `at_${start}` });
    for (const start of [at(33, '10:07'), at(33, '10:00') + 20]) expect([(await hold(start)).status, (await hold(start)).body.code]).toEqual([422, 'start_not_offered']);
    const h = ok(await hold(at(33, '10:00')));
    const b = ok(await c.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.quote.policyId, acceptTotal: q.quote.total }));
    c.visitToken = b.token;
    expect((await c.post(`/v1/bookings/${b.visitId}/move`, { start: at(33, '14:07'), version: 2 })).body.code).toBe('start_not_offered');
    expect((await c.post(`/v1/bookings/${b.visitId}/move`, { start: at(33, '14:00'), version: 2 })).status).toBe(200);
    expect((await bookDesk(w, at(34, '10:07'), cut())).status).toBe(201);
  });

  it('a client who has arrived cancels with reception, not online', async () => {
    const c = await guest();
    const b = ok(await bookOnline(w, c, at(35, '10:00'), cut()));
    await sql("UPDATE visits SET state = 'arrived', version = version + 1 WHERE id = ?", b.visitId);
    const r = await c.post(`/v1/bookings/${b.visitId}/cancel`, { version: 3, acceptFee: 0 });
    expect([r.status, r.body.code]).toEqual([409, 'already_here']);
    expect((await sql('SELECT state FROM visits WHERE id = ?', b.visitId))[0].state).toBe('arrived');
    ok(await w.desk.post(u(`visits/${b.visitId}/close`), { reason: 'client', version: 3, note: '' }));
  });

  it('a step cannot use the same kind of place twice', async () => {
    const stages = [{ ...CUT.stages[0], needs: [{ kind: 'person' }, { kind: 'chair' }, { kind: 'chair' }] }];
    const { id } = (await sql('SELECT id FROM categories LIMIT 1'))[0];
    const r = await w.owner.post('/v1/services', { slug: 'dua-kursi', categoryId: id, branchIds: [w.branch], content: { ...CUT, stages } });
    expect([r.status, r.body.code]).toEqual([422, 'need_repeated']);
  });
});
