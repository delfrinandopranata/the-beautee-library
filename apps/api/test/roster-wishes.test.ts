import { beforeAll, describe, expect, it } from 'vitest';
import { ok } from './care-helpers.ts';
import { day, sql, type World, world } from './helpers.ts';

let w: World;
type Who = { get: (path: string) => Promise<any>; post: (path: string, body?: unknown) => Promise<any> };
const wish = (who: Who, from: number, days: number[]) => who.post(`/v1/branches/${w.branch}/my-roster/wishes`, { from: day(from), days: days.map(day) });
const mine = async (who: Who, from: number) =>
  ok(await who.get(`/v1/branches/${w.branch}/my-roster?from=${day(from)}`))
    .days.filter((d: any) => d.wish)
    .map((d: any) => d.date);
const roster = async (who: Who, from: number, staff: string) => ok(await who.get(`/v1/branches/${w.branch}/roster?from=${day(from)}`)).people.find((p: any) => p.id === staff).days;

beforeAll(async () => {
  w = await world();
});

describe('wishes for the roster (TBL-031)', () => {
  it('shows the days to the person and to whoever plans the roster, and changes no hours', async () => {
    const before = await roster(w.manager, 20, w.staff.rani);
    ok(await wish(w.rani, 20, [21, 23, 23]));
    expect(await mine(w.rani, 20)).toEqual([day(21), day(23)]);
    expect(await mine(w.mira, 20)).toEqual([]);
    const after = await roster(w.manager, 20, w.staff.rani);
    expect(after.filter((d: any) => d.wish).map((d: any) => d.date)).toEqual([day(21), day(23)]);
    expect(after.map((d: any) => d.entries)).toEqual(before.map((d: any) => d.entries));
    expect((await roster(w.manager, 20, w.staff.mira)).some((d: any) => d.wish)).toBe(false);
  });

  it('is not shown to someone who reads the roster without planning it', async () => {
    const seen = await w.desk.get(`/v1/branches/${w.branch}/roster?from=${day(20)}`);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toContain('"wish":true');
  });

  it('replaces the days of that week only, and forgets days that passed', async () => {
    ok(await wish(w.rani, 27, [28]));
    await sql("INSERT INTO roster_wishes (staff_id, date) VALUES (?, '2020-01-01')", w.staff.rani);
    ok(await wish(w.rani, 20, [22]));
    expect(await mine(w.rani, 20)).toEqual([day(22)]);
    expect(await mine(w.rani, 27)).toEqual([day(28)]);
    expect(await sql("SELECT 1 FROM roster_wishes WHERE date = '2020-01-01'")).toEqual([]);
    ok(await wish(w.rani, 20, []));
    expect(await mine(w.rani, 20)).toEqual([]);
  });

  it('refuses today, days outside the week, dates that do not exist and people without shifts of their own', async () => {
    expect((await wish(w.rani, 0, [0])).status).toBe(422);
    expect((await wish(w.rani, 20, [27])).status).toBe(422);
    expect((await wish(w.rani, 20, [19])).status).toBe(422);
    expect((await wish(w.rani, 91, [92])).status).toBe(422);
    expect((await wish(w.rani, -7, [])).status).toBe(422);
    expect((await w.rani.post(`/v1/branches/${w.branch}/my-roster/wishes`, { from: '2027-02-30', days: [] })).status).toBe(422);
    expect((await wish(w.owner, 20, [21])).status).toBe(403);
  });
});
