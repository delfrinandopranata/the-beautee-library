import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { at, day, member, sql, type World, world } from './helpers.ts';
import { ok, past, url } from './insight-helpers.ts';

let w: World;
let n = 0;
/** A finished cut whose steps took the given minutes: planned, real and paused. */
async function took(steps: [planned: number, real: number, paused?: number][], daysAgo = 2, change: [string, string][] = []) {
  const v = await past(w, daysAgo);
  const [i] = await sql('SELECT id FROM visit_items WHERE visit_id = ?', v.id);
  let start = at(-daysAgo, '10:00');
  for (const [seq, [planned, real, paused = 0]] of steps.entries()) {
    const end = start + (real + paused) * 60;
    await sql(
      "INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, staff_id, state, started_at, completed_at, paused_seconds) VALUES (?, ?, ?, ?, ?, 'hands_on', 'x', 'x', ?, ?, 'complete', ?, ?, ?)",
      `st_${++n}`,
      v.id,
      w.branch,
      i.id,
      seq,
      planned,
      w.staff.rani,
      start,
      end,
      paused * 60,
    );
    start = end;
  }
  if (change.length) await sql('DROP TRIGGER IF EXISTS visit_guard');
  for (const [k, x] of change) await sql(`UPDATE visits SET ${k} = ? WHERE id = ?`, x, v.id);
}
const report = async (from = -6, to = 0, c = w.manager) => ok(await c.get(url(w, `reports/durations?from=${day(from)}&to=${day(to)}`)));
beforeAll(async () => {
  openDay();
  w = await world();
});

it('compares the planned with the real time, adds the steps of a treatment and leaves out pauses', async () => {
  expect(await report()).toMatchObject({ services: [], odd: 0 });
  await took([[60, 70, 20]]);
  await took([
    [40, 50],
    [20, 24],
  ]);
  const { services } = await report();
  expect(services).toEqual([{ id: w.service.cut, name: expect.any(Object), treatments: 2, planned: 60, took: 72, over: 1 }]);
});

it('counts treatments with impossible times apart, and no corrections, open visits or other days', async () => {
  await took([[60, 2]]);
  await took([[60, 300]]);
  await took([[60, 90]], 2, [['source', 'corrective']]);
  await took([[60, 90]], 2, [['state', 'in_service']]);
  await took([[60, 90]], 7);
  const r = await report();
  expect(r.odd).toBe(2);
  expect(r.services).toEqual([expect.objectContaining({ treatments: 2, took: 72 })]);
  expect((await report(-7, -7)).services).toEqual([expect.objectContaining({ treatments: 1, took: 90, over: 1 })]);
});

it('stays within the outlet, the permission and 92 days', async () => {
  const q = `reports/durations?from=${day(-6)}&to=${day(0)}`;
  for (const c of [w.desk, w.finance, w.rani]) expect((await c.get(url(w, q))).status).toBe(403);
  const ubud = await member('ubud-times', [{ role: 'manager', branchId: w.other }]);
  expect((await ubud.get(url(w, q))).status).toBe(403);
  expect(ok(await ubud.get(url(w, q, w.other))).services).toEqual([]);
  expect((await w.manager.get(url(w, `reports/durations?from=${day(-92)}&to=${day(0)}`))).body.code).toBe('range_too_long');
});
