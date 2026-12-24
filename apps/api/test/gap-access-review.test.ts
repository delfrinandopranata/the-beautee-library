import { beforeAll, describe, expect, it } from 'vitest';
import { ok } from './care-helpers.ts';
import { member, now, sql, type World, world } from './helpers.ts';

let w: World;
let temp: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  w = await world();
  temp = await member('temp', [{ role: 'reception', branchId: w.branch }]);
});
const review = async () => ok(await w.owner.get('/v1/access/review'));
const keepAll = async (other: Record<string, string> = {}) => {
  const r = await review();
  return { stamp: r.stamp as string, note: '', accounts: r.accounts.map((a: any) => ({ id: a.id, decision: other[a.id] ?? 'keep' })) as { id: string; decision: string }[] };
};
const send = (body: object, c = w.owner) => c.post('/v1/access/reviews', body);

describe('TBL-076 access review', () => {
  it('lists roles in an outlet for people who are not on its team list, and accounts nobody used', async () => {
    await sql("UPDATE users SET created_at = ? WHERE id = 'usr_temp'", now() - 40 * 86_400);
    await sql("UPDATE sessions SET seen_at = ? WHERE user_id = 'usr_temp'", now() - 31 * 86_400);
    const r = await review();
    expect(r.unused.map((u: any) => u.id)).toEqual(['usr_temp']);
    expect(r.unplaced.map((u: any) => u.id).sort()).toEqual(['usr_desk', 'usr_finance', 'usr_manager', 'usr_stock', 'usr_temp']);
    expect(r.unplaced.find((u: any) => u.id === 'usr_temp').branchIds).toEqual([w.branch]);
    ok(await w.manager.post(`/v1/branches/${w.branch}/team-accounts/usr_desk`));
    expect((await review()).unplaced.map((u: any) => u.id)).not.toContain('usr_desk');
    // On the list of one outlet, with a role in another.
    await sql("INSERT INTO grants (id, user_id, role, branch_id) VALUES ('grt_far', 'usr_rani', 'reception', ?)", w.other);
    expect((await review()).unplaced.find((u: any) => u.id === 'usr_rani').branchIds).toEqual([w.other]);
  });

  it('records who reviewed which accounts, when and what was decided, and closes an account at once', async () => {
    const body = { ...(await keepAll({ usr_temp: 'end', usr_stock: 'change' })), note: 'Triwulan 4' };
    const twice = await Promise.all([send(body), send(body)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await temp.get(`/v1/branches/${w.branch}/deposits`)).status).toBe(401);
    expect(await sql("SELECT status FROM users WHERE id = 'usr_temp'")).toEqual([{ status: 'ended' }]);
    const { reviews, accounts } = await review();
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ by: 'owner', note: 'Triwulan 4', at: expect.any(Number) });
    expect(reviews[0].accounts).toHaveLength(body.accounts.length);
    expect(reviews[0].accounts.find((a: any) => a.id === 'usr_temp')).toEqual({
      id: 'usr_temp',
      name: 'temp',
      decision: 'end',
      grants: [{ role: 'reception', branchId: w.branch }],
    });
    expect(reviews[0].accounts.filter((a: any) => a.decision === 'change').map((a: any) => a.name)).toEqual(['stock']);
    expect(accounts.map((a: any) => a.id)).not.toContain('usr_temp');
    const log = await sql("SELECT actor, target, detail FROM audit WHERE action = 'access.review'");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor: 'staff:usr_owner', target: reviews[0].id });
    expect(JSON.parse(log[0].detail)).toEqual({ accounts: body.accounts.length, change: ['usr_stock'], ended: ['usr_temp'] });
    for (const text of ["UPDATE access_reviews SET note = 'x'", 'DELETE FROM access_reviews']) await expect(sql(text)).rejects.toThrow('version_immutable');
  });

  it('must cover every account as it is now', async () => {
    const body = await keepAll();
    expect((await send({ ...body, accounts: body.accounts.slice(1) })).body.code).toBe('review_incomplete');
    expect((await send({ ...body, accounts: [...body.accounts, body.accounts[0]] })).body.code).toBe('review_incomplete');
    ok(await w.owner.put('/v1/access/users/usr_stock/grants', { grants: [{ role: 'finance', branchId: w.branch }] }));
    expect((await send(body)).body.code).toBe('review_changed');
    expect((await send(await keepAll())).status).toBe(201);
  });

  it('cannot close the reviewer or people on the team list, and is for the owner only', async () => {
    expect((await send(await keepAll({ usr_owner: 'end' }))).body.code).toBe('needs_other_person');
    expect((await send(await keepAll({ usr_rani: 'end' }))).body.code).toBe('on_team_list');
    expect(await sql("SELECT status FROM users WHERE id IN ('usr_owner','usr_rani')")).toEqual([{ status: 'active' }, { status: 'active' }]);
    const body = await keepAll();
    for (const c of [w.manager, w.desk, w.finance]) {
      expect((await c.get('/v1/access/review')).status).toBe(403);
      expect((await send(body, c)).status).toBe(403);
    }
  });
});
