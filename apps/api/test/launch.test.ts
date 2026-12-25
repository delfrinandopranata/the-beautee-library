import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const url = (b: string, rest: string) => `/v1/branches/${b}/${rest}`;

describe('TBL-005 opening an outlet', () => {
  it('says exactly what is still missing', async () => {
    const ready = (await w.manager.get(url(w.branch, 'launch'))).body;
    expect(ready.steps).toEqual({
      contact: false,
      hours: true,
      terms: true,
      services: true,
      places: true,
      people: true,
      accounts: true,
      online: true,
      wording: false,
      recovery: false,
    });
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

  it('records who checked the wording and whom to call, for that outlet only', async () => {
    const step = (s: string) => url(w.branch, `launch/${s}`);
    expect((await w.desk.put(step('wording'), { who: 'Ibu Ratna' })).status).toBe(403);
    expect((await w.manager.put(step('wording'), { who: ' ' })).status).toBe(422);
    expect((await w.manager.put(step('hours'), { who: 'Ibu Ratna' })).status).toBe(422);
    expect((await w.manager.put(step('wording'), { who: 'Ibu Ratna' })).status).toBe(200);
    expect((await w.manager.put(step('recovery'), { who: 'Ayu, then Budi' })).status).toBe(200);
    expect((await w.manager.put(step('recovery'), { who: 'Budi, then Ayu' })).status).toBe(200);
    const { steps, confirmed } = (await w.manager.get(url(w.branch, 'launch'))).body;
    expect(steps).toMatchObject({ wording: true, recovery: true });
    expect(confirmed.map((x: { step: string; who: string }) => `${x.step}: ${x.who}`).sort()).toEqual(['recovery: Budi, then Ayu', 'wording: Ibu Ratna']);
    expect((await w.owner.get(url(w.other, 'launch'))).body.steps).toMatchObject({ wording: false, recovery: false });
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

  it('names the services that nobody could start, and the visit says why', async () => {
    const booked = await bookDesk(w, at(5, '14:00'), [pick(w.service.cut, w.staff.rani)]);
    const visit = (await sql('SELECT id FROM visits ORDER BY created_at DESC, id DESC LIMIT 1'))[0].id;
    expect(booked.status).toBe(201);
    const read = async () => (await w.manager.get(url(w.branch, `care/visits/${visit}`))).body.items[0].signsIn;
    expect(await read()).toBe(true);
    await sql("DELETE FROM grants WHERE role = 'practitioner'");
    const now = (await w.manager.get(url(w.branch, 'launch'))).body;
    expect(now.steps).toMatchObject({ people: true, accounts: false });
    expect(now.unmanned.length).toBeGreaterThan(0);
    expect(await read()).toBe(false);
  });
});
