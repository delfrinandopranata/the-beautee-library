import { beforeAll, expect, it } from 'vitest';
import { booked, ok, openDay } from './care-helpers.ts';
import { at, day as localDay, pick, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});

it('TBL-051 every visit of the day shows its place, request, hand-over note and the clean-up after it', async () => {
  const first = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)], { note: 'Tanpa pengering' });
  const second = await booked(w, at(0, '13:00'), [pick(w.service.cut, w.staff.mira)], { note: 'Datang dengan anak' });
  const day = async (c = w.rani) => ok(await c.get(`/v1/branches/${w.branch}/my-day`)).visits;
  const item = ok(await w.mira.get(second.care)).items[0];
  ok(await w.mira.post(`${second.care}/handoff`, { itemId: item.id, fromStaffId: w.staff.mira, toStaffId: w.staff.rani, note: 'Poni sudah dibahas' }));
  const visits = await day();
  expect(visits.map((v: any) => v.id)).toEqual([first.id, second.id]);
  expect(visits[0]).toMatchObject({ requestNote: 'Tanpa pengering', handover: [], ends: at(0, '11:00'), buffer: { start: at(0, '11:00'), end: at(0, '11:10') } });
  expect(visits[1]).toMatchObject({
    requestNote: 'Datang dengan anak',
    handover: [{ from: 'Mira', note: 'Poni sudah dibahas' }],
    buffer: { start: at(0, '14:00'), end: at(0, '14:10') },
  });
  for (const v of visits) expect(v.units).toHaveLength(1);
  // The previous practitioner no longer sees any of it.
  expect(await day(w.mira)).toEqual([]);
});

it('TBL-051 an empty day says when the next visit is', async () => {
  const day = async (n: number) => ok(await w.mira.get(`/v1/branches/${w.branch}/my-day?date=${localDay(n)}`));
  expect((await day(2)).next).toBeNull();
  const later = await booked(w, at(4, '13:00'), [pick(w.service.cut, w.staff.mira)]);
  await booked(w, at(3, '13:00'), [pick(w.service.cut, w.staff.rani)]);
  expect(await day(2)).toMatchObject({ visits: [], next: at(4, '13:00') });
  // The day of the visit itself lists it, and asks for nothing more.
  expect(await day(4)).toMatchObject({ visits: [{ id: later.id }], next: null });
});
