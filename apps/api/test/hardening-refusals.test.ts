import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { guest, key, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
afterEach(() => vi.restoreAllMocks());

/** What the log says about refused requests while something runs. */
async function refusals(run: () => Promise<unknown>) {
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await run();
  return spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('request_refused'));
}

describe('TBL-092 hostile requests', () => {
  it('a manager of one outlet cannot read or change another, and the attempt is logged without contents', async () => {
    const other = (await sql("INSERT INTO branches (id, slug, name, time_zone) VALUES ('br_other', 'other', 'Other', 'Asia/Jakarta') RETURNING id"))[0].id;
    const lines = await refusals(async () => {
      expect((await w.manager.get(`/v1/branches/${other}/team`)).status).toBe(403);
      expect((await w.manager.post(`/v1/branches/${other}/team`, { name: 'Rahasia Dewi', slug: 'dewi' })).status).toBe(403);
    });
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1] ?? '')).toMatchObject({ status: 403, method: 'post', route: '/v1/branches/:branchId/team', actor: 'staff', userId: w.manager.userId });
    expect(lines.join()).not.toMatch(/Rahasia|Dewi|br_other/);
    expect(await sql("SELECT 1 FROM staff WHERE name = 'Rahasia Dewi'")).toHaveLength(0);
  });

  it('a revoked session stops at once', async () => {
    const path = `/v1/branches/${w.branch}/team`;
    expect((await w.stock.get(path)).status).not.toBe(401);
    await sql('UPDATE sessions SET revoked_at = unixepoch() WHERE user_id = ?', w.stock.userId);
    const lines = await refusals(async () => expect((await w.stock.get(path)).status).toBe(401));
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ status: 401, code: 'sign_in_required' });
  });

  it('a repeated request changes nothing twice, and its key cannot carry another request', async () => {
    const path = `/v1/branches/${w.branch}/team`;
    const k = key();
    const first = await w.owner.post(path, { name: 'Ayu', slug: 'ayu' }, k);
    const again = await w.owner.post(path, { name: 'Ayu', slug: 'ayu' }, k);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body.id).toBe(first.body.id);
    expect(again.headers.get('Idempotent-Replay')).toBe('true');
    expect((await w.owner.post(path, { name: 'Lain', slug: 'lain' }, k)).status).toBe(409);
    expect(await sql("SELECT 1 FROM staff WHERE name IN ('Ayu','Lain')")).toHaveLength(1);
  });

  it('a request from another site or without the page token is refused', async () => {
    const path = `/v1/branches/${w.branch}/team`;
    const send = (headers: Record<string, string>) => w.owner.raw('POST', path, { name: 'Palsu', slug: 'palsu' }, { 'Idempotency-Key': key(), ...headers });
    const lines = await refusals(async () => {
      expect((await send({ Origin: 'https://evil.test' })).body.code).toBe('bad_origin');
      expect((await send({ 'X-CSRF-Token': 'guess' })).body.code).toBe('bad_csrf');
      const c = await guest();
      expect((await c.post(path, { name: 'Palsu', slug: 'palsu' })).status).toBe(401);
    });
    expect(lines.map((l) => JSON.parse(l).code)).toEqual(['bad_origin', 'bad_csrf', 'sign_in_required']);
    expect(await sql("SELECT 1 FROM staff WHERE name = 'Palsu'")).toHaveLength(0);
  });
});
