import { toInstant } from '@tbl/domain';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { booked, ok, openDay } from './care-helpers.ts';
import { at, bookDesk, contact, day, guest, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  // Services and terms start an hour ago, so a clock that runs behind still finds them.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() - 3_600_000);
  w = await world();
  vi.useRealTimers();
  openDay();
  await signedIn();
});
const base = () => `/v1/branches/${w.branch}`;
const signedIn = () => sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());

describe('a held time that runs out', () => {
  const hold = async (start: number) => {
    const g = await guest();
    const q = ok(await g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(3) })).quote;
    const h = ok(await g.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${start}` }));
    return { g, confirm: () => g.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total }) };
  };

  it('goes to exactly one guest when the late confirmation meets a new booking', async () => {
    // The database clock decides, and nobody may shorten a hold. So this one is made by a Worker whose clock is behind.
    const keep = Date.now();
    vi.useRealTimers();
    const real = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    const [{ seconds }] = (await sql('SELECT hold_seconds AS seconds FROM branches WHERE id = ?', w.branch)) as [{ seconds: number }];
    vi.setSystemTime(real - (seconds - 3) * 1000);
    const start = at(3, '09:00');
    const h = await hold(start);
    expect((await bookDesk(w, start, [pick(w.service.cut, w.staff.rani)])).body.code).toBe('slot_unavailable');
    await new Promise((done) => setTimeout(done, 3500));
    vi.setSystemTime(real + 5000);
    const all = await Promise.all([h.confirm(), bookDesk(w, start, [pick(w.service.cut, w.staff.rani)])]);
    expect(all.map((r) => r.status)).toEqual([409, 201]);
    expect((await sql("SELECT COUNT(*) AS n FROM visits WHERE starts = ? AND state = 'confirmed'", start))[0].n).toBe(1);
    vi.setSystemTime(keep);
  });
});

describe('the free limit', () => {
  it('is free up to the last second, late from the next, also when the limit falls around midnight', async () => {
    await sql('UPDATE branch_hours SET opens = 0, closes = 1440 WHERE branch_id = ?', w.branch);
    await sql('UPDATE roster_rules SET starts = 0, ends = 1440');
    for (const start of [at(4, '00:00'), at(4, '00:15'), at(5, '22:45')]) {
      const v = await booked(w, start, [pick(w.service.cut, w.staff.rani)]);
      const fees = async () => ok(await w.desk.get(`${base()}/visits/${v.id}`)).outcomes;
      const keep = Date.now();
      vi.setSystemTime((start - 86_400) * 1000);
      await signedIn();
      expect((await fees()).client).toMatchObject({ late: false, fee: 0 });
      vi.setSystemTime((start - 86_399) * 1000);
      expect((await fees()).client).toMatchObject({ late: true, fee: 90_000 });
      // The amount a person saw before the limit is not swapped for another one behind their back.
      expect((await w.desk.post(`${base()}/visits/${v.id}/close`, { reason: 'client', version: 2, acceptFee: 0 })).body.code).toBe('fee_changed');
      vi.setSystemTime((start + 15 * 60 - 1) * 1000);
      await signedIn();
      expect((await w.desk.post(`${base()}/visits/${v.id}/close`, { reason: 'no_show', version: 2 })).body.code).toBe('grace_period');
      vi.setSystemTime((start + 15 * 60) * 1000);
      expect(ok(await w.desk.post(`${base()}/visits/${v.id}/close`, { reason: 'no_show', version: 2 })).fee).toBe(180_000);
      vi.setSystemTime(keep);
      await signedIn();
    }
  });
});

describe('Kuala Lumpur, one hour ahead of Jakarta', () => {
  it('keeps the calendar day, the opening hours and the closure of its own zone', async () => {
    const kl = 'Asia/Kuala_Lumpur';
    await sql('UPDATE branches SET time_zone = ? WHERE id = ?', kl, w.branch);
    await sql('UPDATE branch_hours SET opens = 0, closes = 120 WHERE branch_id = ?', w.branch);
    await sql('INSERT INTO branch_closures (id, branch_id, date_from, date_to) VALUES (?, ?, ?, ?)', 'clo_kl', w.branch, day(9), day(9));
    const g = await guest();
    const ask = async (n: number) => ok(await g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(n) }));
    // Midnight in Kuala Lumpur is still 23:00 on the day before in Jakarta.
    const midnight = toInstant(day(10), 0, kl);
    expect(midnight).toBe(at(9, '23:00'));
    expect((await ask(10)).slots[0].start).toBe(midnight);
    expect(await ask(9)).toMatchObject({ slots: [], next: [day(10), day(11), day(12)] });
    const v = await booked(w, midnight, [pick(w.service.cut, w.staff.rani)]);
    const seen = async (n: number) => ok(await w.desk.get(`${base()}/calendar?from=${toInstant(day(n), 0, kl)}&to=${toInstant(day(n + 1), 0, kl)}`)).visits.map((x: any) => x.id);
    expect(await seen(10)).toContain(v.id);
    expect(await seen(9)).not.toContain(v.id);
  });
});
