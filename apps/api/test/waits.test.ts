import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { at, day, member, sql, type World, world } from './helpers.ts';
import { ok, past, url } from './insight-helpers.ts';

let w: World;
/** A finished visit. The client came and the treatment began the given minutes after the booked time. */
async function waited(came: number | null, began: number | null, hour = '10:00', daysAgo = 2, state = 'completed') {
  const v = await past(w, daysAgo, { hour });
  const start = at(-daysAgo, hour);
  const later = (minutes: number | null) => (minutes === null ? null : start + minutes * 60);
  await sql('DROP TRIGGER IF EXISTS visit_guard');
  await sql('UPDATE visits SET arrived_at = ?, started_at = ?, state = ? WHERE id = ?', later(came), later(began), state, v.id);
}
const report = async (from = -6, to = 0) => ok(await w.manager.get(url(w, `reports/waits?from=${day(from)}&to=${day(to)}`)));
beforeAll(async () => {
  openDay();
  w = await world();
});

it('counts the wait from the booked time, or from the arrival of a late client', async () => {
  expect(await report()).toMatchObject({ visits: 0, minutes: 0, hours: [], weekdays: [] });
  await waited(-20, 10); // came early: 10
  await waited(20, 24); // came late: 4
  await waited(-5, -2); // began early: 0
  await waited(0, 30, '14:00'); // 30
  const r = await report();
  expect(r).toMatchObject({ visits: 4, minutes: 11, long: 1, late: 1, odd: 0 });
  expect(r.hours).toEqual([
    { key: 10, visits: 3, minutes: 5 },
    { key: 14, visits: 1, minutes: 30 },
  ]);
  expect(r.weekdays).toEqual([{ key: new Date(`${day(-2)}T00:00:00Z`).getUTCDay(), visits: 4, minutes: 11 }]);
});

it('leaves out impossible waits, visits without both times, open visits and other days', async () => {
  await waited(0, 121);
  await waited(null, 5);
  await waited(0, null);
  await waited(0, 5, '10:00', 2, 'in_service');
  await waited(0, 15, '10:00', 8);
  expect(await report()).toMatchObject({ visits: 4, odd: 1 });
  expect(await report(-8, -8)).toMatchObject({ visits: 1, minutes: 15, long: 0 });
});

it('stays within the outlet, the permission and 92 days', async () => {
  const q = `reports/waits?from=${day(-6)}&to=${day(0)}`;
  for (const c of [w.desk, w.finance, w.rani]) expect((await c.get(url(w, q))).status).toBe(403);
  const ubud = await member('ubud-waits', [{ role: 'manager', branchId: w.other }]);
  expect((await ubud.get(url(w, q))).status).toBe(403);
  expect(ok(await ubud.get(url(w, q, w.other))).visits).toBe(0);
  expect((await w.manager.get(url(w, `reports/waits?from=${day(-92)}&to=${day(0)}`))).body.code).toBe('range_too_long');
});
