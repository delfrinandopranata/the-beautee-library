import { beforeAll, describe, expect, it } from 'vitest';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, day, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let boss: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  w = await world();
  boss = await member('boss', [{ role: 'manager', branchId: w.branch }]);
});
const b = (path: string) => `/v1/branches/${w.branch}/${path}`;
let c = 0;
const entry = (staffId: string, kind: string, when: number) => {
  const id = `clk_test${++c}`;
  return sql("INSERT INTO clock_events (id, staff_id, branch_id, kind, at, actor) VALUES (?, ?, ?, ?, ?, 'x')", id, staffId, w.branch, kind, when).then(() => id);
};

describe('attendance', () => {
  it('clocks in and out from the own account, in order, without any location', async () => {
    expect((await w.rani.get(b('my-time'))).body.next).toEqual(['in']);
    const k = key();
    const first = await w.rani.post(b('clock'), { kind: 'in' }, k);
    expect(first.status).toBe(201);
    expect((await w.rani.post(b('clock'), { kind: 'in' }, k)).body).toEqual(first.body);
    expect((await w.rani.post(b('clock'), { kind: 'in' })).body.code).toBe('clock_order');
    expect((await w.rani.post(b('clock'), { kind: 'in', latitude: 1 } as any)).status).toBe(422);
    const twice = await Promise.all([w.rani.post(b('clock'), { kind: 'break_start' }), w.rani.post(b('clock'), { kind: 'break_start' })]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await w.rani.get(b('my-time'))).body.next).toEqual(['break_end']);
    expect((await w.rani.post(`/v1/branches/${w.other}/clock`, { kind: 'break_end' })).status).toBe(403);
    // The desk account is not on the team list yet.
    expect((await w.desk.post(b('clock'), { kind: 'in' })).body.code).toBe('not_on_team_list');
    await w.manager.post(b(`team-accounts/${w.desk.userId}`));
    expect((await w.desk.post(b('clock'), { kind: 'in' })).status).toBe(201);
  });

  it('a corrected timesheet keeps the original entry, and someone else has to agree', async () => {
    await entry(w.staff.mira, 'in', at(-3, '09:00'));
    const out = await entry(w.staff.mira, 'out', at(-3, '12:00'));
    const ask = { action: 'change', eventId: out, kind: 'out', at: at(-3, '19:30'), reason: 'Forgot, left after closing' };
    const r = await w.mira.post(b('clock/requests'), ask);
    expect(r.body.state).toBe('requested');
    expect((await w.mira.post(b('clock/requests'), ask)).body.code).toBe('request_waiting');
    expect((await w.mira.post(b(`clock/requests/${r.body.id}/decide`), { approve: true })).status).toBe(403);
    expect((await w.manager.post(b(`clock/requests/${r.body.id}/decide`), { approve: true })).status).toBe(200);
    expect((await w.manager.post(b(`clock/requests/${r.body.id}/decide`), { approve: true })).body.code).toBe('already_decided');
    const rows = (await w.manager.get(b(`attendance/${w.staff.mira}/entries?from=${day(-3)}&to=${day(-3)}`))).body.entries;
    expect(rows).toMatchObject([
      { kind: 'in', at: at(-3, '09:00') },
      { id: out, kind: 'out', at: at(-3, '12:00'), corrects: null },
      { kind: 'out', at: at(-3, '19:30'), corrects: out, reason: 'Forgot, left after closing' },
    ]);
    await expect(sql('UPDATE clock_events SET at = 1 WHERE id = ?', out)).rejects.toThrow(/clock_immutable/);
    const mira = (await w.manager.get(b(`attendance?from=${day(-4)}&to=${day(-1)}`))).body.people.find((p: any) => p.id === w.staff.mira);
    expect(mira).toMatchObject({ worked: 630, overtime: 90, open: false });

    const approve = { staffId: w.staff.mira, from: day(-4), to: day(-1), overtime: true };
    expect((await w.manager.post(b('timesheets'), { ...approve, expected: 1 })).body.code).toBe('hours_changed');
    expect((await w.manager.post(b('timesheets'), { ...approve, expected: 630 })).status).toBe(201);
    expect((await w.manager.post(b('timesheets'), { ...approve, from: day(-3), expected: 630 })).body.code).toBe('timesheet_approved');
    expect((await w.mira.post(b('clock/requests'), { action: 'add', kind: 'in', at: at(-2, '09:00'), reason: 'x' })).body.code).toBe('timesheet_approved');
    const csv = await w.manager.get(b(`timesheets/export?from=${day(-4)}&to=${day(-1)}`));
    expect(csv.body).toContain('630');
    expect((await w.finance.get(b(`timesheets/export?from=${day(-4)}&to=${day(-1)}`))).status).toBe(200);
    expect((await w.desk.get(b(`timesheets/export?from=${day(-4)}&to=${day(-1)}`))).status).toBe(403);

    // A mistake found later: the approval is taken back, corrected and given again.
    const approved = async () => (await w.manager.get(b(`attendance?from=${day(-4)}&to=${day(-1)}`))).body.people.find((p: any) => p.id === w.staff.mira).approved;
    const { id: first } = (await approved())[0];
    const reopen = (by = w.manager, id = first) => by.post(b(`timesheets/${id}/reopen`));
    expect((await reopen(w.desk)).status).toBe(403);
    expect((await reopen()).status).toBe(200);
    expect((await reopen()).status).toBe(404);
    expect(await approved()).toEqual([]);
    expect((await sql("SELECT detail FROM audit WHERE action = 'timesheet.reopen'"))[0].detail).toContain('630');
    expect((await w.manager.post(b('timesheets'), { ...approve, expected: 630 })).status).toBe(201);
    // Not once the hours stand on a locked statement.
    await sql("INSERT INTO payout_periods (id, branch_id, date_from, date_to, state) VALUES ('per_x', ?, ?, ?, 'locked')", w.branch, day(-5), day(-1));
    await sql("INSERT INTO payout_statements (id, period_id, staff_id, commission, adjustments, tips, total, detail) VALUES ('sta_x', 'per_x', ?, 0, 0, 0, 0, '[]')", w.staff.mira);
    expect((await reopen(w.manager, (await approved())[0].id)).body.code).toBe('hours_in_payout');
  });

  it('a manager corrects others at once but not themself', async () => {
    const id = (await w.manager.post(b(`team-accounts/${boss.userId}`))).body.id;
    const add = { action: 'add', kind: 'in', at: at(-2, '09:00'), reason: 'Paper note' };
    expect((await boss.post(b('clock/requests'), add)).body.state).toBe('requested');
    const mine = (await boss.get(b(`attendance?from=${day(-3)}&to=${day(-1)}`))).body.requests.find((r: any) => r.staffId === id);
    expect((await boss.post(b(`clock/requests/${mine.id}/decide`), { approve: true })).body.code).toBe('needs_other_person');
    expect((await boss.post(b('clock/requests'), { ...add, staffId: w.staff.rani })).body.state).toBe('approved');
    // An open shift cannot be approved.
    expect((await boss.post(b('timesheets'), { staffId: w.staff.rani, from: day(-2), to: day(-2), overtime: false, expected: 0 })).body.code).toBe('missing_clock_out');
    expect((await boss.post(b('timesheets'), { staffId: id, from: day(-2), to: day(-2), overtime: false, expected: 0 })).body.code).toBe('needs_other_person');
  });
});

describe('leave', () => {
  it('approved leave closes the calendar and marks overlapping visits for action', async () => {
    const booked = await bookDesk(w, at(6, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const visitId = booked.body.visitId ?? booked.body.id;
    const outside = await bookDesk(w, at(8, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    // In the last week of December the leave falls in the next year, while the balance shown is that of today.
    for (const d of new Set([day(0), day(6)].map((x) => x.slice(0, 4)))) await w.manager.put(b(`team/${w.staff.rani}/leave-days`), { year: Number(d), days: 12 });
    const r = await w.rani.post(b('leave'), { kind: 'annual', from: day(6), to: day(7) });
    expect(r.body).toMatchObject({ days: 2 });
    expect((await w.rani.post(b('leave'), { kind: 'sick', from: day(7), to: day(7) })).body.code).toBe('leave_overlap');
    expect((await w.manager.get(b(`leave/${r.body.id}/affected`))).body.visits.map((v: any) => v.id)).toEqual([visitId]);
    expect((await w.rani.post(b(`leave/${r.body.id}/decide`), { approve: true })).status).toBe(403);
    const done = await w.manager.post(b(`leave/${r.body.id}/decide`), { approve: true });
    expect(done.body.affected.map((v: any) => v.id)).toEqual([visitId]);
    expect(await sql("SELECT visit_id, reason FROM interventions WHERE state = 'open' AND reason = 'leave'")).toEqual([{ visit_id: visitId, reason: 'leave' }]);
    expect(outside.status).toBe(201);
    const free = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(7) });
    expect(free.body.slots).toEqual([]);
    expect((await w.rani.get(b('my-time'))).body.balance).toMatchObject({ allowance: 12 });
    expect((await sql("SELECT kind, user_id FROM notifications WHERE kind = 'leave_approved'"))[0].user_id).toBe(w.rani.userId);
    // Cancelling opens the calendar again and settles the list.
    expect((await w.mira.post(b(`leave/${r.body.id}/cancel`))).status).toBe(404);
    expect((await w.rani.post(b(`leave/${r.body.id}/cancel`))).status).toBe(200);
    expect(await sql("SELECT 1 FROM interventions WHERE state = 'open' AND reason = 'leave'")).toEqual([]);
    const again = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(7) });
    expect(again.body.slots.length).toBeGreaterThan(0);
  });
});

describe('who hears about leave', () => {
  const told = (id: string) =>
    sql(
      'SELECT kind, user_id AS userId, read_at IS NULL AS unread FROM notifications WHERE event_id LIKE ? OR event_id LIKE ? ORDER BY created_at, id',
      `absence:${id}:%`,
      `leave:${id}%`,
    );
  const ask = async (from: string, to = from) => (await w.rani.post(b('leave'), { kind: 'annual', from, to })).body.id as string;

  it('managers hear of a request, and no longer once it is answered or withdrawn', async () => {
    const id = await ask(day(20), day(21));
    const first = await told(id);
    expect(first.map((n) => n.kind)).toEqual(first.map(() => 'absence_asked'));
    const who = first.map((n) => n.userId);
    expect(who).toEqual(expect.arrayContaining([w.manager.userId, w.owner.userId, boss.userId]));
    for (const other of [w.rani.userId, w.desk.userId, w.finance.userId]) expect(who).not.toContain(other);
    const seen = (await w.manager.get('/v1/me/notices?limit=50')).body.items.find((n: any) => n.kind === 'absence_asked');
    expect(seen).toMatchObject({ person: 'Rani', params: { from: day(20), to: day(21) }, unread: true });
    expect((await w.rani.post(b(`leave/${id}/cancel`))).status).toBe(200);
    const after = await told(id);
    expect(after).toHaveLength(first.length);
    expect(after.every((n) => n.unread === 0)).toBe(true);
  });

  it('managers hear when approved leave is given back, and the person when a manager takes it back', async () => {
    const own = await ask(day(22));
    await w.manager.post(b(`leave/${own}/decide`), { approve: true });
    expect((await told(own)).filter((n) => n.kind === 'absence_asked').every((n) => n.unread === 0)).toBe(true);
    await w.rani.post(b(`leave/${own}/cancel`));
    expect((await told(own)).filter((n) => n.kind === 'absence_withdrawn').map((n) => n.userId)).toContain(w.manager.userId);
    const taken = await ask(day(23));
    await w.manager.post(b(`leave/${taken}/decide`), { approve: true });
    expect((await w.manager.post(b(`leave/${taken}/cancel`))).status).toBe(200);
    const news = await told(taken);
    expect(news.filter((n) => n.kind === 'leave_cancelled')).toEqual([{ kind: 'leave_cancelled', userId: w.rani.userId, unread: 1 }]);
    expect(news.some((n) => n.kind === 'absence_withdrawn')).toBe(false);
  });

  it('an answer weighs who else is away and the days that are left', async () => {
    const year = Number(day(24).slice(0, 4));
    await w.manager.put(b(`team/${w.staff.rani}/leave-days`), { year, days: 1 });
    const other = (await w.mira.post(b('leave'), { kind: 'sick', from: day(25), to: day(26) })).body.id;
    const id = await ask(day(24), day(25));
    const weigh = (await w.manager.get(b(`leave/${id}/affected`))).body;
    expect(weigh.away).toEqual([{ id: other, name: 'Mira', dateFrom: day(25), dateTo: day(26), state: 'requested' }]);
    const [mine] = await sql('SELECT days, days_next FROM leave_requests WHERE id = ?', id);
    const [took] = await sql(
      "SELECT COALESCE(SUM(CASE WHEN date_from >= ? THEN days - days_next ELSE days_next END), 0) AS n FROM leave_requests WHERE staff_id = ? AND kind = 'annual' AND state = 'approved' AND date_to >= ?",
      `${year}-01-01`,
      w.staff.rani,
      `${year}-01-01`,
    );
    expect(weigh.balance).toEqual({ year, allowance: 1, left: 1 - took.n - (mine.days - mine.days_next) });
    // Sick leave costs no days, and the kind is not told to anyone but the managers who answer.
    expect((await w.manager.get(b(`leave/${other}/affected`))).body.balance).toBeNull();
    expect((await w.rani.get(b(`leave/${other}/affected`))).status).toBe(403);
  });

  it('a visit that changes hands is news for both, not for the one who keeps it', async () => {
    const booked = await bookDesk(w, at(27, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const visitId = booked.body.visitId ?? booked.body.id;
    await drain(now() + 5);
    const [v] = await sql('SELECT version FROM visits WHERE id = ?', visitId);
    expect((await w.manager.post(b(`reassign/${visitId}/${w.staff.rani}`), { toStaffId: w.staff.mira, version: v.version })).status).toBe(200);
    await drain(now() + 5);
    const news = await sql("SELECT kind, user_id AS userId FROM notifications WHERE visit_id = ? AND audience = 'staff' ORDER BY kind", visitId);
    expect(news).toEqual([
      { kind: 'team_visit_given', userId: w.rani.userId },
      { kind: 'team_visit_new', userId: w.rani.userId },
      { kind: 'team_visit_new', userId: w.mira.userId },
    ]);
  });

  it('a visit that changes hands before anyone heard of it is told once', async () => {
    const booked = await bookDesk(w, at(27, '14:00'), [pick(w.service.cut, w.staff.rani)]);
    const visitId = booked.body.visitId ?? booked.body.id;
    const [v] = await sql('SELECT version FROM visits WHERE id = ?', visitId);
    expect((await w.manager.post(b(`reassign/${visitId}/${w.staff.rani}`), { toStaffId: w.staff.mira, version: v.version })).status).toBe(200);
    await drain(now() + 5);
    expect(await sql("SELECT user_id AS userId FROM notifications WHERE visit_id = ? AND kind = 'team_visit_new'", visitId)).toEqual([{ userId: w.mira.userId }]);
  });

  it('a manager records who called in sick, and their visits of that day are handed over together', async () => {
    const book = async (time: string) => (await bookDesk(w, at(29, time), [pick(w.service.cut, w.staff.rani)])).body;
    const ids = [(await book('10:00')).visitId, (await book('14:00')).visitId];
    const record = { staffId: w.staff.rani, kind: 'sick', from: day(29), to: day(29) };
    expect((await w.desk.post(b('absences'), record)).status).toBe(403);
    expect((await w.rani.post(b('absences'), record)).status).toBe(403);
    expect((await w.manager.post(b('absences'), { ...record, staffId: 'stf_none' })).status).toBe(404);
    expect((await w.manager.post(b('absences'), { ...record, to: day(28) })).body.code).toBe('date_order');
    expect((await w.manager.post(b('absences'), { ...record, kind: 'annual', from: day(-2) })).body.code).toBe('date_past');
    const r = await w.manager.post(b('absences'), record);
    expect(r.status).toBe(201);
    expect(r.body.affected.map((v: any) => v.id)).toEqual(ids);
    expect((await w.manager.post(b('absences'), record)).body.code).toBe('leave_overlap');
    expect(await sql('SELECT state, kind, decided_by FROM leave_requests WHERE id = ?', r.body.id)).toEqual([{ state: 'approved', kind: 'sick', decided_by: w.manager.userId }]);
    expect((await told(r.body.id)).map((n) => [n.kind, n.userId])).toEqual([['leave_recorded', w.rani.userId]]);
    // The calendar is closed for that day.
    expect((await bookDesk(w, at(29, '16:00'), [pick(w.service.cut, w.staff.rani)])).status).toBe(409);

    const path = b(`reassign-day/${w.staff.rani}?date=${day(29)}`);
    expect((await w.rani.get(path)).status).toBe(403);
    const plan = (await w.desk.get(path)).body;
    expect(plan.more).toBe(false);
    expect(plan.visits.map((v: any) => [v.id, v.proposal, v.people.map((p: any) => p.id)])).toEqual(ids.map((id) => [id, w.staff.mira, [w.staff.mira]]));
    for (const v of plan.visits) expect((await w.desk.post(b(`reassign/${v.id}/${w.staff.rani}`), { toStaffId: v.proposal, version: v.version })).status).toBe(200);
    expect((await w.desk.get(path)).body.visits).toEqual([]);
    // Taking it back opens the day again.
    expect((await w.manager.post(b(`leave/${r.body.id}/cancel`))).status).toBe(200);
    expect((await bookDesk(w, at(29, '16:00'), [pick(w.service.cut, w.staff.rani)])).status).toBe(201);
  });

  it('visits at the same time are not proposed to one person', async () => {
    const lina = await member('lina', [{ role: 'practitioner', branchId: w.branch }]);
    const linaId = (await w.manager.post(b(`team-accounts/${lina.userId}`))).body.id;
    // Someone away whose two visits overlap after a manager moved one of them by hand.
    const one = (await bookDesk(w, at(30, '10:00'), [pick(w.service.cut, w.staff.rani)])).body.visitId;
    const two = (await bookDesk(w, at(30, '14:00'), [pick(w.service.cut, w.staff.rani)])).body.visitId;
    expect((await w.manager.post(b('absences'), { staffId: w.staff.rani, kind: 'sick', from: day(30), to: day(30) })).status).toBe(201);
    await sql('UPDATE visits SET starts = (SELECT starts FROM visits WHERE id = ?), ends = (SELECT ends FROM visits WHERE id = ?) WHERE id = ?', one, one, two);
    const plan = (await w.manager.get(b(`reassign-day/${w.staff.rani}?date=${day(30)}`))).body.visits;
    expect(plan.map((v: any) => v.proposal).filter((x: any) => x === w.staff.mira)).toHaveLength(1);
    expect(plan.flatMap((v: any) => v.people.map((p: any) => p.id))).not.toContain(linaId);
    expect(plan.filter((v: any) => v.proposal === null)).toHaveLength(1);
  });
});

describe('opening and closing', () => {
  const sign = (who: any, kind: string, date: string, exceptions: object[] = [], handover = '') => who.post(b(`day/${date}/sign`), { kind, exceptions, handover });
  it('an unexplained cash difference or open work cannot close silently, and the next manager sees the handover', async () => {
    const today = day(0);
    const yesterday = day(-1);
    await sql(
      "INSERT INTO drawers (id, branch_id, business_date, opening, state, expected, counted, variance, opened_by) VALUES ('d1', ?, ?, 0, 'closed', 100, 90, -10, 'x')",
      w.branch,
      yesterday,
    );
    const seen = (await w.manager.get(b(`day/${yesterday}`))).body;
    expect(seen.closing.checks.find((x: any) => x.key === 'variance').count).toBe(1);
    const stop = await sign(w.manager, 'closing', yesterday);
    expect(stop.body.code).toBe('day_not_ready');
    expect(stop.body.details.checks).toContain('variance');
    expect(await sql('SELECT 1 FROM day_logs')).toEqual([]);
    const openKeys = stop.body.details.checks as string[];
    expect(
      (
        await sign(
          w.desk,
          'closing',
          yesterday,
          openKeys.map((k) => ({ key: k, reason: 'x' })),
        )
      ).status,
    ).toBe(403);
    const reasons = openKeys.map((k) => ({ key: k, reason: k === 'variance' ? 'Change given wrongly, client called' : 'Checked in person' }));
    expect((await sign(w.manager, 'closing', yesterday, reasons, 'Order more foil')).status).toBe(201);
    expect((await sign(w.manager, 'closing', yesterday, reasons)).body.code).toBe('day_signed');
    // The next morning shows it and cannot start without reading it.
    const morning = (await boss.get(b(`day/${today}`))).body;
    expect(morning.previous).toMatchObject({ handover: 'Order more foil', acknowledgedAt: null });
    expect(morning.previous.exceptions.find((e: any) => e.key === 'variance').reason).toBe('Change given wrongly, client called');
    expect((await sign(boss, 'opening', today)).body.details.checks).toContain('handover');
    expect((await boss.post(b(`handovers/${morning.previous.id}/read`))).status).toBe(200);
    const left = (await boss.get(b(`day/${today}`))).body;
    expect(left.previous.acknowledgedBy).toBe('boss');
    const rest = left.opening.checks.filter((x: any) => x.count).map((x: any) => ({ key: x.key, reason: 'Known' }));
    expect(rest.map((x: any) => x.key)).not.toContain('handover');
    expect((await sign(w.desk, 'opening', today, rest)).status).toBe(201);
  });
  it('lists open drawers, unfinished visits, unreset stations, invoices and people still clocked in', async () => {
    const v = await bookDesk(w, at(1, '09:00'), [pick(w.service.cut, w.staff.mira)]);
    const id = v.body.visitId ?? v.body.id;
    await sql("UPDATE visits SET state = 'arrived', starts = ?, ends = ? WHERE id = ?", now() - 60, now() + 600, id);
    await sql("INSERT INTO drawers (id, branch_id, business_date, opening, opened_by) VALUES ('d2', ?, ?, 0, 'x')", w.branch, day(0));
    await sql("INSERT INTO resets (id, branch_id, resource_id, tasks) VALUES ('rs1', ?, ?, '[]')", w.branch, w.unit.chair1);
    await sql("INSERT INTO invoices (id, branch_id, number, state, business_date, total, created_by) VALUES ('i1', ?, 'KMG-1', 'issued', ?, 5, 'x')", w.branch, day(0));
    const checks = Object.fromEntries((await w.manager.get(b(`day/${day(0)}`))).body.closing.checks.map((x: any) => [x.key, x.count]));
    expect(checks).toMatchObject({ drawer: 1, in_service: 1, resets: 1, invoices: 1, clocked_in: 2 });
    expect((await w.rani.get(b(`day/${day(0)}`))).status).toBe(403);
    expect((await w.manager.get(`/v1/branches/${w.other}/day/${day(0)}`)).status).toBe(403);
    expect((await sign(w.manager, 'closing', day(1))).status).toBe(422);
  });
});
