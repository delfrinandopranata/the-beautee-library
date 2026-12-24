import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { begin, booked, ok, work } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { at, day, now, pick, sql, type World, world } from './helpers.ts';
import { feature, past, tick } from './insight-helpers.ts';

/** A salon shortly before New Year. Only the clock of the Worker moves. */
let w: World;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2029-12-20T10:00:00+07:00'));
  w = await world();
});
afterAll(() => {
  vi.useRealTimers();
});
const u = (path: string) => `/v1/branches/${w.branch}/${path}`;

describe('handing a service to a colleague', () => {
  it('puts those on shift first and says who is not, without forbidding it', async () => {
    const third = ok(await w.owner.post(u('team'), { name: 'Ayu', slug: 'ayu' })).id as string;
    ok(await w.owner.put(u(`team/${third}/skills`), { skills: [{ serviceId: w.service.cut, validFrom: '2024-01-01' }] }));
    const v = await booked(w, at(0, '10:15'), [pick(w.service.cut, w.staff.rani)]);
    const colleagues = async () => (await work(w.rani, v)).items[0].colleagues;
    // Ayu comes first by name, but has no shift.
    expect(await colleagues()).toEqual([
      { id: w.staff.mira, name: 'Mira', onShift: true },
      { id: third, name: 'Ayu', onShift: false },
    ]);
    // Leave and a break count as away.
    await sql(
      "INSERT INTO blocks (id, branch_id, resource_id, kind, starts, ends, reason, created_by) VALUES ('blk_x', ?, ?, 'leave', ?, ?, 'leave', 'x')",
      w.branch,
      w.staff.mira,
      now(),
      now() + 86_400,
    );
    expect((await colleagues()).map((c: any) => c.onShift)).toEqual([false, false]);
    await sql("UPDATE blocks SET released_at = 1 WHERE id = 'blk_x'");
    await begin(w, w.rani, v);
    ok(await w.rani.post(`${v.care}/handoff`, { itemId: (await work(w.rani, v)).items[0].id, fromStaffId: w.staff.rani, toStaffId: third, note: '' }));
    expect((await sql('SELECT staff_id FROM visit_items WHERE visit_id = ?', v.id))[0].staff_id).toBe(third);
  });
});

describe('leave across New Year', () => {
  it('takes each day from the year it falls in', async () => {
    const { days, id } = ok(await w.rani.post(u('leave'), { kind: 'annual', from: '2029-12-30', to: '2030-01-04' }));
    expect(days).toBe(6);
    expect(ok(await w.rani.get(u('my-time'))).balance).toMatchObject({ year: 2029, taken: 0, waiting: 2 });
    ok(await w.manager.post(u(`leave/${id}/decide`), { approve: true }));
    expect(ok(await w.rani.get(u('my-time'))).balance).toMatchObject({ year: 2029, taken: 2, waiting: 0 });
    const taken = async (from: string, to: string) => ok(await w.manager.get(u(`attendance?from=${from}&to=${to}`))).people.find((p: any) => p.id === w.staff.rani).taken;
    expect([await taken('2029-12-01', '2029-12-31'), await taken('2030-01-01', '2030-01-14')]).toEqual([2, 4]);
  });

  it('days off in the roster stay out of both years', async () => {
    // 31 December 2029 is a Monday, 1 January 2030 a Tuesday.
    const rules = [0, 1, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts: 540, ends: 1080 }));
    ok(await w.manager.put(u(`team/${w.staff.mira}/roster`), { from: day(1), rules }));
    expect(ok(await w.mira.post(u('leave'), { kind: 'annual', from: '2029-12-31', to: '2030-01-02' })).days).toBe(2);
    expect(await sql('SELECT days, days_next FROM leave_requests WHERE staff_id = ?', w.staff.mira)).toEqual([{ days: 2, days_next: 1 }]);
  });
});

describe('a birthday on 29 February', () => {
  it('is greeted on the 28th in years without one, and on the day itself in a leap year', async () => {
    await feature(w, 'marketing');
    await sql("INSERT INTO followup_rules (branch_id, kind, enabled, days, message_id, message_en) VALUES (?, 'birthday', 1, 0, 'Selamat', 'Happy')", w.branch);
    const c = await account('Kabisat');
    await past(w, 20, { clientId: c.clientId });
    ok(await w.desk.post(u(`clients/${c.clientId}/marketing`), { granted: true, how: 'in_person' }));
    const privacy = ok(await c.get('/v1/me/privacy'));
    ok(await c.put('/v1/me/birthday', { birthday: { month: 2, day: 29 }, document: privacy.birthday.document }));
    const greeted = async (date: string) => {
      vi.setSystemTime(Date.parse(`${date}T10:00:00+07:00`));
      await tick();
      return (await sql("SELECT dedupe FROM outreach WHERE kind = 'birthday' ORDER BY dedupe")).map((r) => r.dedupe.slice(-4));
    };
    expect(await greeted('2030-02-27')).toEqual([]);
    expect(await greeted('2030-02-28')).toEqual(['2030']);
    expect(await greeted('2030-03-01')).toEqual(['2030']);
    expect(await greeted('2032-02-28')).toEqual(['2030']);
    expect(await greeted('2032-02-29')).toEqual(['2030', '2032']);
  });
});
