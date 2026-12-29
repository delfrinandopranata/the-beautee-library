import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, openDay } from './care-helpers.ts';
import { openDrawer } from './finance-helpers.ts';
import { at, bookDesk, day, member, pick, sql, type World, world } from './helpers.ts';
import { ok, paidVisit, tick } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await member('awayboss', [{ role: 'manager', branchId: w.other }]);
});
const told = (date: string) => sql("SELECT user_id AS who, kind, params FROM notifications WHERE event_id LIKE 'day-end:%' AND event_id LIKE ? ORDER BY user_id", `%:${date}:%`);

describe('the day in one message (TBL-086)', () => {
  it('tells managers once, an hour after closing, with the figures of the overview', async () => {
    const [{ closes }] = await sql('SELECT MAX(closes) AS closes FROM branch_hours WHERE branch_id = ?', w.branch);
    const closing = at(0, '00:00') + closes * 60;
    await openDrawer(w);
    await paidVisit(w, at(0, '11:00'));
    const v = await booked(w, at(0, '15:00'), [pick(w.service.cut, w.staff.mira)]);
    await begin(w, w.mira, v);
    ok(await bookDesk(w, at(1, '10:00'), [pick(w.service.cut, w.staff.rani)]));
    await tick(closing + 3500);
    expect(await told(day(0))).toEqual([]);
    await tick(closing + 3700);
    const notes = await told(day(0));
    expect(notes.map((n) => n.who)).toEqual(['usr_manager', 'usr_owner']);
    const report = ok(await w.owner.get(`/v1/branches/${w.branch}/reports/overview?from=${day(0)}&to=${day(0)}`));
    expect(notes[0].kind).toBe('day_end_open');
    const params = JSON.parse(notes[0].params);
    expect(params).toMatchObject({ from: day(0), to: day(0), visits: 1, missed: 0, open: 1, next: 1 });
    expect(params.amount).toBeGreaterThan(0);
    expect(params.amount).toBe(report.current.net);
    // The job comes round again, and a visit closed late changes nothing about what was said.
    await finish(w.mira, v);
    await tick(closing + 7300);
    expect(await told(day(0))).toHaveLength(2);
  });

  it('says nothing about an empty day, nor long after the day is over', async () => {
    const closing = at(1, '00:00') + (await sql('SELECT MAX(closes) AS c FROM branch_hours WHERE branch_id = ?', w.branch))[0].c * 60;
    await tick(closing + 3600 + 8 * 3600 + 60);
    expect(await told(day(1))).toEqual([]);
    await tick(at(2, '00:00') + (closing - at(1, '00:00')) + 3700);
    expect(await told(day(2))).toEqual([]);
  });

  it('counts the evening of an outlet that closes at midnight as its own day', async () => {
    await sql(
      'UPDATE branch_hours SET closes = 1440 WHERE branch_id = ? AND opens = (SELECT MAX(opens) FROM branch_hours h WHERE h.branch_id = branch_hours.branch_id AND h.weekday = branch_hours.weekday)',
      w.branch,
    );
    ok(await bookDesk(w, at(3, '10:00'), [pick(w.service.cut, w.staff.rani)]));
    await tick(at(4, '01:05'));
    expect((await told(day(3))).map((n) => n.kind)).toEqual(['day_end_open', 'day_end_open']);
  });
});
