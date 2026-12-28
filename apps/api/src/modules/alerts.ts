import * as z from 'zod';
import type { Ctx } from '../core/context.ts';
import { b64url, decrypt, encrypt, fromB64url, newId } from '../core/crypto.ts';
import { json, type Statement, sql } from '../core/db.ts';
import { afterEvents } from '../core/jobs.ts';
import { log } from '../core/log.ts';
import { type App, obj, read, write } from '../core/router.ts';
import { afterQuiet } from './crm/outreach.ts';

/**
 * Alerts that reach a device while the app is closed, through the push service of its own browser. They carry no
 * content at all: the device shows a fixed sentence and the news is read in the app.
 */

const HOUR = 3600;
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const encoder = new TextEncoder();
const text = (value: object) => b64url(encoder.encode(JSON.stringify(value)));

/** The push services of the browsers. The address comes from the device, and the server calls no other. */
const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|([\w-]+\.)+push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com)$/;
export function pushAddress(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const u = new URL(value);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && SERVICES.test(u.hostname);
}

interface KeyRow {
  public_key: string;
  private_key: string;
  origin: string;
  passes: string;
}
const storedKey = (ctx: Ctx) => ctx.db.one<KeyRow>(sql`SELECT public_key, private_key, origin, passes FROM push_key WHERE id = 1`);
/** Null when the key was locked with another secret, as after a restore without the old one. */
const opened = (ctx: Ctx, value: string): Promise<string | null> => decrypt(ctx.env.SESSION_PEPPER, 'push', value).catch(() => null);

/** The public half, made on first use. A key that cannot be opened any more is replaced, and its devices register again. */
async function publicKey(ctx: Ctx): Promise<string> {
  const kept = await storedKey(ctx);
  if (kept && (await opened(ctx, kept.private_key))) return kept.public_key;
  const pair = (await crypto.subtle.generateKey(EC, true, ['sign', 'verify'])) as CryptoKeyPair;
  const [pub, priv] = (await Promise.all([crypto.subtle.exportKey('raw', pair.publicKey), crypto.subtle.exportKey('pkcs8', pair.privateKey)])) as [ArrayBuffer, ArrayBuffer];
  const locked = await encrypt(ctx.env.SESSION_PEPPER, 'push', b64url(new Uint8Array(priv)));
  await ctx.db.write([
    ...(kept ? [sql`DELETE FROM push_key WHERE private_key = ${kept.private_key}`, sql`DELETE FROM push_devices`] : []),
    // Two devices can ask at the same moment. The first key stays.
    sql`INSERT INTO push_key (id, public_key, private_key, origin) VALUES (1, ${b64url(new Uint8Array(pub))}, ${locked}, ${new URL(ctx.req.url).origin}) ON CONFLICT (id) DO NOTHING`,
  ]);
  return (await storedKey(ctx))?.public_key ?? '';
}

type Passes = Record<string, { token: string; until: number }>;
/** A signed pass for one push service. Apple asks for the same pass to be used for at least an hour, so it is kept. */
async function pass(key: CryptoKey, origin: string, service: string, until: number): Promise<string> {
  const body = `${text({ typ: 'JWT', alg: 'ES256' })}.${text({ aud: service, exp: until, sub: origin })}`;
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(body))))}`;
}

interface Device {
  id: string;
  endpoint: string;
  failures: number;
  newest: number;
  zone: string | null;
  quiet_from: number | null;
  quiet_to: number | null;
}
/** A run may call 50 addresses on the Free plan. */
const SENDS = 20;
/** After about four hours of failures the device is dropped. It registers again when the app is opened. */
const PATIENCE = 50;
const MAX_AGE = 24 * HOUR;

/** News that nobody has seen yet, by who it is for. Staff first: they are at work, while clients can be in their quiet hours. */
const DUE = `SELECT p.id, p.endpoint, p.failures, n.created_at AS newest, b.time_zone AS zone, o.quiet_from, o.quiet_to
  FROM push_devices p JOIN sessions s ON s.id = p.session_id AND s.revoked_at IS NULL AND s.expires_at > ?1
    JOIN users u ON u.id = s.user_id AND u.status = 'active' LEFT JOIN clients c ON u.kind = 'client' AND c.user_id = u.id
    JOIN notifications n ON n.id = CASE u.kind
      WHEN 'staff' THEN (SELECT x.id FROM notifications x WHERE x.user_id = u.id AND x.audience = 'staff' AND x.created_at > MAX(p.told_at, ?2) AND x.read_at IS NULL ORDER BY x.created_at DESC LIMIT 1)
      ELSE (SELECT x.id FROM notifications x WHERE x.client_id = c.id AND x.audience = 'client' AND x.created_at > MAX(p.told_at, ?2) AND x.read_at IS NULL ORDER BY x.created_at DESC LIMIT 1) END
    LEFT JOIN branches b ON b.id = n.branch_id AND u.kind = 'client' AND n.kind <> 'waitlist_offer' LEFT JOIN outreach_settings o ON o.branch_id = b.id
  ORDER BY u.kind = 'client', p.failures, n.created_at LIMIT 100`;

export async function sendAlerts(ctx: Ctx): Promise<void> {
  const found = await ctx.db.all<Device>({ sql: DUE, args: [ctx.now, ctx.now - MAX_AGE] });
  // An alert can wake someone, so clients get theirs after the quiet hours of the outlet. An open place does not wait that long.
  const due = found.filter((d) => !d.zone || afterQuiet(ctx.now, d.zone, d.quiet_from ?? 1200, d.quiet_to ?? 540) === ctx.now).slice(0, SENDS);
  if (!due.length) return;
  const stored = await storedKey(ctx);
  const secret = stored && (await opened(ctx, stored.private_key));
  if (!stored || !secret) return;
  const key = await crypto.subtle.importKey('pkcs8', fromB64url(secret), EC, false, ['sign']);
  const passes = json<Passes>((stored.passes && (await opened(ctx, stored.passes))) || '{}', {});
  let signed = false;
  for (const service of new Set(due.map((d) => new URL(d.endpoint).origin))) {
    if ((passes[service]?.until ?? 0) > ctx.now + 2 * HOUR) continue;
    const until = ctx.now + 20 * HOUR;
    passes[service] = { token: await pass(key, stored.origin, service, until), until };
    signed = true;
  }
  const results = await Promise.all(
    due.map(async (d): Promise<Statement> => {
      let status = 0;
      try {
        const res = await fetch(d.endpoint, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
          headers: { TTL: String(12 * HOUR), Urgency: 'high', Topic: 'notice', Authorization: `vapid t=${passes[new URL(d.endpoint).origin]?.token}, k=${stored.public_key}` },
        });
        status = res.status;
        await res.body?.cancel();
      } catch {
        // No answer counts as a failure.
      }
      if (status >= 200 && status < 300) return sql`UPDATE push_devices SET told_at = ${d.newest}, failures = 0 WHERE id = ${d.id}`;
      const gone = status === 404 || status === 410;
      if (!gone) log('warn', 'alert_failed', { requestId: ctx.requestId, service: new URL(d.endpoint).hostname, status });
      return gone || d.failures + 1 >= PATIENCE ? sql`DELETE FROM push_devices WHERE id = ${d.id}` : sql`UPDATE push_devices SET failures = failures + 1 WHERE id = ${d.id}`;
    }),
  );
  const kept = signed ? [sql`UPDATE push_key SET passes = ${await encrypt(ctx.env.SESSION_PEPPER, 'push', JSON.stringify(passes))} WHERE private_key = ${stored.private_key}`] : [];
  await ctx.db.write([...results, ...kept, sql`DELETE FROM push_devices WHERE session_id IN (SELECT id FROM sessions WHERE expires_at < ${ctx.now})`]);
}
afterEvents('alerts.send', sendAlerts);

const mine = (ctx: Ctx) => (ctx.actor as Extract<Ctx['actor'], { sessionId: string }>).sessionId;

export function alertRoutes(app: App): void {
  read(app, {
    path: '/v1/me/alerts',
    tag: 'notices',
    summary: 'What this device needs to get alerts while the app is closed. The key is null where nothing is sent',
    access: 'signed-in',
    handler: async (ctx) => {
      // The test site has no background jobs, so nothing would ever arrive.
      if (ctx.env.ENVIRONMENT === 'preview') return { key: null, endpoint: null };
      const key = await publicKey(ctx);
      const device = await ctx.db.one<{ endpoint: string }>(sql`SELECT endpoint FROM push_devices WHERE session_id = ${mine(ctx)}`);
      return { key, endpoint: device?.endpoint ?? null };
    },
  });

  write(app, {
    method: 'put',
    path: '/v1/me/alerts',
    tag: 'notices',
    summary: 'Send alerts to this device until it is signed out',
    access: 'signed-in',
    body: () => obj({ endpoint: z.string().max(1000).refine(pushAddress, 'unknown_service') }),
    handler: async (ctx, { body }) => ({
      body: { ok: true },
      write: [
        // The browser of a shared device keeps one address, whoever signs in.
        sql`DELETE FROM push_devices WHERE session_id = ${mine(ctx)} OR endpoint = ${body.endpoint}`,
        sql`INSERT INTO push_devices (id, session_id, endpoint, told_at) VALUES (${newId('psh')}, ${mine(ctx)}, ${body.endpoint}, ${ctx.now})`,
      ],
      audit: { action: 'notices.alerts_on', target: mine(ctx) },
    }),
  });

  write(app, {
    path: '/v1/me/alerts/off',
    tag: 'notices',
    summary: 'Stop alerts to this device',
    access: 'signed-in',
    handler: async (ctx) => ({
      body: { ok: true },
      write: [sql`DELETE FROM push_devices WHERE session_id = ${mine(ctx)}`],
      audit: { action: 'notices.alerts_off', target: mine(ctx) },
    }),
  });
}
