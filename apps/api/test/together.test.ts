import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { day, member, pick, sql, type World, world } from './helpers.ts';
import { ok, past, url } from './insight-helpers.ts';

let w: World;
const both = () => [pick(w.service.cut, w.staff.rani), pick(w.service.colour, w.staff.rani)];
const report = async (from = -6, to = 0) => ok(await w.manager.get(url(w, `reports/together?from=${day(from)}&to=${day(to)}`)));
beforeAll(async () => {
  openDay();
  w = await world();
});

it('counts the visits in which two services were done, from three visits on', async () => {
  expect(await report()).toMatchObject({ visits: 0, several: 0, pairs: [] });
  await past(w, 2, { services: both() });
  // The order in which they were booked makes no difference.
  await past(w, 2, { services: both().reverse() });
  await past(w, 2);
  // The same service twice is not a pair.
  await past(w, 2, { services: [pick(w.service.cut, w.staff.rani), pick(w.service.cut, w.staff.rani)] });
  expect(await report()).toMatchObject({ visits: 4, several: 2, pairs: [] });
  await past(w, 3, { services: both() });
  expect(await report()).toMatchObject({
    visits: 5,
    several: 3,
    pairs: [
      {
        visits: 3,
        services: [
          { id: w.service.colour, visits: 3, name: { id: expect.stringMatching(/./), en: expect.any(String) } },
          { id: w.service.cut, visits: 5 },
        ],
      },
    ],
  });
});

it('leaves out visits of other days, corrections and visits that did not finish', async () => {
  const before = await report();
  await past(w, 8, { services: both() });
  const [corrected, open] = [await past(w, 2, { services: both() }), await past(w, 2, { services: both() })];
  await sql('DROP TRIGGER IF EXISTS visit_guard');
  await sql("UPDATE visits SET source = 'corrective' WHERE id = ?", corrected.id);
  await sql("UPDATE visits SET state = 'in_service' WHERE id = ?", open.id);
  expect(await report()).toMatchObject({ visits: before.visits, several: before.several, pairs: before.pairs });
});

it('stays within the outlet, the permission and 92 days', async () => {
  const q = `reports/together?from=${day(-6)}&to=${day(0)}`;
  for (const c of [w.desk, w.finance, w.rani]) expect((await c.get(url(w, q))).status).toBe(403);
  const ubud = await member('ubud-pairs', [{ role: 'manager', branchId: w.other }]);
  expect((await ubud.get(url(w, q))).status).toBe(403);
  expect(ok(await ubud.get(url(w, q, w.other)))).toMatchObject({ visits: 0, pairs: [] });
  expect((await w.manager.get(url(w, `reports/together?from=${day(-92)}&to=${day(0)}`))).body.code).toBe('range_too_long');
});
