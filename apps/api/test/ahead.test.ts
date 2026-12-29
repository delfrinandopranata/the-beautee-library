import { beforeAll, expect, it, vi } from 'vitest';
import { openDay } from './care-helpers.ts';
import { at, bookDesk, day, member, pick, sql, type World, world } from './helpers.ts';
import { ok, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const report = async (c = w.manager) => ok(await c.get(url(w, 'reports/ahead')));
const on = (r: any, n: number) => r.days.find((d: any) => d.date === day(n));

it('shows 28 days from now, and only the part of today that is left', async () => {
  const r = await report();
  expect(r.days).toHaveLength(28);
  expect([r.today, r.days[0].date, r.days.at(-1).date]).toEqual([day(0), day(0), day(27)]);
  // Two people from 9:00 to 18:00, and it is past ten.
  expect(on(r, 1)).toMatchObject({ closed: false, staffed: 1080, booked: 0, visits: 0 });
  expect(on(r, 0).staffed).toBe(960);
  vi.setSystemTime(at(0, '17:30') * 1000);
  expect(on(await report(), 0).staffed).toBe(60);
  vi.setSystemTime(at(0, '10:00') * 1000);
});

it('counts booked time as the report on time and chairs does, and the visits as the overview does', async () => {
  ok(await bookDesk(w, at(3, '10:00'), [pick(w.service.colour, w.staff.rani)]));
  ok(await bookDesk(w, at(3, '14:00'), [pick(w.service.cut, w.staff.mira)]));
  const gone = ok(await bookDesk(w, at(3, '16:00'), [pick(w.service.cut, w.staff.mira)]));
  await sql('DELETE FROM claims WHERE visit_id = ?', gone.visitId);
  await sql("UPDATE visits SET state = 'cancelled', closed_at = ?, close_reason = 'client' WHERE id = ?", at(0, '10:00'), gone.visitId);
  const r = await report();
  const same = ok(await w.manager.get(url(w, `reports/capacity?from=${day(3)}&to=${day(3)}`)));
  expect(on(r, 3)).toMatchObject({ staffed: same.total.staffed, booked: same.total.booked, visits: 2 });
  const seen = ok(await w.owner.get(url(w, `reports/overview?from=${day(0)}&to=${day(0)}`)));
  const sum = (k: 'low' | 'high') => r.days.reduce((n: number, d: any) => n + d.value[k], 0);
  expect([sum('low'), sum('high')]).toEqual([seen.future.agreed + seen.future.estimateLow, seen.future.agreed + seen.future.estimateHigh]);
  expect(sum('low')).toBeGreaterThan(0);
});

it('takes leave and closed days out of the time that can be booked', async () => {
  await sql(
    "INSERT INTO blocks (id, branch_id, resource_id, kind, starts, ends, reason, created_by) VALUES ('blk_a', ?, ?, 'leave', ?, ?, 'x', 'x')",
    w.branch,
    w.staff.mira,
    at(6, '00:00'),
    at(7, '00:00'),
  );
  await sql("INSERT INTO branch_closures (id, branch_id, date_from, date_to) VALUES ('cls_a', ?, ?, ?)", w.branch, day(8), day(8));
  const r = await report();
  expect(on(r, 6).staffed).toBe(540);
  expect(on(r, 8)).toMatchObject({ closed: true, staffed: 0, booked: 0 });
});

it('shows the value only to those who see sales, and stays within the outlet and the permission', async () => {
  for (const c of [w.desk, w.finance, w.rani]) expect((await c.get(url(w, 'reports/ahead'))).status).toBe(403);
  const ubud = await member('ubud-ahead', [{ role: 'manager', branchId: w.other }]);
  expect((await ubud.get(url(w, 'reports/ahead'))).status).toBe(403);
  expect(ok(await ubud.get(url(w, 'reports/ahead', w.other))).days.every((d: any) => d.visits === 0)).toBe(true);
});
