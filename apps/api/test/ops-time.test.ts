import { beforeAll, describe, expect, it } from 'vitest';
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
