import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { at, bookDesk, pick, sql, type World, world } from './helpers.ts';
import { ok, past, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});

it('says whose first visit it is, to reception and to the practitioner (TBL-047, TBL-051)', async () => {
  const before = await past(w, 20);
  const book = async (hour: string, who: object = {}) => ok(await bookDesk(w, at(0, hour), [pick(w.service.cut, w.staff.rani)], who)).visitId;
  const known = await book('12:00', { clientId: before.clientId, contact: undefined });
  const fresh = await book('14:00');
  const again = await book('16:00', { clientId: (await sql('SELECT client_id FROM visits WHERE id = ?', fresh))[0].client_id, contact: undefined });
  const lists = async () => {
    const seen = [];
    for (const [c, path] of [
      [w.desk, 'arrivals'],
      [w.rani, 'my-day'],
    ] as const) {
      const { visits } = ok(await c.get(url(w, path)));
      seen.push(Object.fromEntries(visits.map((v: { id: string; first: boolean }) => [v.id, v.first])));
    }
    expect(seen[0]).toEqual(seen[1]);
    return seen[0];
  };
  // A visit that is booked but not done yet does not count.
  expect(await lists()).toEqual({ [known]: false, [fresh]: true, [again]: true });
  // Only a finished one counts.
  await sql('DROP TRIGGER IF EXISTS visit_guard');
  await sql("UPDATE visits SET state = 'cancelled' WHERE id = ?", before.id);
  expect((await lists())?.[known]).toBe(true);
});
