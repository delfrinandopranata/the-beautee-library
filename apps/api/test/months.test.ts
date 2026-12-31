import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { configure, openDrawer } from './finance-helpers.ts';
import { at, day, now, sql, type World, world } from './helpers.ts';
import { drain, ok, paidVisit, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  await configure(w, { taxBps: 1100, taxInclusive: true });
});
const report = async (c = w.owner) => ok(await c.get(url(w, 'reports/months')));
const yearAgo = (date: string) => `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
let n = 0;
const sold = async (date: string, amount: number) => {
  const j = `jrn-old-${++n}`;
  await sql("INSERT INTO journals (id, branch_id, date, source_type, source_id, posted, created_by) VALUES (?, ?, ?, 'manual', ?, 0, 'test')", j, w.branch, date, j);
  await sql("INSERT INTO entries (journal_id, seq, account, debit, credit) VALUES (?, 1, '1000', ?, 0), (?, 2, '4000', 0, ?)", j, amount, j, amount);
  await sql('UPDATE journals SET posted = 1 WHERE id = ?', j);
};

describe('month by month', () => {
  it('has no figures before the first month on record', async () => {
    const d = await report();
    expect(d.months).toHaveLength(12);
    expect(d.months.at(-1).month).toBe(day(0).slice(0, 7));
    expect(d.months.every((m: any) => m.now === null && m.before === null)).toBe(true);
  });

  it('agrees with the overview, and compares the running month with the same days a year earlier', async () => {
    await paidVisit(w, at(2, '10:00'));
    // Visits here are done two days ahead of the clock.
    // By the clock of this test, which can stand in another month than the clock of the database.
    await sql('UPDATE visits SET starts = starts - 2 * 86400, ends = ends - 2 * 86400, completed_at = ?', now());
    await drain();
    const today = day(0);
    const month = today.slice(0, 7);
    const last = yearAgo(month);
    await sold(`${last}-01`, 400_000);
    // The last day of that month, unless today is one itself.
    const end = `${last}-${new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5)), 0)).getUTCDate()}`;
    if (end > yearAgo(today)) await sold(end, 900_000);
    const d = await report();
    const running = d.months.at(-1);
    const seen = ok(await w.owner.get(url(w, `reports/overview?from=${month}-01&to=${today}`))).current;
    expect(running.now.net).toBeGreaterThan(0);
    expect(running.now).toEqual({ net: seen.net, visits: 1, result: seen.costs.result });
    expect(running.before).toEqual({ net: 400_000 });
    // Between the first month on record and now, a month without sales is zero and not unknown.
    expect(d.months[5].now).toMatchObject({ net: 0, visits: 0 });
    expect(d.months[5].before).toBeNull();
  });

  it('is for those who see sales, and names the result only to those who see margins', async () => {
    for (const c of [w.desk, w.mira]) expect((await c.get(url(w, 'reports/months'))).status).toBe(403);
    expect((await report(w.manager)).months.at(-1).now).toMatchObject({ result: null });
    expect((await w.owner.get(`/v1/branches/${w.other}/reports/months`)).status).toBe(200);
  });
});
