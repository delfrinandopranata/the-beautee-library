import { Secret, TOTP } from 'otpauth';
import { beforeAll, describe, expect, it } from 'vitest';
import { clientAddress } from '../src/core/auth.ts';
import { type Client, guest, sql } from './helpers.ts';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const NEXT = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU';
const THIRD = 'MFRGGZDFMZTWQ2LKMFRGGZDFMZTWQ2LK';
const proof = (c: string) => c.repeat(43);
const code = (secret: string, offset = 0) => new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + offset * 30_000 });
const COOKIE = '__Host-tbl';
const base = { kind: 'staff', handle: 'owner@example.test' };
const setupToken = 'test-setup-token-000000';
const age = (seconds: number) => sql('UPDATE sessions SET rotated_at = rotated_at - ?, prev_until = prev_until - ? WHERE revoked_at IS NULL', seconds, seconds);
let owner: Client;
let recovery: string[];
let branchId: string;

/** The same device sending a request with the cookie it had before. */
async function withCookie(token: string, path = '/v1/access') {
  const c = await guest();
  c.cookies.set(COOKIE, token);
  return c.get(path);
}

beforeAll(async () => {
  owner = await guest();
  const r = await owner.post('/v1/setup', {
    setupToken,
    salon: 'The Beautee Library',
    name: 'Owner',
    handle: base.handle,
    proof: proof('a'),
    totpSecret: SECRET,
    totpCode: code(SECRET, -1),
    branch: { name: 'Kemang', slug: 'kemang', timeZone: 'Asia/Jakarta' },
  });
  expect(r.status).toBe(201);
  recovery = r.body.recoveryCodes;
  branchId = r.body.branchId;
  await owner.open();
});

describe('TBL-006 the hourly change of the session token', () => {
  it('keeps parallel requests signed in, then ends the old token', async () => {
    const before = owner.cookies.get(COOKIE) ?? '';
    await age(7200);
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => withCookie(before)));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    // Only one of them carries the new token.
    const fresh = replies.flatMap((r) => r.headers.getSetCookie().filter((c) => c.startsWith(`${COOKIE}=`)));
    expect(fresh).toHaveLength(1);
    const token = fresh[0]?.split(';')[0]?.slice(COOKIE.length + 1) ?? '';
    expect(token).not.toBe(before);
    expect((await withCookie(token)).status).toBe(200);
    expect((await withCookie(before)).status).toBe(200);
    await age(61);
    expect((await withCookie(before)).status).toBe(401);
    expect((await withCookie(token)).status).toBe(200);
    owner.cookies.set(COOKIE, token);
  });

  it('does not sign a device out when the answer with the new token is lost', async () => {
    const before = owner.cookies.get(COOKIE) ?? '';
    await age(7200);
    expect((await withCookie(before)).headers.getSetCookie().join()).toContain(COOKIE);
    await age(120);
    const again = await owner.get('/v1/access');
    expect(again.status).toBe(200);
    expect(owner.cookies.get(COOKIE)).not.toBe(before);
    expect((await owner.get('/v1/access')).status).toBe(200);
  });

  it('ends the old token together with the session', async () => {
    const c = await guest();
    expect((await c.post('/v1/auth/login', { ...base, proof: proof('a'), second: recovery[0] })).status).toBe(200);
    await c.open();
    const before = c.cookies.get(COOKIE) ?? '';
    await age(7200);
    await c.get('/v1/access');
    const after = c.cookies.get(COOKIE) ?? '';
    expect(after).not.toBe(before);
    expect((await c.post('/v1/auth/logout')).status).toBe(200);
    for (const t of [before, after]) expect((await withCookie(t)).status).toBe(401);
  });

  it('delivers the new token with a file, and never with a page that may be cached', async () => {
    for (const [path, changes] of [
      [`/v1/branches/${branchId}/ledger.csv?from=2026-01-01&to=2026-01-31`, true],
      ['/v1/catalog', false],
      ['/robots.txt', false],
    ] as const) {
      await owner.get('/v1/access');
      await age(7200);
      const before = owner.cookies.get(COOKIE);
      const r = await owner.get(path);
      expect(r.status).toBe(200);
      expect(owner.cookies.get(COOKIE) !== before).toBe(changes);
      expect((await owner.get('/v1/access')).status).toBe(200);
    }
  });
});

describe('TBL-006 a lost authenticator', () => {
  it('a recovery link needs the password, never opens a session, and works once', async () => {
    const c = await guest();
    const link = (await c.post('/v1/setup/recover', { setupToken, handle: base.handle, lost: 'authenticator' })).body.token;
    expect((await c.ask('/v1/auth/invite', { token: link })).body.replaces).toBe('authenticator');
    // It is no way to set a password.
    expect((await c.post('/v1/auth/reset', { token: link, proof: proof('x'), second: recovery[1] })).status).toBe(404);
    const next = { token: link, totpSecret: NEXT, totpCode: code(NEXT) };
    const refused = await c.post('/v1/auth/authenticator', { ...next, proof: proof('b') });
    expect([refused.status, refused.body.code]).toEqual([401, 'bad_password']);
    expect((await owner.get('/v1/access')).status).toBe(200);
    const done = await c.post('/v1/auth/authenticator', { ...next, proof: proof('a') });
    expect(done.status).toBe(200);
    expect(done.body.recoveryCodes).toHaveLength(8);
    expect(c.cookies.has(COOKIE)).toBe(false);
    expect((await owner.get('/v1/access')).status).toBe(401);
    expect((await c.post('/v1/auth/authenticator', { ...next, proof: proof('a') })).body.code).toBe('invite_expired');
    // The old authenticator and the old codes are worthless now.
    for (const second of [code(SECRET, 1), recovery[2]]) expect((await c.post('/v1/auth/login', { ...base, proof: proof('a'), second })).status).toBe(401);
    recovery = done.body.recoveryCodes;
    expect((await owner.open()) && (await owner.post('/v1/auth/login', { ...base, proof: proof('a'), second: recovery[0] })).status).toBe(200);
    await owner.open();
    expect(JSON.stringify(await sql('SELECT * FROM audit'))).not.toContain(NEXT);
  });

  it('a password link cannot replace the authenticator', async () => {
    const c = await guest();
    const link = (await c.post('/v1/setup/recover', { setupToken, handle: base.handle })).body.token;
    expect((await c.post('/v1/auth/authenticator', { token: link, proof: proof('a'), totpSecret: THIRD, totpCode: code(THIRD) })).status).toBe(404);
  });

  it('an open session alone cannot replace it, a recovery code can, and other devices are signed out', async () => {
    const other = await guest();
    expect((await other.post('/v1/auth/login', { ...base, proof: proof('a'), second: recovery[1] })).status).toBe(200);
    const move = { totpSecret: THIRD, totpCode: code(THIRD) };
    expect((await owner.post('/v1/me/authenticator', { ...move, second: '000000' })).body.code).toBe('bad_second_factor');
    const me = (await sql("SELECT id FROM users WHERE kind = 'staff'"))[0].id;
    expect((await owner.post(`/v1/access/users/${me}/reset`, { lost: 'authenticator' })).body.code).toBe('needs_other_person');
    expect((await owner.post('/v1/me/authenticator', { ...move, second: recovery[2] })).status).toBe(200);
    expect((await owner.get('/v1/access')).status).toBe(200);
    expect((await other.get('/v1/access')).status).toBe(401);
  });
});

describe('TBL-092 limits per address', () => {
  const at = (ip: string) => clientAddress(new Request('https://salon.test', { headers: { 'CF-Connecting-IP': ip } }));
  it('counts one IPv6 subscriber as one address', () => {
    expect(at('203.0.113.7')).toBe('203.0.113.7');
    expect(at('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2');
    expect(at('2001:0DB8:1:2::9')).toBe('2001:db8:1:2');
    expect(at('2001:db8::9')).toBe('2001:db8:0:0');
    expect(at('::1')).toBe('0:0:0:0');
  });
});

describe('refused calls', () => {
  it('impossible dates are refused as input', async () => {
    expect((await owner.get(`/v1/branches/${branchId}/ledger?from=2026-02-31&to=2026-03-01`)).status).toBe(422);
  });
});
