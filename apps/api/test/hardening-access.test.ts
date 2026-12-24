import { beforeAll, describe, expect, it } from 'vitest';
import { day, member, sql, type World, world } from './helpers.ts';

let w: World;
let away: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  w = await world();
  away = await member('away', [{ role: 'manager', branchId: w.other }]);
});
const here = (path: string) => `/v1/branches/${w.branch}/${path}`;
const there = (path: string) => `/v1/branches/${w.other}/${path}`;
const hire = async (slug: string) => {
  const r = await w.owner.post(here('team'), { name: slug, slug });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};

describe('people of another outlet', () => {
  it('a manager cannot add someone from an outlet they do not run', async () => {
    const id = await hire('dewi');
    const r = await away.post(there(`team/${id}/assign`), { active: true });
    expect([r.status, r.body.code]).toEqual([409, 'not_found']);
    expect(await sql('SELECT branch_id FROM assignments WHERE resource_id = ?', id)).toEqual([{ branch_id: w.branch }]);
    // Someone who runs both outlets can, and each manager can pause and bring back their own people.
    const both = await member('both', [
      { role: 'manager', branchId: w.branch },
      { role: 'manager', branchId: w.other },
    ]);
    expect((await both.post(there(`team/${id}/assign`), { active: true })).status).toBe(200);
    expect((await away.post(there(`team/${id}/assign`), { active: false })).status).toBe(200);
    expect((await away.post(there(`team/${id}/assign`), { active: true })).status).toBe(200);
  });

  it('a manager cannot end someone who also works in an outlet they do not run', async () => {
    const id = await hire('putu');
    expect((await w.owner.post(there(`team/${id}/assign`), { active: true })).status).toBe(200);
    const gone = { lastDay: day(0), now: true };
    expect((await away.post(there(`team/${id}/leaving`), gone)).status).toBe(403);
    expect(await sql('SELECT status, last_day FROM staff WHERE id = ?', id)).toEqual([{ status: 'active', last_day: null }]);
    // The owner sets a last day for every outlet, and one outlet cannot undo it.
    expect((await w.owner.post(here(`team/${id}/leaving`), { lastDay: day(5) })).status).toBe(200);
    expect((await away.post(there(`team/${id}/staying`), {})).status).toBe(403);
    // Once they only work here, the manager here may end them.
    expect((await w.owner.post(there(`team/${id}/assign`), { active: false })).status).toBe(200);
    expect((await w.manager.post(here(`team/${id}/leaving`), gone)).status).toBe(200);
  });
});

it('a manager cannot take back their own leave once it has begun', async () => {
  const id = await hire('sekar');
  const lead = await member('lead', [{ role: 'manager', branchId: w.branch }], id);
  const ask = async (from: number, to: number) => {
    const r = await lead.post(here('leave'), { kind: 'annual', from: day(from), to: day(to) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await w.manager.post(here(`leave/${r.body.id}/decide`), { approve: true })).status).toBe(200);
    return r.body.id as string;
  };
  const begun = await ask(0, 1);
  const later = await ask(5, 6);
  expect((await lead.post(here(`leave/${begun}/cancel`))).status).toBe(403);
  expect((await lead.post(here(`leave/${later}/cancel`))).status).toBe(200);
  expect((await w.manager.post(here(`leave/${begun}/cancel`))).status).toBe(200);
});

it('the list of places does not carry the time off or last day of people', async () => {
  const id = await hire('wayan');
  expect((await w.owner.post(here(`team/${id}/leaving`), { lastDay: day(9) })).status).toBe(200);
  const starts = Math.floor(Date.now() / 1000) + 3600;
  const down = await w.manager.post(here('blocks'), { resourceId: w.unit.chair1, starts, ends: starts + 3600, reason: 'Repair', kind: 'maintenance' });
  expect(down.status, JSON.stringify(down.body)).toBe(201);
  const r = await w.stock.get(here('units'));
  expect(r.body.blocks.map((x: any) => x.resourceId)).toEqual([w.unit.chair1]);
});

it('a report opens the list of cases or flagged visits only to those who may read them', async () => {
  for (const kind of ['cases', 'visits_decide']) {
    const path = here(`reports/records?from=${day(0)}&to=${day(0)}&kind=${kind}`);
    expect((await w.manager.get(path)).status, kind).toBe(200);
    expect((await w.finance.get(path)).status, kind).toBe(403);
  }
  expect((await w.finance.get(here(`reports/records?from=${day(0)}&to=${day(0)}&kind=unpaid`))).status).toBe(200);
});
