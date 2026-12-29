import { beforeAll, describe, expect, it } from 'vitest';
import { nextDue } from '../src/modules/operations/tasks.ts';
import { ok, openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, member, sql, type World, world } from './helpers.ts';

let w: World;
let path: string;
beforeAll(async () => {
  openDay();
  w = await world();
  path = `/v1/branches/${w.branch}/tasks`;
});
const day = (days: number) => new Date((at(days, '12:00') + 7 * 3600) * 1000).toISOString().slice(0, 10);
const list = async (who: { get: (path: string) => Promise<any> }) => ok(await who.get(path));
const texts = async (who: { get: (path: string) => Promise<any> }) => (await list(who)).open.map((x: any) => x.body);
const task = (body: string, more: object = {}) => ({ body, due: day(0), assignee: null, repeats: 'no', ...more });
const clear = async () => sql('DELETE FROM team_tasks');

describe('the next day of a repeated task (TBL-051)', () => {
  it('skips the turns that passed, and a month returns to its own day', () => {
    expect(nextDue({ due: '2027-01-31', firstDue: '2027-01-31', repeats: 'no' }, '2027-01-31')).toBeNull();
    expect(nextDue({ due: '2027-01-01', firstDue: '2027-01-01', repeats: 'day' }, '2027-01-05')).toBe('2027-01-06');
    expect(nextDue({ due: '2027-01-01', firstDue: '2027-01-01', repeats: 'week' }, '2027-01-08')).toBe('2027-01-15');
    // Done before its day: that turn is over all the same.
    expect(nextDue({ due: '2027-01-08', firstDue: '2027-01-01', repeats: 'week' }, '2027-01-06')).toBe('2027-01-15');
    expect(nextDue({ due: '2027-01-31', firstDue: '2027-01-31', repeats: 'month' }, '2027-01-31')).toBe('2027-02-28');
    expect(nextDue({ due: '2027-02-28', firstDue: '2027-01-31', repeats: 'month' }, '2027-02-28')).toBe('2027-03-31');
    expect(nextDue({ due: '2027-11-30', firstDue: '2027-11-30', repeats: 'month' }, '2028-02-10')).toBe('2028-02-29');
  });
});

describe('the task list of an outlet (TBL-051)', () => {
  it('shows a task to who has it, and one without a name to everyone', async () => {
    const { id } = ok(await w.manager.post(path, task('  Potret pajangan baru  ', { assignee: 'usr_mira' })));
    ok(await w.manager.post(path, task('Panggil teknisi AC', { due: day(3) })));
    await drain();
    const told = await sql('SELECT user_id FROM notifications WHERE event_id LIKE ?', `task:${id}:%`);
    expect(told).toEqual([{ user_id: 'usr_mira' }]);

    const mira = await list(w.mira);
    expect(mira.open.map((x: any) => [x.body, x.mine])).toEqual([
      ['Potret pajangan baru', true],
      ['Panggil teknisi AC', false],
    ]);
    expect(mira.team).toEqual([]);
    expect(await texts(w.rani)).toEqual(['Panggil teknisi AC']);
    expect(await texts(w.manager)).toHaveLength(2);
    expect((await list(w.manager)).team.map((x: any) => x.id)).toEqual(expect.arrayContaining(['usr_mira', 'usr_rani', 'usr_desk']));
    // It is not Rani's to tick off, and not even known to exist.
    expect((await w.rani.post(`${path}/${id}/done`, {})).status).toBe(404);

    ok(await w.mira.post(`${path}/${id}/done`, {}));
    expect((await w.mira.post(`${path}/${id}/done`, {})).body).toMatchObject({ code: 'task_done' });
    expect((await sql('SELECT read_at FROM notifications WHERE event_id LIKE ?', `task:${id}:%`))[0]?.read_at).not.toBeNull();
    const [done] = (await list(w.manager)).done;
    expect(done).toMatchObject({ id, doneBy: 'mira', reopens: true });
    expect((await list(w.rani)).done).toEqual([]);
  });

  it('can be opened again by who ticked it off or a manager, for a week', async () => {
    await clear();
    const { id } = ok(await w.manager.post(path, task('Hitung handuk')));
    ok(await w.rani.post(`${path}/${id}/done`, {}));
    expect((await list(w.mira)).done[0]).toMatchObject({ id, reopens: false });
    expect((await w.mira.post(`${path}/${id}/reopen`, {})).status).toBe(403);
    ok(await w.rani.post(`${path}/${id}/reopen`, {}));
    expect((await w.rani.post(`${path}/${id}/reopen`, {})).status).toBe(403);
    expect(await texts(w.mira)).toEqual(['Hitung handuk']);
    ok(await w.mira.post(`${path}/${id}/done`, {}));
    ok(await w.manager.post(`${path}/${id}/reopen`, {}));
    ok(await w.mira.post(`${path}/${id}/done`, {}));
    await sql('UPDATE team_tasks SET done_at = done_at - 8 * 86400 WHERE id = ?', id);
    expect((await list(w.manager)).done).toEqual([]);
    expect((await w.manager.post(`${path}/${id}/reopen`, {})).body).toMatchObject({ code: 'not_found' });
  });

  it('brings a repeated task back once, for the same person', async () => {
    await clear();
    const { id } = ok(await w.manager.post(path, task('Cek kotak P3K', { assignee: 'usr_mira', repeats: 'week' })));
    const answers = await Promise.all([w.mira.post(`${path}/${id}/done`, {}), w.manager.post(`${path}/${id}/done`, {})]);
    expect(answers.map((x) => x.status).sort()).toEqual([200, 409]);
    const { open, done } = await list(w.mira);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ body: 'Cek kotak P3K', due: day(7), mine: true, repeats: 'week', by: 'manager' });
    expect(done[0]).toMatchObject({ id, reopens: false });
    expect((await w.manager.post(`${path}/${id}/reopen`, {})).body).toMatchObject({ code: 'not_found' });
    // Removing ends it.
    ok(await w.manager.post(`${path}/${open[0].id}/remove`, {}));
    expect(await texts(w.mira)).toEqual([]);
    expect((await w.mira.post(`${path}/${open[0].id}/done`, {})).status).toBe(404);
  });

  it('is written by managers only, for the team of one outlet', async () => {
    await clear();
    await member('elsewhere', [{ role: 'practitioner', branchId: w.other }]);
    expect((await w.desk.post(path, task('Halo'))).status).toBe(403);
    expect((await w.manager.post(path, task('Halo', { assignee: 'usr_elsewhere' }))).status).toBe(404);
    const { id } = ok(await w.manager.post(path, task('Halo')));
    expect((await w.mira.post(`${path}/${id}/remove`, {})).status).toBe(403);
    const other = `/v1/branches/${w.other}/tasks`;
    expect((await w.mira.get(other)).status).toBeGreaterThanOrEqual(403);
    expect(ok(await w.owner.get(other)).open).toEqual([]);
    expect((await w.owner.post(`${other}/${id}/done`, {})).status).toBe(404);
    expect((await w.owner.post(`${other}/${id}/remove`, {})).body).toMatchObject({ code: 'not_found' });
  });

  it('refuses an empty task, a day that passed or is far away, and more than a hundred', async () => {
    await clear();
    expect((await w.manager.post(path, task('  '))).status).toBe(422);
    expect((await w.manager.post(path, task('x'.repeat(301)))).status).toBe(422);
    for (const due of [day(-1), day(367)]) expect((await w.manager.post(path, task('Halo', { due }))).body).toMatchObject({ code: 'invalid_date' });
    await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
      INSERT INTO team_tasks (id, branch_id, body, due, first_due, created_by) SELECT 'tsk_' || i, '${w.branch}', 'Tugas', '${day(1)}', '${day(1)}', 'usr_manager' FROM n`);
    expect((await w.manager.post(path, task('Satu lagi'))).body).toMatchObject({ code: 'tasks_full' });
    await clear();
  });

  it('keeps a task that nobody did, as late', async () => {
    const due = day(0);
    ok(await w.manager.post(path, task('Ganti lampu')));
    pass(15 * 60);
    const late = await member('late', [{ role: 'reception', branchId: w.branch }]);
    const d = await list(late);
    expect(d.today).toBe(day(0));
    expect(d.today > due).toBe(true);
    expect(d.open).toMatchObject([{ body: 'Ganti lampu', due }]);
  });
});
