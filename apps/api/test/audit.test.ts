import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, type Client, guest, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
let visit: { visitId: string; code: string };
let clientId: string;
const list = async (c: Client, query = '') => c.get(`/v1/audit?branchId=${w.branch}${query}`);
beforeAll(async () => {
  w = await world();
  visit = (await bookDesk(w, at(3, '10:00'), [pick(w.service.cut, w.staff.rani)])).body;
  clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', visit.visitId))[0].client_id;
  await w.manager.get(`/v1/branches/${w.branch}/clients/${clientId}`);
});

describe('TBL-009 the change history', () => {
  it('shows who changed what, links to the visit and the client, and never the stored details', async () => {
    const r = await list(w.manager);
    expect(r.status).toBe(200);
    const booked = r.body.entries.find((e: any) => e.action === 'visit.create');
    expect(booked).toMatchObject({ who: 'desk', kind: 'staff', visit: { id: visit.visitId, code: visit.code }, clientId: null });
    expect(booked.requestId).toMatch(/^req_/);
    expect(r.body.entries.find((e: any) => e.action === 'client.view')).toMatchObject({ who: 'manager', clientId });
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/Dewi|812 0000|"detail"/);
  });

  it('filters by subject, by person and by one thing', async () => {
    const actions = async (q: string) => (await list(w.manager, q)).body.entries.map((e: any) => e.action);
    expect(await actions('&subject=visits')).toEqual(['visit.create']);
    expect(await actions(`&person=${w.manager.userId}`)).toEqual(['client.view']);
    expect(await actions(`&target=${visit.visitId}`)).toEqual(['visit.create']);
    expect(await actions('&person=client')).toEqual([]);
    expect((await list(w.manager, '&subject=nonsense')).status).toBe(422);
    const { people } = (await list(w.manager)).body;
    expect(people.map((p: any) => p.name)).toEqual(expect.arrayContaining(['desk', 'manager', 'owner']));
  });

  it('is for managers of that outlet and for owners, and only owners see salon-wide changes', async () => {
    for (const c of [w.desk, w.rani, w.finance, w.stock]) expect((await list(c)).status).toBe(403);
    expect((await list(await guest())).status).toBe(401);
    expect((await w.manager.get(`/v1/audit?branchId=${w.other}`)).status).toBe(403);
    expect((await list(w.manager, '&salonWide=true')).status).toBe(403);
    const wide = (await list(w.owner, '&salonWide=true')).body.entries;
    expect(wide.map((e: any) => e.action)).toContain('service.create');
    expect(wide.map((e: any) => e.action)).not.toContain('visit.create');
  });

  it('leaves the amount of earnings and manual entries to those who keep the books', async () => {
    const add = await w.owner.post(`/v1/branches/${w.branch}/earnings/adjust`, { staffId: w.staff.rani, amount: 75_000, note: 'Training day' });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    // Rani hears of it, and the notice itself keeps the amount out.
    expect(await sql("SELECT user_id AS userId, params FROM notifications WHERE kind = 'earning_adjusted'")).toEqual([{ userId: w.rani.userId, params: '{}' }]);
    const seen = async (c: Client) => (await list(c, '&subject=money')).body.entries.find((e: any) => e.action === 'payout.adjust');
    expect(await seen(w.manager)).toMatchObject({ who: 'owner', amount: null });
    expect(await seen(w.owner)).toMatchObject({ amount: 75_000 });
  });

  it('does not link to a visit or client of another outlet', async () => {
    const far = await member('far', [{ role: 'manager', branchId: w.other }]);
    await sql(
      "INSERT INTO audit (request_id, actor, branch_id, action, target) VALUES ('req_x', 'system', ?, 'client.view', ?), ('req_x', 'system', ?, 'visit.move', ?)",
      w.other,
      clientId,
      w.other,
      visit.visitId,
    );
    const entries = (await far.get(`/v1/audit?branchId=${w.other}`)).body.entries.filter((e: any) => e.requestId === 'req_x');
    expect(entries).toHaveLength(2);
    for (const e of entries) expect(e).toMatchObject({ visit: null, clientId: null, who: null, kind: 'system' });
  });

  it('loads older changes without gaps, also when a filter matches few of them', async () => {
    await sql(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2300) INSERT INTO audit (request_id, actor, branch_id, action, target) SELECT 'req_' || i, 'system', ?, CASE i WHEN 5 THEN 'stock.waste' ELSE 'visit.move' END, 'vis_none' FROM n",
      w.branch,
    );
    const first = (await list(w.manager)).body;
    const second = (await list(w.manager, `&before=${first.next}`)).body;
    expect(first.entries).toHaveLength(50);
    expect(second.entries[0].id).toBe(first.entries.at(-1).id - 1);
    const rare = (await list(w.manager, '&subject=stock')).body;
    expect(rare.entries).toEqual([]);
    expect(rare.next).toBeGreaterThan(0);
    expect((await list(w.manager, `&subject=stock&before=${rare.next}`)).body.entries.map((e: any) => e.action)[0]).toBe('stock.waste');
  });
});
