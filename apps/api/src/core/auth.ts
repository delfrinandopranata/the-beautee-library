import type { Actor, Ctx } from './context.ts';
import { hmac, newId, randomToken, seal, sha256, unseal } from './crypto.ts';
import { type Db, insert, json, type Statement, sql } from './db.ts';
import { ApiError } from './errors.ts';
import type { Grant } from './permissions.ts';

export const STAFF_SESSION = 12 * 3600;
export const CLIENT_SESSION = 30 * 86_400;
/** Session tokens are replaced at this interval while in use. */
export const ROTATE_AFTER = 3600;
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
  locked_at: number | null;
  grants: string;
  client_id: string | null;
  staff_id: string | null;
}

export interface Resolved {
  actor: Actor;
  /** Set when the token should be replaced. */
  rotate: boolean;
}

export async function resolveActor(db: Db, env: Env, req: Request, now: number): Promise<Resolved> {
  const token = readCookie(req, cookieName(req, 'tbl'));
  if (token) {
    const row = await db.one<SessionRow>(sql`
      SELECT s.id, s.user_id, s.csrf, s.rotated_at, s.locked_at, u.kind, u.name,
        (SELECT json_group_array(json_object('role', role, 'branchId', branch_id)) FROM grants WHERE user_id = u.id) AS grants,
        (SELECT id FROM clients WHERE user_id = u.id) AS client_id,
        (SELECT id FROM staff WHERE user_id = u.id AND status = 'active') AS staff_id
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${await sha256(token)} AND s.revoked_at IS NULL AND s.expires_at > ${now} AND u.status = 'active'`);
    if (row) {
      const base = { userId: row.user_id, sessionId: row.id, name: row.name, csrf: row.csrf };
      const rotate = now - row.rotated_at > ROTATE_AFTER;
      if (row.kind === 'staff') {
        return {
          actor: { kind: 'staff', id: `staff:${row.user_id}`, staffId: row.staff_id, grants: json<Grant[]>(row.grants, []), locked: row.locked_at !== null, ...base },
          rotate,
        };
      }
      if (row.client_id) {
        return { actor: { kind: 'client', id: `client:${row.user_id}`, clientId: row.client_id, ...base }, rotate };
      }
    }
  }
  const guest = await readGuest(env, req, now);
  return { actor: { kind: 'guest', id: guest?.id ?? '', csrf: guest?.csrf ?? '' }, rotate: false };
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

/** Swap the token of a live session. The compare-and-set keeps parallel requests from fighting over it. */
export async function rotateSession(ctx: Ctx): Promise<void> {
  if (ctx.actor.kind !== 'staff' && ctx.actor.kind !== 'client') return;
  const token = randomToken();
  const old = readCookie(ctx.req, cookieName(ctx.req, 'tbl')) ?? '';
  const row = await ctx.db.one<{ expires_at: number }>(sql`
    UPDATE sessions SET token_hash = ${await sha256(token)}, rotated_at = ${ctx.now}, seen_at = ${ctx.now}
    WHERE id = ${ctx.actor.sessionId} AND token_hash = ${await sha256(old)} AND revoked_at IS NULL RETURNING expires_at`);
  if (row) ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', token, row.expires_at - ctx.now));
}

export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get('Origin');
  const site = req.headers.get('Sec-Fetch-Site');
  if (origin ? origin !== new URL(req.url).origin : site !== 'same-origin') {
    throw new ApiError(403, 'bad_origin');
  }
}

/** Fixed window counter. Keys are hashed, so addresses and handles are not stored. */
export async function throttle(ctx: Ctx, name: string, subject: string, limit: number, seconds: number): Promise<void> {
  const window = Math.floor(ctx.now / seconds) * seconds;
  const bucket = `${name}:${(await hmac(ctx.env.SESSION_PEPPER, subject)).slice(0, 22)}`;
  const row = await ctx.db.one<{ hits: number }>(sql`
    INSERT INTO rate_limits (bucket, window, hits) VALUES (${bucket}, ${window}, 1)
    ON CONFLICT (bucket, window) DO UPDATE SET hits = hits + 1 RETURNING hits`);
  if ((row?.hits ?? 0) > limit) {
    ctx.setHeader('Retry-After', String(window + seconds - ctx.now));
    throw new ApiError(429, 'too_many_attempts', { retryAfter: window + seconds - ctx.now });
  }
}
