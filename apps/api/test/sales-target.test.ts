import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { configure, openDrawer } from './finance-helpers.ts';
import { at, day, sql, type World, world } from './helpers.ts';
import { drain, ok, paidVisit, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  await configure(w, { taxBps: 1100, taxInclusive: true });
});
const goal = async (c = w.owner) => ok(await c.get(url(w, 'sales-target')));
const set = (amount: unknown, c = w.manager) => c.put(url(w, 'sales-target'), { amount });

describe('TBL-086 sales target of the month', () => {
  it('is compared with the same net sales as the overview', async () => {
    expect(await goal()).toMatchObject({ target: null, sold: 0, mayChange: true });
    ok(await set(50_000_000));
    await paidVisit(w, at(2, '10:00'));
    await drain();
    const month = day(0).slice(0, 7);
    const g = await goal();
    expect(g).toMatchObject({ month, target: 50_000_000 });
    expect(g.sold).toBeGreaterThan(0);
    expect(g.sold).toBe(ok(await w.owner.get(url(w, `reports/overview?from=${month}-01&to=${day(0)}`))).current.net);
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
    expect(g.daysLeft).toBe(last - Number(day(0).slice(8)) + 1);
  });

  it('carries over from an earlier month, which keeps its own when this month changes', async () => {
    await sql("UPDATE sales_targets SET month = '2025-01'");
    expect((await goal()).target).toBe(50_000_000);
    ok(await set(60_000_000));
    ok(await set(70_000_000));
    expect((await sql('SELECT amount FROM sales_targets ORDER BY month')).map((r: any) => r.amount)).toEqual([50_000_000, 70_000_000]);
    ok(await set(null));
    expect((await goal()).target).toBeNull();
  });

  it('is set by whoever manages the outlet and seen by those who see sales', async () => {
    expect((await set(1_000_000, w.finance)).status).toBe(403);
    expect(await goal(w.finance)).toMatchObject({ mayChange: false });
    for (const c of [w.desk, w.mira]) expect((await c.get(url(w, 'sales-target'))).status).toBe(403);
    for (const bad of [0, -5, 1.5, '9']) expect((await set(bad)).status).toBe(422);
  });
});
