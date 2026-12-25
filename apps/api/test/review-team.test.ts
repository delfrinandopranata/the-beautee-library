import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Db } from '../src/core/db.ts';
import { at, bookDesk, day, member, now, pick, type Reply, sql, type World, world } from './helpers.ts';
import { tick } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const b = (path: string) => `/v1/branches/${w.branch}/${path}`;
const done = <T = any>(r: Reply): T => {
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
let c = 0;
const entry = async (staffId: string, kind: string, when: number) => {
  const id = `clk_rev${++c}`;
  await sql("INSERT INTO clock_events (id, staff_id, branch_id, kind, at, actor) VALUES (?, ?, ?, ?, ?, 'x')", id, staffId, w.branch, kind, when);
  return id;
};

describe('a shift that ends after midnight', () => {
  const sheet = (date: string, expected: number, staffId = w.staff.mira) => w.manager.post(b('timesheets'), { staffId, from: date, to: date, overtime: false, expected });

  it('waits for the correction of its end and stays as approved afterwards', async () => {
    await entry(w.staff.mira, 'in', at(-10, '16:00'));
    const out = await entry(w.staff.mira, 'out', at(-9, '01:00'));
    const change = (when: number) => w.mira.post(b('clock/requests'), { action: 'change', eventId: out, kind: 'out', at: when, reason: 'Left earlier' });
    const ask = done(await change(at(-9, '00:30')));
    // The request is about 00:30 of the next date, but the hours belong to the day the shift began.
    expect((await sheet(day(-10), 540)).body.code).toBe('request_waiting');
    done(await w.manager.post(b(`clock/requests/${ask.id}/decide`), { approve: true }));
    done(await sheet(day(-10), 510));
    const newest = (await sql('SELECT id FROM clock_events WHERE corrects = ?', out))[0].id;
    const late = { action: 'change', eventId: newest, kind: 'out', at: at(-9, '02:00'), reason: 'Again' };
    expect((await w.mira.post(b('clock/requests'), late)).body.code).toBe('timesheet_approved');
    expect((await w.manager.post(b('clock/requests'), { ...late, staffId: w.staff.mira })).body.code).toBe('timesheet_approved');
    // A day of its own still takes corrections.
    done(await w.mira.post(b('clock/requests'), { action: 'add', kind: 'in', at: at(-9, '09:00'), reason: 'Forgot' }));
  });

  it('shows its end next to its start', async () => {
    const start = await entry(w.staff.mira, 'in', at(-20, '15:00'));
    const out = await entry(w.staff.mira, 'out', at(-19, '00:20'));
    await entry(w.staff.mira, 'in', at(-19, '10:00'));
    await entry(w.staff.mira, 'out', at(-19, '12:00'));
    const seen = done(await w.manager.get(b(`attendance/${w.staff.mira}/entries?from=${day(-20)}&to=${day(-20)}`))).entries;
    expect(seen.map((e: any) => e.id)).toEqual([start, out]);
  });

  it('cannot leave an approved day through a request made before the approval', async () => {
    const start = await entry(w.staff.rani, 'in', at(-14, '09:00'));
    await entry(w.staff.rani, 'out', at(-14, '17:00'));
    const ask = done(await w.rani.post(b('clock/requests'), { action: 'change', eventId: start, kind: 'in', at: at(-15, '09:00'), reason: 'Wrong day' }));
    expect((await sheet(day(-14), 480, w.staff.rani)).body.code).toBe('request_waiting');
    // Approved before this rule existed: the decision itself checks again.
    await sql(
      "INSERT INTO timesheets (id, staff_id, branch_id, date_from, date_to, worked_minutes, break_minutes, overtime_minutes, overtime_approved, approved_by, approved_at) VALUES ('tms_old', ?, ?, ?, ?, 480, 0, 0, 0, 'x', 1)",
      w.staff.rani,
      w.branch,
      day(-14),
      day(-14),
    );
    expect((await w.manager.post(b(`clock/requests/${ask.id}/decide`), { approve: true })).body.code).toBe('timesheet_approved');
  });
});

describe('pausing someone here', () => {
  const open = (visitId: string, reason: string) => sql("SELECT reason FROM interventions WHERE visit_id = ? AND reason = ? AND state = 'open'", visitId, reason);

  it('lists their visits each time and clears the list when they are back', async () => {
    const v = done(await bookDesk(w, at(5, '10:00'), [pick(w.service.cut, w.staff.mira)])).visitId;
    const assign = async (active: boolean) => done(await w.manager.post(b(`team/${w.staff.mira}/assign`), { active }));
    await assign(false);
    expect(await open(v, 'roster')).toHaveLength(1);
    await assign(true);
    expect(await open(v, 'roster')).toHaveLength(0);
    await assign(false);
    await assign(false);
    expect(await open(v, 'roster')).toHaveLength(1);
    await assign(true);
  });

  it('does the same for a skill that is taken away and given back', async () => {
    const v = done(await bookDesk(w, at(5, '13:00'), [pick(w.service.cut, w.staff.mira)])).visitId;
    const held = await sql('SELECT service_id, valid_from FROM staff_skills WHERE staff_id = ? AND branch_id = ?', w.staff.mira, w.branch);
    const all = held.map((s) => ({ serviceId: s.service_id, validFrom: s.valid_from }));
    const save = async (skills: object[]) => done(await w.manager.put(b(`team/${w.staff.mira}/skills`), { skills }));
    const without = all.filter((s) => s.serviceId !== w.service.cut);
    await save(without);
    expect(await open(v, 'skill')).toHaveLength(1);
    // Saving something else leaves the open question alone.
    await save(without);
    expect(await open(v, 'skill')).toHaveLength(1);
    await save(all);
    expect(await open(v, 'skill')).toHaveLength(0);
    await save(without);
    expect(await open(v, 'skill')).toHaveLength(1);
    await save(all);
  });
});

describe('leave', () => {
  it('approved while its owner withdraws it never leaves a closed calendar behind', async () => {
    const id = done(await w.rani.post(b('leave'), { kind: 'annual', from: day(12), to: day(12) })).id;
    // The withdrawal has read the request. Before it writes, the manager approves.
    const write = Db.prototype.write;
    vi.spyOn(Db.prototype, 'write').mockImplementationOnce(async function (this: Db, parts) {
      done(await w.manager.post(b(`leave/${id}/decide`), { approve: true }));
      return write.call(this, parts);
    });
    const r = await w.rani.post(b(`leave/${id}/cancel`));
    vi.restoreAllMocks();
    expect(r.body.code).toBe('already_decided');
    expect(await sql('SELECT state FROM leave_requests WHERE id = ?', id)).toEqual([{ state: 'approved' }]);
    done(await w.rani.post(b(`leave/${id}/cancel`)));
    expect(await sql('SELECT id FROM blocks WHERE source = ? AND released_at IS NULL', `leave:${id}`)).toEqual([]);
  });
});

describe('the last day of a team member', () => {
  it('is kept for everyone even when one record cannot be closed', async () => {
    // Without any outlet there is no local date to go by.
    await sql("INSERT INTO resources (id, kind, name) VALUES ('st_stuck', 'person', 'Stuck')");
    await sql("INSERT INTO staff (id, name, slug, last_day) VALUES ('st_stuck', 'Stuck', 'stuck', '2020-01-01')");
    const gone = await member('leaver', [{ role: 'reception', branchId: w.branch }]);
    done(await w.manager.post(b(`team-accounts/${gone.userId}`)));
    await sql('UPDATE staff SET last_day = ? WHERE user_id = ?', day(-2), gone.userId);
    await tick();
    expect(await sql('SELECT status FROM staff WHERE user_id = ?', gone.userId)).toEqual([{ status: 'ended' }]);
    expect(await sql('SELECT status FROM users WHERE id = ?', gone.userId)).toEqual([{ status: 'ended' }]);
  });
});

describe('closing yesterday the next morning', () => {
  it('asks about yesterday, not about people and the drawer of today', async () => {
    const seen = async () => Object.fromEntries(done(await w.manager.get(b(`day/${day(-1)}`))).closing.checks.map((x: any) => [x.key, x.count]));
    const people = [w.staff.rani, w.staff.mira];
    for (const p of people) {
      await entry(p, 'in', at(-1, '09:00'));
      await entry(p, 'out', at(-1, '17:00'));
    }
    const early = Math.min(now() - 1, at(0, '00:05'));
    await entry(w.staff.rani, 'in', Math.max(early, at(0, '00:00')));
    await sql("INSERT INTO drawers (id, branch_id, business_date, opening, opened_by) VALUES ('dr_today', ?, ?, 0, 'x')", w.branch, day(0));
    expect(await seen()).toMatchObject({ clocked_in: 0, drawer: 0 });
    // Someone who never clocked out yesterday is still on the list.
    const out = (await sql("SELECT id FROM clock_events WHERE staff_id = ? AND kind = 'out' AND at = ?", w.staff.mira, at(-1, '17:00')))[0].id;
    await sql(
      "INSERT INTO clock_events (id, staff_id, branch_id, kind, at, corrects, void, reason, actor) VALUES ('clk_gone', ?, ?, 'out', ?, ?, 1, 'x', 'x')",
      w.staff.mira,
      w.branch,
      at(-1, '17:00'),
      out,
    );
    expect(await seen()).toMatchObject({ clocked_in: 1 });
  });
});
