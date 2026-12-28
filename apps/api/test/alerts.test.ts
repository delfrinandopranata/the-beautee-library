import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runScheduled } from '../src/core/jobs.ts';
import { account } from './desk-helpers.ts';
import { at, guest, member, sql, type World, world } from './helpers.ts';
import { ok } from './insight-helpers.ts';

const MOZILLA = 'https://updates.push.services.mozilla.com/wpush/v2/';
let w: World;
beforeAll(async () => {
  w = await world();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Stands in for the push services. Everything the server sends is kept. */
function services(status = 201) {
  const calls: { url: string; headers: Headers; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers), body: init.body });
    return new Response(null, { status });
  });
  return calls;
}
const tick = (when: number) => runScheduled(env, { waitUntil: () => {} }, when);
const news = (id: string, to: { user?: string; client?: string }, created: number, kind = 'stock_low') =>
  sql(
    'INSERT INTO notifications (id, event_id, audience, user_id, client_id, branch_id, kind, params, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    `ntc_${id}`,
    id,
    to.user ? 'staff' : 'client',
    to.user ?? null,
    to.client ?? null,
    w.branch,
    kind,
    '{}',
    created,
  );
const devices = (part: string) => sql('SELECT told_at, failures FROM push_devices WHERE endpoint LIKE ?', `%${part}%`);
const fromB64 = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
/** Eleven in the morning, so that no quiet hours are in the way. */
const noon = at(0, '11:00');

describe('alerts while the app is closed (TBL-019)', () => {
  it('reach a device once for each piece of news, without content and signed for its push service', async () => {
    const desk = await member('kabar', [{ role: 'reception', branchId: w.branch }]);
    const { key, endpoint } = ok(await desk.get('/v1/me/alerts'));
    expect(endpoint).toBeNull();
    expect(fromB64(key)).toHaveLength(65);
    ok(await desk.put('/v1/me/alerts', { endpoint: `${MOZILLA}once` }));
    expect(ok(await desk.get('/v1/me/alerts'))).toEqual({ key, endpoint: `${MOZILLA}once` });
    await sql('UPDATE push_devices SET told_at = 0');
    const calls = services();
    await tick(noon);
    expect(calls).toHaveLength(0);
    await news('once', { user: desk.userId }, noon - 60);
    await tick(noon);
    await tick(noon + 300);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`${MOZILLA}once`);
    expect(call?.body).toBeUndefined();
    expect(Number(call?.headers.get('TTL'))).toBeGreaterThan(0);
    const [, token = '', k] = /^vapid t=([^,]+), k=(.+)$/.exec(call?.headers.get('Authorization') ?? '') ?? [];
    expect(k).toBe(key);
    const [head = '', claims = '', signature = ''] = token.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64(claims)))).toEqual({ aud: 'https://updates.push.services.mozilla.com', exp: noon + 20 * 3600, sub: 'https://salon.test' });
    const pub = await crypto.subtle.importKey('raw', fromB64(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64(signature), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
    // The next news goes out with the same pass, and news that was read in the app does not go out.
    await news('again', { user: desk.userId }, noon + 400);
    await tick(noon + 600);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers.get('Authorization')).toBe(call?.headers.get('Authorization'));
    await news('seen', { user: desk.userId }, noon + 700);
    await sql("UPDATE notifications SET read_at = 1 WHERE id = 'ntc_seen'");
    await tick(noon + 900);
    expect(calls).toHaveLength(2);
    const stored = JSON.stringify(await sql('SELECT * FROM push_key'));
    expect(stored).not.toContain(token);
  });

  it('go only to push services of browsers', async () => {
    const desk = await member('alamat', [{ role: 'reception', branchId: w.branch }]);
    for (const bad of [
      'http://updates.push.services.mozilla.com/a',
      'https://example.com/a',
      'https://updates.push.services.mozilla.com.example.com/a',
      'https://fcm.googleapis.com:8443/a',
      'https://user@fcm.googleapis.com/a',
      'https://evilpush.apple.com/a',
      'https://127.0.0.1/a',
      'no address',
    ])
      expect((await desk.put('/v1/me/alerts', { endpoint: bad })).status, bad).toBe(422);
    for (const good of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://wns2-sg2p.notify.windows.com/w/?token=a'])
      ok(await desk.put('/v1/me/alerts', { endpoint: good }));
    expect(await sql("SELECT endpoint FROM push_devices WHERE session_id = 'ses_alamat'")).toEqual([{ endpoint: 'https://wns2-sg2p.notify.windows.com/w/?token=a' }]);
    expect((await (await guest()).put('/v1/me/alerts', { endpoint: `${MOZILLA}x` })).status).toBe(401);
  });

  it('stop when they are turned off, on signing out, and when the browser gave the address up', async () => {
    const off = await member('mati', [{ role: 'reception', branchId: w.branch }]);
    ok(await off.put('/v1/me/alerts', { endpoint: `${MOZILLA}off` }));
    ok(await off.post('/v1/me/alerts/off'));
    expect(await devices('off')).toHaveLength(0);
    ok(await off.put('/v1/me/alerts', { endpoint: `${MOZILLA}off` }));
    ok(await off.post('/v1/auth/logout'));
    expect(await devices('off')).toHaveLength(0);

    const gone = await member('hilang', [{ role: 'reception', branchId: w.branch }]);
    ok(await gone.put('/v1/me/alerts', { endpoint: `${MOZILLA}gone` }));
    await sql('UPDATE push_devices SET told_at = 0');
    await news('gone', { user: gone.userId }, noon - 60);
    services(500);
    await tick(noon);
    expect(await devices('gone')).toEqual([{ told_at: 0, failures: 1 }]);
    services(410);
    await tick(noon + 300);
    expect(await devices('gone')).toHaveLength(0);
  });

  it('follow whoever is signed in on a shared device', async () => {
    const [first, second] = [await member('satu', [{ role: 'reception', branchId: w.branch }]), await member('dua', [{ role: 'reception', branchId: w.branch }])];
    ok(await first.put('/v1/me/alerts', { endpoint: `${MOZILLA}shared` }));
    ok(await second.put('/v1/me/alerts', { endpoint: `${MOZILLA}shared` }));
    expect(await sql('SELECT session_id FROM push_devices WHERE endpoint LIKE ?', '%shared')).toEqual([{ session_id: 'ses_dua' }]);
  });

  it('wait for a client until the quiet hours are over, except an open place', async () => {
    const c = await account('Malam');
    ok(await c.put('/v1/me/alerts', { endpoint: `${MOZILLA}night` }));
    await sql("UPDATE push_devices SET told_at = 0 WHERE endpoint LIKE '%night'");
    const night = at(0, '22:30');
    const calls = services();
    await news('night', { client: c.clientId }, night - 60, 'package_ending');
    await tick(night);
    expect(calls).toHaveLength(0);
    await tick(at(1, '09:05'));
    expect(calls).toHaveLength(1);
    await news('place', { client: c.clientId }, at(1, '22:00'), 'waitlist_offer');
    await tick(at(1, '22:05'));
    expect(calls).toHaveLength(2);
  });

  it('get a new key when the old one can no longer be opened', async () => {
    const desk = await member('kunci', [{ role: 'reception', branchId: w.branch }]);
    const before = ok(await desk.get('/v1/me/alerts')).key;
    ok(await desk.put('/v1/me/alerts', { endpoint: `${MOZILLA}key` }));
    await sql("UPDATE push_key SET private_key = 'AAAA.AAAA'");
    const after = ok(await desk.get('/v1/me/alerts'));
    expect(after.key).not.toBe(before);
    expect(after.endpoint).toBeNull();
  });
});
