import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { at, bookDesk, day, member, pick, sql, type World, world } from './helpers.ts';
import { ok, past, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const capacity = async (from: number, to = from) => ok(await w.manager.get(url(w, `reports/capacity?from=${day(from)}&to=${day(to)}`)));
const rani = (r: any) => r.staff.find((s: any) => s.id === w.staff.rani);
const block = (resource: string, n: number, from: string, to: string, kind: string) =>
  sql(
    "INSERT INTO blocks (id, branch_id, resource_id, kind, starts, ends, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, 'x', 'x')",
    `blk_${Math.random()}`,
    w.branch,
    resource,
    kind,
    at(n, from),
    at(n, to),
  );

describe('TBL-087 capacity', () => {
  it('counts processing time for the chair but not for the stylist', async () => {
    ok(await bookDesk(w, at(3, '10:00'), [pick(w.service.colour, w.staff.rani)]));
    const r = await capacity(3);
    // The colour keeps the client 90 minutes: 60 with the stylist and 30 of processing. Cleaning is apart.
    expect(rani(r)).toMatchObject({ staffed: 540, booked: 60 });
    expect(r.total).toMatchObject({ staffed: 1080, booked: 60, chairOpen: 1080, chairOccupied: 90, cleaning: 10 });
    expect(r.total.occupancy).toBeCloseTo(90 / 1080);
    expect(r.total.bookedShare).toBeCloseTo(60 / 1080);
  });

  it('says how full each hour of the week is, on the clock of the outlet', async () => {
    // Day 5 has one cut across the hour, day 12 is the same day of the week without a booking.
    ok(await bookDesk(w, at(5, '10:30'), [pick(w.service.cut, w.staff.rani)]));
    const weekday = new Date(`${day(5)}T00:00:00Z`).getUTCDay();
    const slot = (r: any, hour: number) => r.week.find((s: any) => s.weekday === weekday && s.hour === hour);
    const one = await capacity(5);
    // Two people from 9:00 to 18:00.
    expect(one.week.map((s: any) => s.hour)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(slot(one, 10)).toEqual({ weekday, hour: 10, staffed: 120, booked: 30 });
    expect(slot(one, 11).booked).toBe(one.total.booked - 30);
    const both = await capacity(5, 12);
    expect(slot(both, 10)).toMatchObject({ staffed: 240, booked: 30 });
    for (const k of ['staffed', 'booked']) expect(both.week.reduce((a: number, s: any) => a + s[k], 0)).toBe(both.total[k]);
  });

  it('joins overlapping work, and takes breaks, leave and downtime out of the time available', async () => {
    ok(await bookDesk(w, at(4, '10:00'), [pick(w.service.colour, w.staff.rani)]));
    // A cut during the processing time of the colour: two visits, one stylist.
    await sql(
      "INSERT INTO roster_exceptions (id, branch_id, staff_id, date, kind, starts, ends) VALUES ('ex1', ?, ?, ?, 'work', 540, 1080), ('ex2', ?, ?, ?, 'break', 720, 780)",
      w.branch,
      w.staff.rani,
      day(4),
      w.branch,
      w.staff.rani,
      day(4),
    );
    await block(w.staff.rani, 4, '16:00', '18:00', 'leave');
    await block(w.unit.chair2, 4, '09:00', '12:00', 'maintenance');
    const [c] = await sql('SELECT * FROM claims WHERE resource_id = ? AND starts = ?', w.staff.rani, at(4, '10:00'));
    const again = ok(await bookDesk(w, at(4, '14:00'), [pick(w.service.cut, w.staff.rani)]));
    await sql('DROP TRIGGER claim_update');
    await sql('UPDATE claims SET starts = ?, ends = ? WHERE visit_id = ? AND resource_id = ?', c.starts, c.ends + 600, again.visitId, w.staff.rani);
    const r = await capacity(4);
    expect(rani(r)).toMatchObject({ staffed: 540 - 60 - 120, leave: 120, booked: 70 });
    expect(r.total.chairOpen).toBe(1080 - 180);
    const lost = Object.fromEntries(r.lost.map((l: any) => [l.reason, l.minutes]));
    expect(lost).toMatchObject({ break: 60, leave: 120, chair_downtime: 180, unbooked: r.total.staffed - 70 });
  });

  it('reports real work inside the shift, with overtime apart', async () => {
    const v = await past(w, 1);
    const [i] = await sql('SELECT id FROM visit_items WHERE visit_id = ?', v.id);
    await sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', at(-1, '17:30'), at(-1, '18:40'), v.id);
    await sql(
      "INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, hands_on, staff_id, state, started_at, completed_at, paused_seconds) VALUES ('st1', ?, ?, ?, 0, 'hands_on', 'x', 'x', 60, 1, ?, 'complete', ?, ?, 600), ('st2', ?, ?, ?, 1, 'processing', 'x', 'x', 60, 0, ?, 'complete', ?, ?, 0)",
      v.id,
      w.branch,
      i.id,
      w.staff.rani,
      at(-1, '17:30'),
      at(-1, '18:40'),
      v.id,
      w.branch,
      i.id,
      w.staff.rani,
      at(-1, '15:00'),
      at(-1, '16:00'),
    );
    const r = await capacity(-1);
    expect(rani(r)).toMatchObject({ worked: 30, overtime: 30, staffedSoFar: 540 });
    expect(r.total.utilization).toBeCloseTo(30 / 1080);
  });

  it('works out rates from resolved visits, and shows nothing when there is nothing to divide', async () => {
    const empty = await capacity(-20);
    expect(empty.bookings).toMatchObject({ total: 0, cancellationRate: null, noShowRate: null, leadSeconds: null });
    expect(empty.waitlist.rate).toBeNull();
    for (const [n, state] of ['completed', 'completed', 'completed', 'no_show', 'cancelled'].entries()) {
      const v = await past(w, 10, { hour: `1${n}:00` });
      await sql('DROP TRIGGER IF EXISTS visit_guard');
      await sql('UPDATE visits SET state = ?, closed_at = ?, created_at = ? WHERE id = ?', state, state === 'cancelled' ? at(-10, '08:00') : null, at(-12, `1${n}:00`), v.id);
    }
    const r = await capacity(-10);
    expect(r.bookings).toMatchObject({ total: 5, noShow: 1, late: 1, leadSeconds: 2 * 86_400 });
    expect(r.bookings.noShowRate).toBeCloseTo(1 / 4);
    expect(r.bookings.cancellationRate).toBeCloseTo(1 / 5);
    expect(Object.fromEntries(r.lost.map((l: any) => [l.reason, l.minutes]))).toMatchObject({ no_show: 60, late_cancellation: 60 });
  });

  it('stays within the outlet, the permission and a month', async () => {
    const q = (c: World['desk'], branch = w.branch) => c.get(url(w, `reports/capacity?from=${day(0)}&to=${day(0)}`, branch));
    for (const c of [w.desk, w.finance, w.rani]) expect((await q(c)).status).toBe(403);
    expect((await q(w.manager, w.other)).status).toBe(403);
    expect((await w.manager.get(url(w, `reports/capacity?from=${day(0)}&to=${day(40)}`))).body.code).toBe('range_too_long');
  });
});

describe('TBL-088 retention', () => {
  let owner: World['owner'];
  const report = async (from: number, to: number) => ok(await owner.get(url(w, `reports/retention?from=${day(from)}&to=${day(to)}`, w.other)));
  /** Visits written straight into the second outlet, which has no other history. */
  let n = 0;
  const visit = async (clientId: string, ago: number, state = 'completed', extra: Record<string, string | number | null> = {}) => {
    const row: Record<string, string | number | null> = {
      id: `vis_r${++n}`,
      branch_id: w.other,
      code: `RET${n}`,
      client_id: clientId,
      source: 'reception',
      state,
      starts: at(-ago, '10:00'),
      ends: at(-ago, '11:00'),
      hold_expires: 1,
      holder: 'x',
      quote_total: 1,
      price_state: 'agreed',
      quote_max: 1,
      created_by: 'x',
      created_at: at(-ago - 1, '10:00'),
      confirmed_at: at(-ago - 1, '10:00'),
      arrived_at: state === 'completed' ? at(-ago, '10:00') : null,
      completed_at: state === 'completed' ? at(-ago, '11:00') : null,
      ...extra,
    };
    await sql(
      `INSERT INTO visits (${Object.keys(row).join()}) VALUES (${Object.keys(row)
        .map(() => '?')
        .join()})`,
      ...Object.values(row),
    );
    return row.id as string;
  };
  const person = async (name: string, source = 'online') => {
    await sql('INSERT INTO clients (id, name, source) VALUES (?, ?, ?)', `cli_${name}`, name, source);
    return `cli_${name}`;
  };
  beforeAll(async () => {
    owner = w.owner;
    for (let i = 0; i < 6; i++) {
      const c = await person(`mature${i}`, i < 5 ? 'online' : 'friend');
      await visit(c, 100);
      if (i < 3) await visit(c, 60);
      // Coming back after the window is no 60-day return.
      if (i === 3) await visit(c, 20);
      // Work that puts an earlier visit right is not a return either.
      if (i === 4) await visit(c, 95, 'completed', { source: 'corrective' });
    }
    await visit(await person('young'), 10);
    const never = await person('never');
    await visit(never, 100, 'cancelled');
    await visit(never, 90, 'no_show');
  });

  it('uses completed visits and cohorts with sixty full days, and leaves out people who never came', async () => {
    const r = await report(-120, 0);
    expect(r.firstVisits).toBe(7);
    const sixty = r.returns.find((x: any) => x.days === 60);
    expect(sixty).toMatchObject({ observed: 6, returned: 3, rate: 0.5 });
    expect(r.cohorts.reduce((a: number, c: any) => a + c.size, 0)).toBe(7);
  });

  it('shows no rate for a cohort that is too young or too small to publish', async () => {
    const young = await report(-15, 0);
    expect(young.returns.find((x: any) => x.days === 60)).toMatchObject({ observed: 0, rate: null, small: false });
    const all = await report(-120, 0);
    expect(all.sources.find((s: any) => s.source === 'friend').returns[0]).toMatchObject({ small: true, rate: null, returned: null });
  });

  it('counts a rebooking only when it was made on the day of the visit', async () => {
    const a = await person('rebook');
    await visit(a, 5);
    await visit(a, -20, 'confirmed', { created_at: at(-5, '11:05'), confirmed_at: at(-5, '11:05') });
    const b = await person('later');
    await visit(b, 5);
    await visit(b, -21, 'confirmed', { created_at: at(-3, '11:05'), confirmed_at: at(-3, '11:05') });
    // Finished before its booked start, on the day it was made: a visit is never its own rebooking.
    const c = await person('early');
    await visit(c, 5, 'completed', { created_at: at(-5, '09:00'), arrived_at: at(-5, '09:00'), completed_at: at(-5, '09:30') });
    expect((await report(-5, -5)).rebooking).toEqual({ eligible: 3, booked: 1, rate: 1 / 3 });
  });

  it('refuses other roles and outlets', async () => {
    const m = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    const q = `reports/retention?from=${day(-5)}&to=${day(0)}`;
    expect((await m.get(url(w, q, w.other))).status).toBe(200);
    expect((await m.get(url(w, q))).status).toBe(403);
    expect((await w.finance.get(url(w, q))).status).toBe(403);
  });
});
