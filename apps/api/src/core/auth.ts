import type { Actor, Ctx } from './context.ts';
import { hmac, newId, randomToken, seal, sha256, unseal } from './crypto.ts';
import { type Db, insert, json, type Statement, sql } from './db.ts';
import { ApiError } from './errors.ts';
import type { Grant } from './permissions.ts';

export const STAFF_SESSION = 12 * 3600;
export const CLIENT_SESSION = 30 * 86_400;
/** Session tokens are replaced at this interval while in use. */
export const ROTATE_AFTER = 3600;
/** How long a replaced token still works once the browser has shown the new one. */
const OVERLAP = 60;
const GUEST_LIFETIME = 30 * 86_400;

export function cookieName(req: Request, name: 'tbl' | 'tblg'): string {
  // The __Host- prefix needs HTTPS. Local development over http falls back to a plain name.
  return new URL(req.url).protocol === 'https:' ? `__Host-${name}` : name;
}

export function cookie(req: Request, name: 'tbl' | 'tblg', value: string, maxAge: number): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(req, name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('Cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

interface SessionRow {
  id: string;
  user_id: string;
  csrf: string;
  kind: 'staff' | 'client';
  name: string;
  rotated_at: number;
  current: number;
  prev_hash: string | null;
  prev_until: number | null;
  locked_at: number | null;
  grants: string;
  client_id: string | null;
  staff_id: string | null;
}

export interface Resolved {
  actor: Actor;
  /** Token upkeep that is due: replace it, or retire the one before it. */
  renew: 'replace' | 'retire' | null;
}

export async function resolveActor(db: Db, env: Env, req: Request, now: number): Promise<Resolved> {
  const token = readCookie(req, cookieName(req, 'tbl'));
  if (token) {
    const hash = await sha256(token);
    const row = await db.one<SessionRow>(sql`
      SELECT s.id, s.user_id, s.csrf, s.rotated_at, s.token_hash = ${hash} AS current, s.prev_hash, s.prev_until, s.locked_at, u.kind, u.name,
        (SELECT json_group_array(json_object('role', role, 'branchId', branch_id)) FROM grants WHERE user_id = u.id) AS grants,
        (SELECT id FROM clients WHERE user_id = u.id) AS client_id,
        (SELECT id FROM staff WHERE user_id = u.id AND status = 'active') AS staff_id
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE (s.token_hash = ${hash} OR (s.prev_hash = ${hash} AND COALESCE(s.prev_until, ${now + 1}) > ${now})) AND s.revoked_at IS NULL AND s.expires_at > ${now} AND u.status = 'active'`);
    if (row) {
      const base = { userId: row.user_id, sessionId: row.id, name: row.name, csrf: row.csrf };
      const age = now - row.rotated_at;
      // The old token coming back alone after a while means the answer with the new one was lost.
      const renew = row.current
        ? age > ROTATE_AFTER
          ? 'replace'
          : row.prev_hash && row.prev_until === null
            ? 'retire'
            : null
        : row.prev_until === null && age > OVERLAP
          ? 'replace'
          : null;
      if (row.kind === 'staff') {
        return {
          actor: { kind: 'staff', id: `staff:${row.user_id}`, staffId: row.staff_id, grants: json<Grant[]>(row.grants, []), locked: row.locked_at !== null, ...base },
          renew,
        };
      }
      if (row.client_id) {
        return { actor: { kind: 'client', id: `client:${row.user_id}`, clientId: row.client_id, ...base }, renew };
      }
    }
  }
  const guest = await readGuest(env, req, now);
  return { actor: { kind: 'guest', id: guest?.id ?? '', csrf: guest?.csrf ?? '' }, renew: null };
}

async function readGuest(env: Env, req: Request, now: number): Promise<{ id: string; csrf: string } | null> {
  const raw = readCookie(req, cookieName(req, 'tblg'));
  if (!raw) return null;
  const v = await unseal<{ g: string; x: number }>(env.SESSION_PEPPER, 'guest', raw);
  if (!v || v.x < now) return null;
  return { id: `guest:${v.g}`, csrf: await hmac(env.SESSION_PEPPER, `csrf:${v.g}`) };
}

/** Browsing visitors get a signed cookie, so no database row is written before they book. */
export async function issueGuest(ctx: Ctx): Promise<Actor> {
  const g = randomToken(16);
  const value = await seal(ctx.env.SESSION_PEPPER, 'guest', { g, x: ctx.now + GUEST_LIFETIME });
  ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tblg', value, GUEST_LIFETIME));
  return { kind: 'guest', id: `guest:${g}`, csrf: await hmac(ctx.env.SESSION_PEPPER, `csrf:${g}`) };
}

export async function newSession(
  ctx: Ctx,
  userId: string,
  kind: 'staff' | 'client',
  device: string,
): Promise<{ token: string; csrf: string; id: string; maxAge: number; write: Statement }> {
  const token = randomToken();
  const csrf = randomToken(24);
  const id = newId('ses');
  const maxAge = kind === 'staff' ? STAFF_SESSION : CLIENT_SESSION;
  return {
    token,
    csrf,
    id,
    maxAge,
    write: insert('sessions', {
      id,
      token_hash: await sha256(token),
      user_id: userId,
      csrf,
      device: device.slice(0, 120),
      created_at: ctx.now,
      rotated_at: ctx.now,
      seen_at: ctx.now,
      expires_at: ctx.now + maxAge,
    }),
  };
}

/**
 * Swap the token of a live session. The compare-and-set keeps parallel requests from fighting over it, and the
 * replaced token stays valid until `retireToken` runs, so requests that already carry it still get through.
 */
export async function replaceToken(ctx: Ctx): Promise<void> {
  if (ctx.actor.kind !== 'staff' && ctx.actor.kind !== 'client') return;
  const token = randomToken();
  const old = await sha256(readCookie(ctx.req, cookieName(ctx.req, 'tbl')) ?? '');
  const row = await ctx.db.one<{ expires_at: number }>(sql`
    UPDATE sessions SET token_hash = ${await sha256(token)}, prev_hash = ${old}, prev_until = NULL, rotated_at = ${ctx.now}, seen_at = ${ctx.now}
    WHERE id = ${ctx.actor.sessionId} AND revoked_at IS NULL
      AND ((token_hash = ${old} AND rotated_at < ${ctx.now - ROTATE_AFTER}) OR (prev_hash = ${old} AND prev_until IS NULL AND rotated_at < ${ctx.now - OVERLAP}))
    RETURNING expires_at`);
  if (row) ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', token, row.expires_at - ctx.now));
}

/** The browser has the new token, so the one before it ends shortly. */
export async function retireToken(ctx: Ctx): Promise<void> {
  if (ctx.actor.kind !== 'staff' && ctx.actor.kind !== 'client') return;
  await ctx.db.write([sql`UPDATE sessions SET prev_until = ${ctx.now + OVERLAP} WHERE id = ${ctx.actor.sessionId} AND prev_until IS NULL`]);
}

/** Address used for limits. One IPv6 subscriber holds a whole /64, so the rest of the address is ignored. */
export function clientAddress(req: Request): string {
  const ip = req.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}

export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get('Origin');
  const site = req.headers.get('Sec-Fetch-Site');
  if (origin ? origin !== new URL(req.url).origin : site !== 'same-origin') {
    throw new ApiError(403, 'bad_origin');
  }
}

/**
 * Fixed window counter. Keys are hashed, so addresses and handles are not stored. Every attempt counts at once, so many at
 * the same moment cannot slip past the limit. Where only failures should count, `forgive` takes a successful one off again.
 */
export async function throttle(ctx: Ctx, name: string, subject: string, limit: number, seconds: number): Promise<{ forgive: Statement }> {
  const window = Math.floor(ctx.now / seconds) * seconds;
  const bucket = `${name}:${(await hmac(ctx.env.SESSION_PEPPER, subject)).slice(0, 22)}`;
  const row = await ctx.db.one<{ hits: number }>(sql`
    INSERT INTO rate_limits (bucket, window, hits) VALUES (${bucket}, ${window}, 1)
    ON CONFLICT (bucket, window) DO UPDATE SET hits = hits + 1 RETURNING hits`);
  if ((row?.hits ?? 0) > limit) {
    ctx.setHeader('Retry-After', String(window + seconds - ctx.now));
    throw new ApiError(429, 'too_many_attempts', { retryAfter: window + seconds - ctx.now });
  }
  return { forgive: sql`UPDATE rate_limits SET hits = hits - 1 WHERE bucket = ${bucket} AND window = ${window} AND hits > 0` };
}
