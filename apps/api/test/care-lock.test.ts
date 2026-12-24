import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import type { Ctx } from '../src/core/context.ts';
import { passwordHash } from '../src/modules/auth.ts';
import { ok } from './care-helpers.ts';
import { guest, sql, type World, world } from './helpers.ts';

let w: World;
const PROOF = 'q'.repeat(43);
beforeAll(async () => {
  w = await world();
  await sql('UPDATE users SET password_hash = ? WHERE id = ?', await passwordHash({ env } as Ctx, w.desk.userId, PROOF), w.desk.userId);
});

it('a locked session answers nothing but the lock itself, also for changes and after a reload', async () => {
  const calendar = `/v1/branches/${w.branch}/resets`;
  expect((await w.desk.get(calendar)).status).toBe(200);
  ok(await w.desk.post('/v1/me/lock'));
  ok(await w.desk.post('/v1/me/lock'));
  expect((await w.desk.get(calendar)).status).toBe(423);
  expect((await w.desk.get(calendar)).body.code).toBe('locked');
  expect((await w.desk.post(calendar, { resourceId: w.unit.chair1 })).status).toBe(423);
  expect((await w.desk.get('/v1/session')).body.user.locked).toBe(true);
  // Other people, and the same person on another device, keep working.
  expect((await w.manager.get(calendar)).status).toBe(200);
  expect((await w.manager.get('/v1/session')).body.user.locked).toBe(false);

  expect(ok(await w.desk.get('/v1/me/unlock'))).toMatchObject({ iterations: expect.any(Number), salt: expect.any(String) });
  expect((await w.desk.post('/v1/me/unlock', { proof: 'z'.repeat(43) })).body.code).toBe('wrong_password');
  expect((await w.desk.get(calendar)).status).toBe(423);
  ok(await w.desk.post('/v1/me/unlock', { proof: PROOF }));
  expect((await w.desk.get(calendar)).status).toBe(200);
});

it('guessing is limited, and a visitor has nothing to unlock', async () => {
  ok(await w.desk.post('/v1/me/lock'));
  const tries = [];
  for (let i = 0; i < 9; i++) tries.push((await w.desk.post('/v1/me/unlock', { proof: 'z'.repeat(43) })).status);
  expect(tries.at(-1)).toBe(429);
  expect((await w.desk.post('/v1/me/unlock', { proof: PROOF })).status).toBe(429);
  expect((await (await guest()).get('/v1/me/unlock')).status).toBe(401);
  expect((await (await guest()).post('/v1/me/lock')).status).toBe(401);
  // Signing out always works, so nobody is stuck.
  expect((await w.desk.post('/v1/auth/logout')).status).toBe(200);
  expect(JSON.stringify(await sql("SELECT detail FROM audit WHERE action LIKE 'session.%'"))).not.toContain(PROOF);
});
