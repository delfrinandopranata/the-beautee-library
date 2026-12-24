import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, pick, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const url = (b: string, rest: string) => `/v1/branches/${b}/${rest}`;

describe('TBL-005 opening an outlet', () => {
  it('says exactly what is still missing', async () => {
    const ready = (await w.manager.get(url(w.branch, 'launch'))).body;
    expect(ready.steps).toEqual({ contact: false, hours: true, terms: true, services: true, places: true, people: true, online: true });
    expect(ready.missingPlaces).toEqual([]);
    // The second outlet offers the same services but has no team, chairs or basins.
    const second = (await w.owner.get(url(w.other, 'launch'))).body;
    expect(second.steps).toMatchObject({ services: true, places: false, people: false });
    expect(second.missingPlaces.sort()).toEqual(['basin', 'chair']);
  });

  it('is only for those who manage the outlet', async () => {
    expect((await w.desk.get(url(w.branch, 'launch'))).status).toBe(403);
    expect((await w.manager.get(url(w.other, 'launch'))).status).toBe(403);
    expect((await w.desk.put(url(w.branch, 'time-zone'), { timeZone: 'Asia/Makassar' })).status).toBe(403);
  });

  it('corrects the time zone until visits are agreed in it', async () => {
    expect((await w.manager.put(url(w.branch, 'time-zone'), { timeZone: 'Mars/Olympus' })).status).toBe(422);
    expect((await w.manager.put(url(w.branch, 'time-zone'), { timeZone: 'Asia/Kuala_Lumpur' })).status).toBe(200);
    expect((await w.manager.get(url(w.branch, 'settings'))).body.timeZone).toBe('Asia/Kuala_Lumpur');
    expect((await w.manager.put(url(w.branch, 'time-zone'), { timeZone: 'Asia/Jakarta' })).status).toBe(200);
    expect((await bookDesk(w, at(3, '10:00'), [pick(w.service.cut)])).status).toBe(201);
    const refused = await w.manager.put(url(w.branch, 'time-zone'), { timeZone: 'Asia/Makassar' });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('time_zone_in_use');
  });
});
