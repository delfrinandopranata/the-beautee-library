import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../src/core/db.ts';
import { runAllJobs } from '../src/core/jobs.ts';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, contact, day, guest, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const b = (path: string) => `/v1/branches/${w.branch}/${path}`;
const starts = async (n: number, staffId: string | null = null) =>
  (await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, staffId)], date: day(n) })).body.slots.map((s: any) => s.start) as number[];
const open = (visitId: string) => sql("SELECT reason, resource_id FROM interventions WHERE visit_id = ? AND state = 'open'", visitId);
const book = async (n: number, clock: string, staffId: string | null = w.staff.rani, extra: object = {}) => {
  const r = await bookDesk(w, at(n, clock), [pick(w.service.cut, staffId)], extra);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return (r.body.visitId ?? r.body.id) as string;
};
const week = (starts: number, ends: number) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts, ends }));

describe('own profile', () => {
  it('a practitioner reads and edits their own profile, which waits for approval', async () => {
    const mine = (await w.rani.get(b('my-profile'))).body.profile;
    expect(mine.id).toBe(w.staff.rani);
    const profile = { name: mine.name, slug: mine.slug, titleId: 'Penata rambut', titleEn: 'Stylist', bioId: '', bioEn: '', languages: [], specialties: [] };
    expect((await w.rani.put(b(`team/${w.staff.rani}`), { profile, profileState: 'published', version: mine.version })).status).toBe(200);
    expect((await w.rani.get(b('my-profile'))).body.profile).toMatchObject({ profileState: 'draft', title: { en: 'Stylist' } });
    expect((await w.rani.put(b(`team/${w.staff.mira}`), { profile, profileState: 'draft', version: 1 })).status).toBe(403);
    expect((await w.desk.get(b('my-profile'))).status).toBe(403);
    const team = (await w.desk.get(b('team'))).body;
    expect(team.people.find((p: any) => p.id === w.staff.mira).outlets).toContain(w.branch);
    expect(team.services.map((s: any) => s.id)).toContain(w.service.cut);
  });
});

describe('skills', () => {
  it('an expired skill blocks new times and flags later visits', async () => {
    const id = await book(12, '10:00');
    const skills = [w.service.colour, w.service.cut].map((serviceId) => ({
      serviceId,
      validFrom: '2024-01-01',
      validTo: serviceId === w.service.cut ? day(11) : null,
      evidence: 'Certificate',
    }));
    expect((await w.manager.put(b(`team/${w.staff.rani}/skills`), { skills })).status).toBe(200);
    expect(await open(id)).toEqual([{ reason: 'skill', resource_id: w.staff.rani }]);
    expect(await starts(12, w.staff.rani)).toEqual([]);
    expect((await starts(11, w.staff.rani)).length).toBeGreaterThan(0);
    await w.manager.put(b(`team/${w.staff.rani}/skills`), { skills: skills.map((s) => ({ ...s, validTo: null })) });
  });
});

describe('rosters', () => {
  it('a break in the middle of a service rejects the slot although the start is free, and flags the visit already there', async () => {
    const id = await book(9, '09:30');
    const r = await w.manager.post(b(`team/${w.staff.rani}/exceptions`), {
      date: day(9),
      entries: [
        { kind: 'work', starts: 540, ends: 1080 },
        { kind: 'break', starts: 600, ends: 630 },
      ],
    });
    expect(r.body.affected.map((v: any) => v.id)).toEqual([id]);
    expect(await open(id)).toHaveLength(1);
    const free = await starts(9, w.staff.rani);
    expect(free).not.toContain(at(9, '09:15'));
    expect(free).toContain(at(9, '10:30'));
    // Taking the break away settles the visit again.
    await w.manager.post(b(`team/${w.staff.rani}/exceptions`), { date: day(9), entries: [] });
    expect(await open(id)).toHaveLength(0);
  });
  it('refuses the same person in two outlets, travel time and time zones included', async () => {
    await w.owner.post(`/v1/branches/${w.other}/team/${w.staff.mira}/assign`, { active: true });
    // Ubud is an hour ahead: 19:00 there is 18:00 in Jakarta, when the shift ends. Travel takes another hour.
    const there = (starts: number) => w.owner.put(`/v1/branches/${w.other}/team/${w.staff.mira}/roster`, { from: day(0), rules: week(starts, starts + 120) });
    expect((await there(1140)).body.code).toBe('roster_other_outlet');
    expect((await there(1200)).status).toBe(200);
    const date = (starts: number) =>
      w.owner.post(`/v1/branches/${w.other}/team/${w.staff.mira}/exceptions`, { date: day(3), entries: [{ kind: 'work', starts, ends: starts + 60 }] });
    expect((await date(1140)).body.code).toBe('roster_other_outlet');
    await w.owner.put(`/v1/branches/${w.other}/team/${w.staff.mira}/roster`, { from: day(0), rules: [] });
  });
  it('a shorter weekly pattern lists visits outside it', async () => {
    const id = await book(15, '16:00', w.staff.mira);
    const r = await w.manager.put(b(`team/${w.staff.mira}/roster`), { from: day(10), rules: week(540, 900) });
    expect(r.body.affected.map((v: any) => v.id)).toContain(id);
    await w.manager.put(b(`team/${w.staff.mira}/roster`), { from: day(10), rules: week(540, 1080) });
    expect(await open(id)).toEqual([]);
  });
  it('shows the week with cover and copies it, free days included', async () => {
    await w.manager.post(b(`team/${w.staff.rani}/exceptions`), { date: day(21), entries: [{ kind: 'work', starts: 600, ends: 720 }] });
    await w.manager.post(b(`team/${w.staff.mira}/exceptions`), { date: day(21), entries: [{ kind: 'off', starts: 0, ends: 1440 }] });
    const seen = (await w.manager.get(b(`roster?from=${day(21)}`))).body;
    expect(seen.dates[0].cover).toEqual([
      { starts: 540, ends: 600, people: 0 },
      { starts: 600, ends: 720, people: 1 },
      { starts: 720, ends: 1080, people: 0 },
    ]);
    expect((await w.manager.post(b('roster/copy'), { from: day(21), to: day(24) })).body.code).toBe('weeks_overlap');
    expect((await w.manager.post(b('roster/copy'), { from: day(21), to: day(28) })).status).toBe(200);
    const copy = (await w.manager.get(b(`roster?from=${day(28)}`))).body;
    expect(copy.dates[0].cover).toEqual(seen.dates[0].cover);
    expect((await w.desk.post(b('roster/copy'), { from: day(21), to: day(28) })).status).toBe(403);
    expect((await w.rani.get(b(`roster?from=${day(21)}`))).status).toBe(403);
  });
  it('two people trade their hours of one day, and the visits this uncovers are listed', async () => {
    const { rani, mira } = w.staff;
    const hours = async () => {
      const seen = (await w.manager.get(b(`roster?from=${day(35)}`))).body.people;
      return [rani, mira].map((id) => seen.find((p: any) => p.id === id).days[0].entries.map((e: any) => [e.kind, e.starts, e.ends]));
    };
    const set = (id: string, entries: object[]) => w.manager.post(b(`team/${id}/exceptions`), { date: day(35), entries });
    await set(rani, [
      { kind: 'work', starts: 540, ends: 900 },
      { kind: 'break', starts: 720, ends: 750 },
    ]);
    await set(mira, [{ kind: 'off', starts: 0, ends: 1440 }]);
    const id = await book(35, '10:00', rani);
    const swap = (who = w.manager, second = mira) => who.post(b('roster/swap'), { date: day(35), first: rani, second });
    expect((await swap(w.desk)).status).toBe(403);
    expect((await swap(w.manager, rani)).status).toBe(422);
    expect((await swap(w.manager, 'stf_none')).status).toBe(404);

    await sql(
      "INSERT INTO leave_requests (id, staff_id, branch_id, kind, date_from, date_to, state) VALUES ('lv_swap', ?, ?, 'annual', ?, ?, 'approved')",
      mira,
      w.branch,
      day(35),
      day(35),
    );
    expect((await swap()).body.code).toBe('swap_away');
    await sql("DELETE FROM leave_requests WHERE id = 'lv_swap'");

    const done = await swap();
    expect(done.body.affected.map((v: any) => v.id)).toEqual([id]);
    expect(await hours()).toEqual([
      [['off', 0, 1440]],
      [
        ['work', 540, 900],
        ['break', 720, 750],
      ],
    ]);
    // Trading back settles the visit.
    expect((await swap()).body.affected).toEqual([]);
    expect(await open(id)).toHaveLength(0);
    const { people } = (await w.manager.get(b(`roster?from=${day(35)}`))).body;
    const of = (staff: string) => people.find((p: any) => p.id === staff);
    const minutes = (p: any) =>
      p.days.flatMap((d: any) => d.entries).reduce((a: number, e: any) => a + (e.kind === 'work' ? 1 : e.kind === 'break' ? -1 : 0) * (e.ends - e.starts), 0);
    expect(of(rani).planned).toBe(minutes(of(rani)));
    expect(of(rani).planned).toBeGreaterThan(0);
  });

  it('two people trade shifts on different days, and the days between stay as they are', async () => {
    const { rani, mira } = w.staff;
    const set = (who: string, n: number, entries: object[]) => w.manager.post(b(`team/${who}/exceptions`), { date: day(n), entries });
    const off = [{ kind: 'off', starts: 0, ends: 1440 }];
    const early = [{ kind: 'work', starts: 540, ends: 900 }];
    const late = [{ kind: 'work', starts: 720, ends: 1080 }];
    await set(rani, 36, early);
    await set(mira, 36, off);
    await set(rani, 37, late);
    await set(mira, 37, early);
    await set(rani, 38, off);
    await set(mira, 38, late);
    const trade = (back: number | null, first = rani, second = mira) => w.manager.post(b('roster/swap'), { date: day(36), first, second, back: back && day(back) });
    const seen = async () => {
      const { people } = (await w.manager.get(b(`roster?from=${day(36)}`))).body;
      return [rani, mira].map((id) =>
        people
          .find((p: any) => p.id === id)
          .days.slice(0, 3)
          .map((d: any) => d.entries.map((e: any) => (e.kind === 'work' ? e.starts : 0))[0]),
      );
    };
    expect(await seen()).toEqual([
      [540, 720, 0],
      [0, 540, 720],
    ]);
    expect((await trade(37)).body.code).toBe('swap_busy');
    expect((await trade(36)).status).toBe(422);
    expect((await trade(80)).status).toBe(422);
    const id = await book(36, '10:00', rani);
    const news = () => sql("SELECT params FROM notifications WHERE user_id = ? AND kind = 'shift_day' ORDER BY id DESC LIMIT 2", w.rani.userId);
    const done = await trade(38);
    expect(done.body.affected.map((v: any) => v.id)).toEqual([id]);
    expect(await seen()).toEqual([
      [0, 720, 720],
      [540, 540, 0],
    ]);
    expect((await news()).map((n) => JSON.parse(n.params).from).sort()).toEqual([day(36), day(38)]);
    expect((await trade(38)).body.code).toBe('swap_busy');
    // And back again, which gives the visit its person back.
    expect((await trade(38, mira, rani)).body.affected).toEqual([]);
    expect(await open(id)).toHaveLength(0);
  });
});

describe('own hours', () => {
  const news = () => sql("SELECT kind, params, read_at IS NULL AS unread FROM notifications WHERE user_id = ? AND kind LIKE 'shift_%' ORDER BY id", w.rani.userId);
  const mine = async (from: string, who = w.rani) => (await who.get(b(`my-roster?from=${from}`))).body;
  const date = (n: number, entries: object[]) => w.manager.post(b(`team/${w.staff.rani}/exceptions`), { date: day(n), entries });

  it('everyone sees their own coming week, in every outlet, and nobody else in it', async () => {
    await date(40, [
      { kind: 'work', starts: 600, ends: 900 },
      { kind: 'break', starts: 720, ends: 750 },
    ]);
    await date(41, [{ kind: 'off', starts: 0, ends: 1440 }]);
    const seen = await mine(day(40));
    expect(seen.days).toHaveLength(7);
    expect(seen.days[0]).toEqual({
      date: day(40),
      leave: null,
      wish: false,
      shifts: [
        {
          branch: null,
          closed: false,
          changed: true,
          entries: [
            { kind: 'work', starts: 600, ends: 900 },
            { kind: 'break', starts: 720, ends: 750 },
          ],
        },
      ],
    });
    const other = await mine(day(40), w.mira);
    expect(seen.planned).toBeLessThan(other.planned);
    // A closed outlet and approved leave are not hours to work.
    await sql("INSERT INTO branch_closures (id, branch_id, date_from, date_to) VALUES ('clo_own', ?, ?, ?)", w.branch, day(40), day(40));
    const closed = await mine(day(40));
    expect(closed.days[0].shifts[0].closed).toBe(true);
    expect(closed.planned).toBe(seen.planned - 270);
    await sql("DELETE FROM branch_closures WHERE id = 'clo_own'");
    expect((await w.rani.get(b(`my-roster?from=2027-02-30`))).status).toBe(422);
  });

  it('hands over four weeks of own shifts as a calendar file, without leave, closed days or anyone else', async () => {
    const file = async (from: string) => (await w.rani.get(b(`my-roster/calendar?from=${from}`))).body;
    const compact = (n: number) => day(n).replaceAll('-', '');
    const first = await file(day(40));
    // Day 40 is 10:00 to 15:00 with a break, and day 41 is free.
    expect(first.ics).toContain(`DTSTART;TZID=Asia/Jakarta:${compact(40)}T100000\r\nDTEND;TZID=Asia/Jakarta:${compact(40)}T150000`);
    expect(first.ics).toContain('12:00–12:30');
    expect(first.ics).not.toContain(`:${compact(41)}T`);
    expect(first.ics).not.toContain(w.staff.mira);
    expect(first.ics.match(/BEGIN:VEVENT/g)).toHaveLength(first.shifts);
    expect(first.ics.match(/BEGIN:VTIMEZONE/g)).toHaveLength(1);
    expect(first.ics.split('\r\n').every((l: string) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    await sql("INSERT INTO branch_closures (id, branch_id, date_from, date_to) VALUES ('clo_cal', ?, ?, ?)", w.branch, day(40), day(40));
    expect((await file(day(40))).shifts).toBe(first.shifts - 1);
    await sql("DELETE FROM branch_closures WHERE id = 'clo_cal'");
    expect((await w.rani.get(b('my-roster/calendar?from=2027-02-30'))).status).toBe(422);
  });

  it('someone hears when their hours change, once per day that is still unread, and not when nothing changes', async () => {
    const start = (await news()).length;
    await date(44, [{ kind: 'work', starts: 600, ends: 720 }]);
    await date(44, [{ kind: 'work', starts: 600, ends: 720 }]);
    expect(await news()).toHaveLength(start + 1);
    await date(44, [{ kind: 'work', starts: 660, ends: 720 }]);
    const later = (await news()).slice(start);
    expect(later.map((n) => [n.kind, n.unread])).toEqual([
      ['shift_day', 0],
      ['shift_day', 1],
    ]);
    expect(JSON.parse(later[1].params)).toEqual({ from: day(44), to: day(44) });
    // Going back to the usual week and then saving that week as it is.
    await date(44, []);
    const before = (await news()).length;
    const week = (await w.manager.get(b(`team?from=${day(0)}&to=${day(1)}`))).body.rules.filter((r: any) => r.staffId === w.staff.rani && !r.validTo);
    const rules = week.map(({ weekday, kind, starts, ends }: any) => ({ weekday, kind, starts, ends }));
    expect((await w.manager.put(b(`team/${w.staff.rani}/roster`), { from: day(50), rules })).status).toBe(200);
    expect(await news()).toHaveLength(before);
    await w.manager.put(b(`team/${w.staff.rani}/roster`), { from: day(50), rules: rules.map((r: any) => ({ ...r, ends: r.ends - 60 })) });
    expect((await news()).at(-1)).toMatchObject({ kind: 'shift_usual', params: JSON.stringify({ from: day(50), to: day(50) }) });
    await w.manager.put(b(`team/${w.staff.rani}/roster`), { from: day(50), rules });
  });
});

describe('units and equipment', () => {
  it('closing one of two chairs reduces availability by one and lists its bookings', async () => {
    const id = await book(5, '10:00', w.staff.rani, { pins: [w.unit.chair1] });
    await book(5, '13:00', w.staff.rani, { pins: [w.unit.chair2] });
    expect(await starts(5, w.staff.mira)).toContain(at(5, '13:00'));
    const r = await w.manager.post(b(`equipment/${w.unit.chair1}/logs`), { kind: 'fault', note: 'Pump leaks' });
    expect(r.status).toBe(201);
    expect(r.body.affected.map((v: any) => v.id)).toContain(id);
    expect(await open(id)).toEqual([{ reason: 'maintenance', resource_id: w.unit.chair1 }]);
    // Chair 2 is taken at 13:00 and chair 1 no longer counts.
    const now5 = await starts(5, w.staff.mira);
    expect(now5).not.toContain(at(5, '13:00'));
    expect(now5).toContain(at(5, '15:00'));
    expect((await bookDesk(w, at(5, '13:00'), [pick(w.service.cut, w.staff.mira)])).status).toBe(409);
    const detail = (await w.manager.get(b(`equipment/${w.unit.chair1}`))).body;
    expect(detail.visits.map((v: any) => v.visitId).sort()).toEqual(r.body.affected.map((v: any) => v.id).sort());
    // A failed check cannot put it back. A repair does, and settles the list.
    expect((await w.manager.post(b(`equipment/${w.unit.chair1}/logs`), { kind: 'check', topic: 'safety', note: 'Still leaks', passed: false, backInUse: true })).body.code).toBe(
      'check_failed',
    );
    expect((await w.manager.post(b(`equipment/${w.unit.chair1}/logs`), { kind: 'repair', note: 'New seal', backInUse: true, nextDue: day(90) })).status).toBe(201);
    expect(await open(id)).toEqual([]);
    expect(await starts(5, w.staff.mira)).toContain(at(5, '13:00'));
  });
  it('a hold confirmed after the chair went out is flagged too', async () => {
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.colour)], date: day(6) })).body.quote;
    const h = (await c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${at(6, '09:00')}` })).body;
    await w.manager.post(b(`equipment/${w.unit.basin}/logs`), { kind: 'fault', note: 'Blocked drain' });
    const done = await c.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total });
    expect(done.status).toBe(201);
    await drain(now() + 5);
    expect(await open(done.body.visitId)).toEqual([{ reason: 'maintenance', resource_id: w.unit.basin }]);
    await w.manager.post(b(`equipment/${w.unit.basin}/logs`), { kind: 'repair', note: 'Cleared', backInUse: true });
  });
  it('practitioners report faults, but checks and other outlets are out of reach', async () => {
    expect((await w.rani.post(b(`equipment/${w.unit.chair2}/logs`), { kind: 'fault', note: 'Wobbles' })).status).toBe(201);
    expect((await w.rani.post(b(`equipment/${w.unit.chair2}/logs`), { kind: 'repair', note: 'Fixed', backInUse: true })).status).toBe(403);
    expect((await w.owner.post(`/v1/branches/${w.other}/equipment/${w.unit.chair2}/logs`, { kind: 'fault', note: 'x' })).status).toBe(409);
    expect((await w.stock.get(b('equipment'))).status).toBe(403);
    expect(
      (
        await w.manager.post(b(`equipment/${w.unit.chair2}/logs`), {
          kind: 'check',
          topic: 'calibration',
          note: 'Level',
          reading: '0.2°',
          passed: true,
          backInUse: true,
          nextDue: day(-1),
        })
      ).status,
    ).toBe(201);
    const list = (await w.manager.get(b('equipment'))).body.units.find((u: any) => u.id === w.unit.chair2);
    expect(list).toMatchObject({ condition: 'ready', dues: [{ topic: 'calibration', nextDue: day(-1) }] });
  });
  it('a check that was passed ends the reminder, and one that failed or a repair does not', async () => {
    const id = (await w.manager.post(b('units'), { kind: 'device', name: 'Steamer' })).body.id;
    const log = async (body: object) => expect((await w.manager.post(b(`equipment/${id}/logs`), { topic: 'safety', note: 'x', ...body })).status).toBe(201);
    const later = () => sql('UPDATE equipment_logs SET at = at - 10 WHERE resource_id = ?', id);
    const dues = async () => (await w.manager.get(b('equipment'))).body.units.find((u: any) => u.id === id).dues.map((d: any) => d.nextDue);
    const waits = async () => (await w.manager.get(b('reports/attention'))).body.items.find((i: any) => i.kind === 'checks_due')?.n ?? 0;
    const morning = async () =>
      (await w.manager.get(b(`day/${day(0)}`))).body.opening.checks.find((c: any) => c.key === 'safety_checks').items.filter((i: any) => i.id === id).length;
    const before = await waits();
    await log({ kind: 'check', passed: true, nextDue: day(-2) });
    expect([await dues(), await waits(), await morning()]).toEqual([[day(-2)], before + 1, 1]);
    await later();
    await log({ kind: 'repair' });
    await log({ kind: 'check', passed: false });
    expect(await dues()).toEqual([day(-2)]);
    await later();
    await log({ kind: 'check', passed: true, backInUse: true });
    expect([await dues(), await waits(), await morning()]).toEqual([[], before, 0]);
  });
});

describe('joining and leaving', () => {
  it('offboarding ends sessions at once and moves later visits to the reassignment list', async () => {
    const id = await book(7, '10:00', w.staff.rani);
    expect((await w.rani.get('/v1/session')).body.user.kind).toBe('staff');
    const r = await w.manager.post(b(`team/${w.staff.rani}/leaving`), { lastDay: day(0), now: true });
    expect(r.body.ended).toBe(true);
    expect((await w.rani.get('/v1/session')).body.user).toBeNull();
    expect((await w.rani.get(b('my-time'))).status).toBe(401);
    expect(await starts(7, w.staff.rani)).toEqual([]);
    const list = (await w.manager.get(b('reassign'))).body.visits;
    const row = list.find((v: any) => v.id === id);
    expect(row).toMatchObject({ reason: 'staff_ended', staffId: w.staff.rani });
    // Mira is free at that time and takes over. The time stays and the client hears about it.
    const free = (await w.manager.get(b(`reassign/${id}/${w.staff.rani}`))).body.people;
    expect(free.map((p: any) => p.id)).toEqual([w.staff.mira]);
    expect((await w.manager.post(b(`reassign/${id}/${w.staff.rani}`), { toStaffId: w.staff.mira, version: row.version })).status).toBe(200);
    expect((await w.manager.get(b('reassign'))).body.visits.some((v: any) => v.id === id)).toBe(false);
    const v = await sql('SELECT v.starts, i.staff_id FROM visits v JOIN visit_items i ON i.visit_id = v.id WHERE v.id = ?', id);
    expect(v[0]).toEqual({ starts: at(7, '10:00'), staff_id: w.staff.mira });
    await drain(now() + 5);
    expect(await sql("SELECT kind FROM notifications WHERE visit_id = ? AND kind LIKE 'staff_changed%'", id)).toEqual([{ kind: 'staff_changed_desk' }]);
    // History stays under the same name.
    expect((await sql('SELECT status, name FROM staff WHERE id = ?', w.staff.rani))[0]).toEqual({ status: 'ended', name: 'Rani' });
  });
  it('someone who returns starts without roles', async () => {
    expect((await w.manager.post(b(`team/${w.staff.rani}/staying`))).body.returned).toBe(true);
    expect(await sql('SELECT role FROM grants WHERE user_id = ?', w.rani.userId)).toEqual([]);
    expect((await w.owner.put(`/v1/access/users/${w.rani.userId}/grants`, { grants: [{ role: 'practitioner', branchId: w.branch }] })).status).toBe(200);
    expect((await starts(7, w.staff.rani)).length).toBeGreaterThan(0);
  });
  it('a future last day keeps access until it has passed', async () => {
    const early = await book(16, '10:00', w.staff.mira);
    const late = await book(18, '10:00', w.staff.mira);
    const r = await w.owner.post(b(`team/${w.staff.mira}/leaving`), { lastDay: day(17) });
    expect(r.body).toMatchObject({ ended: false });
    expect([await open(early), await open(late)].map((x) => x.length)).toEqual([0, 1]);
    expect((await starts(17, w.staff.mira)).length).toBeGreaterThan(0);
    expect(await starts(18, w.staff.mira)).toEqual([]);
    expect((await w.mira.get('/v1/session')).body.user.kind).toBe('staff');
    const ctx: any = { env, db: new Db(env.DB), actor: { kind: 'system', id: 'system' }, requestId: 'r', now: at(18, '01:00'), locale: 'id' };
    await runAllJobs(ctx);
    expect((await w.mira.get('/v1/session')).body.user).toBeNull();
    expect((await sql('SELECT status FROM staff WHERE id = ?', w.staff.mira))[0].status).toBe('ended');
  });
  it('managers cannot end owners, themselves or people with wider roles, and the desk cannot end anyone', async () => {
    const boss = await member('boss', [{ role: 'manager', branchId: w.branch }]);
    const listed = await w.manager.get(b('team-accounts'));
    expect(listed.body.accounts.map((a: any) => a.id)).toContain(boss.userId);
    const staffId = (await w.manager.post(b(`team-accounts/${boss.userId}`))).body.id;
    expect((await w.manager.post(b(`team/${staffId}/leaving`), { lastDay: day(1) })).status).toBe(403);
    expect((await boss.post(b(`team/${staffId}/leaving`), { lastDay: day(1) })).body.code).toBe('needs_other_person');
    expect((await w.desk.post(b(`team/${staffId}/leaving`), { lastDay: day(1) })).status).toBe(403);
    expect((await w.owner.post(b(`team/${staffId}/leaving`), { lastDay: day(1), now: true })).status).toBe(200);
    expect((await w.owner.post(`/v1/access/users/${w.owner.userId}/end`)).body.code).toBe('needs_other_person');
    expect((await w.manager.post(`/v1/access/users/${w.finance.userId}/end`)).status).toBe(403);
    expect((await w.owner.post(`/v1/access/users/${w.finance.userId}/end`)).status).toBe(200);
    expect((await w.finance.get('/v1/session')).body.user).toBeNull();
  });
});
