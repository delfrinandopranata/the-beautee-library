import { beforeAll, describe, expect, it } from 'vitest';
import { tellExpiry } from '../src/modules/operations/expiry.ts';
import { ok, openDay } from './care-helpers.ts';
import { at, member, sql, type World, world } from './helpers.ts';
import { system } from './insight-helpers.ts';

let w: World;
let path: string;
beforeAll(async () => {
  openDay();
  w = await world();
  path = `/v1/branches/${w.branch}/expiry-dates`;
});
/** Only this job: the others would end the sign-ins of a test that looks a year ahead. */
const tick = (when: number) => tellExpiry(system(when));
const day = (days: number) => new Date((at(days, '12:00') + 7 * 3600) * 1000).toISOString().slice(0, 10);
const paper = (more: object = {}) => ({ kind: 'contract', title: 'Sewa ruko', userId: null, runsOut: day(40), remindDays: 30, note: '', ...more });
const list = async () => ok(await w.manager.get(path)).items as any[];
const told = async (id: string) =>
  (await sql('SELECT DISTINCT kind, read_at IS NOT NULL AS seen FROM notifications WHERE event_id LIKE ? ORDER BY kind', `expiry:${id}:%`)) as { kind: string; seen: number }[];
const waits = async () => (ok(await w.manager.get(`/v1/branches/${w.branch}/reports/attention`)).items as any[]).find((i) => i.kind === 'expiry')?.n ?? 0;

describe('dates that run out (TBL-076)', () => {
  it('are told to managers ahead of time and on the last day, once each', async () => {
    const { id } = ok(await w.manager.post(path, paper()));
    await tick(at(9, '12:00'));
    expect(await told(id)).toEqual([]);
    await tick(at(10, '00:30'));
    await tick(at(10, '12:00'));
    expect(await told(id)).toEqual([{ kind: 'expiry_soon', seen: 0 }]);
    const people = await sql('SELECT user_id FROM notifications WHERE event_id LIKE ? ORDER BY user_id', `expiry:${id}:%`);
    expect(people.map((p) => p.user_id)).toEqual(['usr_manager', 'usr_owner']);
    await tick(at(40, '08:00'));
    await tick(at(41, '08:00'));
    expect((await told(id)).map((n) => n.kind)).toEqual(['expiry_last', 'expiry_soon']);

    // Renewed: the old news is over, and the new date is told again.
    ok(await w.manager.put(`${path}/${id}`, { ...paper({ runsOut: day(400) }), version: 1 }));
    expect((await told(id)).every((n) => n.seen)).toBe(true);
    await tick(at(370, '08:00'));
    expect((await told(id)).filter((n) => !n.seen)).toEqual([{ kind: 'expiry_soon', seen: 0 }]);
    // Put back to a date that was told before, it is told again.
    ok(await w.manager.put(`${path}/${id}`, { ...paper(), version: 2 }));
    await tick(at(10, '12:00'));
    expect((await told(id)).filter((n) => !n.seen)).toEqual([{ kind: 'expiry_soon', seen: 0 }]);
    expect((await w.manager.put(`${path}/${id}`, { ...paper(), version: 1 })).body).toMatchObject({ code: 'stale_version' });
    ok(await w.manager.post(`${path}/${id}/remove`, {}));
    expect(await list()).toEqual([]);
    expect((await told(id)).every((n) => n.seen)).toBe(true);
    expect((await w.manager.post(`${path}/${id}/remove`, {})).body).toMatchObject({ code: 'not_found' });
    expect((await w.manager.put(`${path}/${id}`, { ...paper(), version: 3 })).status).toBe(404);
  });

  it('count as open work from the day of the reminder, and a date that has come already gives no early notice', async () => {
    const near = ok(await w.manager.post(path, paper({ title: 'Izin usaha', kind: 'permit', runsOut: day(5) }))).id;
    ok(await w.manager.post(path, paper({ title: 'Asuransi', kind: 'insurance', runsOut: day(-3) })));
    ok(await w.manager.post(path, paper({ title: 'Sertifikat', kind: 'certificate', userId: 'usr_mira', runsOut: day(200) })));
    expect((await list()).map((x) => [x.title, x.person])).toEqual([
      ['Asuransi', null],
      ['Izin usaha', null],
      ['Sertifikat', 'mira'],
    ]);
    expect(await waits()).toBe(2);
    await tick(at(1, '08:00'));
    expect(await told(near)).toEqual([]);
    await tick(at(5, '08:00'));
    expect(await told(near)).toEqual([{ kind: 'expiry_last', seen: 0 }]);
  });

  it('are for managers of the outlet only, about people who work there', async () => {
    await member('elsewhere', [{ role: 'practitioner', branchId: w.other }]);
    const [{ id }] = await list();
    for (const who of [w.desk, w.mira]) {
      expect((await who.get(path)).status).toBe(403);
      expect((await who.post(path, paper())).status).toBe(403);
      expect((await who.post(`${path}/${id}/remove`, {})).status).toBe(403);
    }
    expect((await w.manager.post(path, paper({ userId: 'usr_elsewhere' }))).status).toBe(404);
    const other = `/v1/branches/${w.other}/expiry-dates`;
    expect(ok(await w.owner.get(other)).items).toEqual([]);
    expect((await w.owner.put(`${other}/${id}`, { ...paper(), version: 1 })).status).toBe(404);
    expect((await w.owner.post(`${other}/${id}/remove`, {})).body).toMatchObject({ code: 'not_found' });
  });

  it('refuse an empty name, a date a lifetime away and more than two hundred', async () => {
    expect((await w.manager.post(path, paper({ title: ' ' }))).status).toBe(422);
    expect((await w.manager.post(path, paper({ remindDays: 366 }))).status).toBe(422);
    expect((await w.manager.post(path, paper({ runsOut: '2126-01-01' }))).body).toMatchObject({ code: 'invalid_date' });
    await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
      INSERT INTO expiry_dates (id, branch_id, kind, title, runs_out, remind_days, remind_on, created_by) SELECT 'exp_' || i, '${w.branch}', 'other', 'Lain', '${day(300)}', 7, '${day(293)}', 'usr_manager' FROM n`);
    expect((await w.manager.post(path, paper())).body).toMatchObject({ code: 'expiry_full' });
  });
});
