import { beforeAll, expect, it } from 'vitest';
import { begin, booked, ok, openDay, pass } from './care-helpers.ts';
import { at, pick, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});

it('TBL-051 the day says how long the running step still takes, also while it is paused', async () => {
  const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.mira)]);
  const running = async () => ok(await w.mira.get(`/v1/branches/${w.branch}/my-day`)).visits.find((x: any) => x.id === v.id).stage;
  expect(await running()).toBeNull();
  await begin(w, w.mira, v);
  const first = await running();
  expect(first).toMatchObject({ handsOn: true, pausedAt: null, pausedSeconds: 0 });
  pass(5);
  const { stages, now } = ok(await w.mira.get(v.care));
  expect(first).toMatchObject({ plannedMinutes: stages[0].plannedMinutes, startedAt: now - 300 });
  // The colour works by itself while the practitioner is free.
  ok(await w.mira.post(`${v.care}/stages/${stages[0].id}`, { action: 'finish', version: stages[0].version, startNext: true }));
  expect(await running()).toMatchObject({ handsOn: false, startedAt: now, plannedMinutes: stages[1].plannedMinutes });
  const next = ok(await w.mira.get(v.care)).stages[1];
  ok(await w.mira.post(`${v.care}/stages/${next.id}`, { action: 'pause', version: next.version }));
  expect((await running()).pausedAt).toBe(now);
});
