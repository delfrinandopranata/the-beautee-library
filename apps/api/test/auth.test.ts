import { Secret, TOTP } from 'otpauth';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Client, guest, sql } from './helpers.ts';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const proof = (c: string) => c.repeat(43);
const code = (offset = 0) => new TOTP({ secret: Secret.fromBase32(SECRET) }).generate({ timestamp: Date.now() + offset * 30_000 });
const setup = () => ({
  setupToken: 'test-setup-token-000000',
  salon: 'The Beautee Library',
  name: 'Owner',
  handle: 'owner@example.test',
  proof: proof('a'),
  totpSecret: SECRET,
  totpCode: code(-1),
  branch: { name: 'Kemang', slug: 'kemang', timeZone: 'Asia/Jakarta' },
});
let owner: Client;
let recovery: string[];

beforeAll(async () => {
  owner = await guest();
  const bad = await owner.post('/v1/setup', { ...setup(), setupToken: 'wrong-token-wrong-token' });
  expect(bad.status).toBe(403);
  const r = await owner.post('/v1/setup', setup());
  expect(r.status).toBe(201);
  recovery = r.body.recoveryCodes;
  await owner.open();
});

describe('first run', () => {
  it('creates an outlet with no invented clients, services or prices', async () => {
    for (const t of ['clients', 'services', 'visits', 'products', 'invoices', 'staff']) expect((await sql(`SELECT COUNT(*) AS n FROM ${t}`))[0].n).toBe(0);
    const s = await owner.get('/v1/session');
    expect(s.body.user.owner).toBe(true);
    expect(s.body.branches[0].status).toBe('draft');
    expect((await (await guest()).get('/v1/catalog')).body.branch).toBeNull();
  });
  it('lets a fresh owner set the outlet up without getting any client, service or price nobody entered (TBL-001)', async () => {
    const { id } = (await owner.get('/v1/session')).body.branches[0];
    const u = `/v1/branches/${id}`;
    const hours = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: 540, closes: 1080 }));
    const rules = { freeCancelMinutes: 1440, lateCancelFeeBps: 0, noShowFeeBps: 0, graceMinutes: 15, depositBps: 0, depositThreshold: 0 };
    expect((await owner.get(`${u}/launch`)).body.steps).toMatchObject({ hours: false, terms: false, services: false, people: false });
    expect((await owner.put(`${u}/hours`, { hours })).status).toBe(200);
    expect((await owner.post(`${u}/policies`, { rules, termsId: 'Ketentuan.', termsEn: 'Terms.' })).status).toBeLessThan(300);
    expect((await owner.post(`${u}/units`, { kind: 'chair', name: 'Kursi 1' })).status).toBeLessThan(300);
    expect((await owner.get(`${u}/launch`)).body.steps).toMatchObject({ hours: true, terms: true, services: false, people: false });
    for (const t of ['clients', 'services', 'service_versions', 'categories', 'visits', 'products', 'invoices', 'staff', 'promotions'])
      expect((await sql(`SELECT COUNT(*) AS n FROM ${t}`))[0].n, t).toBe(0);
  });
  it('names the owner, not a guest, as the one who set the salon up (TBL-007)', async () => {
    const branch = (await owner.get('/v1/session')).body.branches[0].id;
    const { entries } = (await owner.get(`/v1/audit?branchId=${branch}`)).body;
    expect(entries.find((e: { action: string }) => e.action === 'salon.setup')).toMatchObject({ kind: 'staff', who: 'Owner' });
  });
  it('works only once', async () => {
    expect((await (await guest()).post('/v1/setup', setup())).body.code).toBe('setup_done');
  });
});

describe('sessions', () => {
  it('needs both factors and never says which one was wrong', async () => {
    const c = await guest();
    const base = { kind: 'staff', handle: 'owner@example.test' };
    for (const attempt of [{ proof: proof('b'), second: code() }, { proof: proof('a'), second: '000000' }, { proof: proof('a') }]) {
      const r = await c.post('/v1/auth/login', { ...base, ...attempt });
      expect([r.status, r.body.code]).toEqual([401, 'bad_credentials']);
    }
    const good = code();
    expect((await c.post('/v1/auth/login', { ...base, proof: proof('a'), second: good })).status).toBe(200);
    // The same authenticator code cannot open a second session.
    expect((await (await guest()).post('/v1/auth/login', { ...base, proof: proof('a'), second: good })).status).toBe(401);
  });
  it('a revoked session fails on its next call', async () => {
    const c = await guest();
    expect((await c.post('/v1/auth/login', { kind: 'staff', handle: 'owner@example.test', proof: proof('a'), second: recovery[0] })).status).toBe(200);
    await c.open();
    expect((await c.get('/v1/access')).status).toBe(200);
    const list = (await owner.get('/v1/me/sessions')).body.sessions;
    const newest = list.find((s: any) => !s.current && s.startedAt === Math.max(...list.map((x: any) => x.startedAt))) ?? list.find((s: any) => !s.current);
    for (const s of list.filter((x: any) => !x.current)) await owner.post(`/v1/me/sessions/${s.id}/revoke`);
    expect(newest).toBeTruthy();
    expect((await c.get('/v1/access')).status).toBe(401);
    // A recovery code works once.
    expect((await (await guest()).post('/v1/auth/login', { kind: 'staff', handle: 'owner@example.test', proof: proof('a'), second: recovery[0] })).status).toBe(401);
  });
  it('rejects other origins and missing CSRF tokens', async () => {
    expect((await owner.raw('POST', '/v1/auth/logout', {}, { Origin: 'https://evil.test', 'Idempotency-Key': 'aaaaaaaaaa' })).body.code).toBe('bad_origin');
    expect((await owner.raw('POST', '/v1/auth/logout', {}, { 'X-CSRF-Token': 'nope', 'Idempotency-Key': 'aaaaaaaaaa' })).body.code).toBe('bad_csrf');
  });
  it('replaces the token of an ageing session', async () => {
    const before = owner.cookies.get('__Host-tbl');
    await sql('UPDATE sessions SET rotated_at = rotated_at - 7200 WHERE revoked_at IS NULL');
    expect((await owner.get('/v1/access')).status).toBe(200);
    expect(owner.cookies.get('__Host-tbl')).not.toBe(before);
    expect((await owner.get('/v1/access')).status).toBe(200);
  });
});

describe('invitations and recovery', () => {
  it('an invited person gets exactly the invited role, and an offered link works once', async () => {
    const branchId = (await owner.get('/v1/session')).body.branches[0].id;
    const invite = await owner.post('/v1/access/invites', { handle: 'desk@example.test', name: 'Desk', roles: [{ role: 'reception', branchId }] });
    const c = await guest();
    const accept = { token: invite.body.token, name: 'Desk', proof: proof('d'), totpSecret: SECRET, totpCode: code() };
    expect((await c.post('/v1/auth/invite/accept', accept)).status).toBe(201);
    await c.open();
    expect((await c.get('/v1/session')).body.branches[0].permissions).toContain('visits.write');
    expect((await c.get('/v1/access')).status).toBe(403);
    expect((await (await guest()).post('/v1/auth/invite/accept', accept)).body.code).toBe('invite_expired');
  });
  it('expired invitations are refused', async () => {
    const branchId = (await owner.get('/v1/session')).body.branches[0].id;
    const invite = await owner.post('/v1/access/invites', { handle: 'late@example.test', name: 'Late', roles: [{ role: 'reception', branchId }] });
    await sql("UPDATE invites SET expires_at = unixepoch() - 1 WHERE handle = 'late@example.test'");
    expect((await (await guest()).ask('/v1/auth/invite', { token: invite.body.token })).body.code).toBe('invite_expired');
  });
  it('owner recovery still demands the second factor', async () => {
    const c = await guest();
    const link = await c.post('/v1/setup/recover', { setupToken: 'test-setup-token-000000', handle: 'owner@example.test' });
    expect(link.status).toBe(201);
    expect((await c.post('/v1/auth/reset', { token: link.body.token, proof: proof('n') })).body.code).toBe('bad_second_factor');
    expect((await c.post('/v1/auth/reset', { token: link.body.token, proof: proof('n'), second: recovery[1] })).status).toBe(200);
    expect((await owner.get('/v1/access')).status).toBe(401);
    expect((await c.post('/v1/auth/login', { kind: 'staff', handle: 'owner@example.test', proof: proof('n'), second: recovery[2] })).status).toBe(200);
  });
  it('locks out repeated guesses for one account', async () => {
    const c = await guest();
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await c.post('/v1/auth/login', { kind: 'client', handle: 'victim@example.test', proof: proof('z') })).status);
    expect(codes.at(-1)).toBe(429);
  });
});
