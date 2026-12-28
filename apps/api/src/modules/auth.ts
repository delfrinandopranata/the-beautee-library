import { type Currency, currencyOf, isTimeZone } from '@tbl/domain';
import { Secret, TOTP } from 'otpauth';
import * as z from 'zod';
import { CLIENT_SESSION, cookie, issueGuest, newSession, STAFF_SESSION, throttle } from '../core/auth.ts';
import { type Ctx, need, needAnywhere, staff } from '../core/context.ts';
import { decrypt, encrypt, hmac, newId, randomCode, randomToken, safeEqual, sha256 } from '../core/crypto.ts';
import { guard, insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, forbidden, invalid, notFound } from '../core/errors.ts';
import { type Grant, permissionsFor, permits, ROLES } from '../core/permissions.ts';
import { type App, id, lazy, obj, read, required, text, write } from '../core/router.ts';
import { seedBranch } from './defaults.ts';

/**
 * Passwords are stretched in the browser with PBKDF2 (600,000 rounds) because the free Worker
 * allowance cannot run a slow hash. The server stores HMAC(pepper, stretched value), so a copy of
 * the database alone cannot be used to test guesses, and the plain password never leaves the device.
 */
const proof = lazy(() => z.string().regex(/^[\w-]{43}$/));
const handle = lazy(() =>
  z
    .string()
    .trim()
    .toLowerCase()
    .min(5)
    .max(120)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'email'),
);
const totpSecret = lazy(() => z.string().regex(/^[A-Z2-7]{32}$/));
const totpCode = lazy(() => z.string().regex(/^\d{6}$/));
const second = lazy(() => z.string().trim().max(20));
export const ITERATIONS = 600_000;

export function passwordHash(ctx: Ctx, userId: string, value: string): Promise<string> {
  return hmac(ctx.env.SESSION_PEPPER, `password:${userId}:${value}`);
}

/** Returns the matched time step, or null. One step of clock drift is allowed either way. */
export function totpStep(secret: string, code: string, now: number): number | null {
  const totp = new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' });
  const delta = totp.validate({ token: code, timestamp: now * 1000, window: 1 });
  return delta === null ? null : Math.floor(now / 30) + delta;
}

async function encryptTotp(ctx: Ctx, secret: string): Promise<string> {
  return encrypt(ctx.env.SESSION_PEPPER, 'totp', secret);
}

async function decryptTotp(ctx: Ctx, value: string): Promise<string> {
  return decrypt(ctx.env.SESSION_PEPPER, 'totp', value);
}

async function makeRecovery(ctx: Ctx, userId: string): Promise<{ codes: string[]; write: Statement[] }> {
  const codes = Array.from({ length: 8 }, () => `${randomCode(5)}-${randomCode(5)}`);
  const rows = await Promise.all(codes.map(async (c) => [userId, await hmac(ctx.env.SESSION_PEPPER, `recovery:${userId}:${c}`)]));
  return { codes, write: [sql`DELETE FROM recovery_codes WHERE user_id = ${userId}`, ...insertMany('recovery_codes', ['user_id', 'code_hash'], rows)] };
}

interface UserRow {
  id: string;
  password_hash: string;
  totp_secret: string | null;
  totp_step: number;
  status: string;
}

/** Check the second factor and return the writes that burn it, so it cannot be used twice. */
export async function checkSecondFactor(ctx: Ctx, user: UserRow, value: string) {
  if (user.totp_secret && /^\d{6}$/.test(value)) {
    const step = totpStep(await decryptTotp(ctx, user.totp_secret), value, ctx.now);
    if (step === null || step <= user.totp_step) return null;
    return [guard('bad_credentials', sql`(SELECT totp_step FROM users WHERE id = ${user.id}) < ${step}`), sql`UPDATE users SET totp_step = ${step} WHERE id = ${user.id}`];
  }
  const hash = await hmac(ctx.env.SESSION_PEPPER, `recovery:${user.id}:${value.toUpperCase()}`);
  const row = await ctx.db.one(sql`SELECT 1 FROM recovery_codes WHERE user_id = ${user.id} AND code_hash = ${hash} AND used_at IS NULL`);
  if (!row) return null;
  return [
    guard('bad_credentials', sql`EXISTS (SELECT 1 FROM recovery_codes WHERE user_id = ${user.id} AND code_hash = ${hash} AND used_at IS NULL)`),
    sql`UPDATE recovery_codes SET used_at = ${ctx.now} WHERE user_id = ${user.id} AND code_hash = ${hash}`,
  ];
}

function requireTotp(secret: string, code: string, now: number): number {
  const step = totpStep(secret, code, now);
  if (step === null) throw invalid('bad_totp');
  return step;
}

export async function sessionView(ctx: Ctx) {
  const actor = ctx.actor;
  const org = await ctx.db.one<{ name: string; currency: Currency | null }>(sql`SELECT name, (SELECT currency FROM branches ORDER BY created_at, id LIMIT 1) AS currency FROM org`);
  const base = { setupNeeded: !org, salon: org?.name ?? '', currency: org?.currency ?? 'IDR', environment: ctx.env.ENVIRONMENT, release: ctx.env.RELEASE, csrf: actor.csrf };
  if (actor.kind === 'staff') {
    const all = await ctx.db.all<{ id: string; name: string; time_zone: string; status: string; features: string }>(sql`
      SELECT b.id, b.name, b.time_zone, b.status,
        (SELECT json_group_array(feature) FROM branch_features f WHERE f.branch_id = b.id AND f.enabled = 1) AS features
      FROM branches b ORDER BY b.created_at`);
    const branches = all
      .map((b) => ({ id: b.id, name: b.name, timeZone: b.time_zone, status: b.status, features: json<string[]>(b.features, []), permissions: permissionsFor(actor.grants, b.id) }))
      .filter((b) => b.permissions.length > 0);
    return {
      ...base,
      user: {
        kind: 'staff' as const,
        id: actor.userId,
        name: actor.name,
        staffId: actor.staffId,
        owner: actor.grants.some((g) => g.role === 'owner'),
        roles: actor.grants,
        locked: actor.locked,
      },
      branches,
    };
  }
  if (actor.kind === 'client') return { ...base, user: { kind: 'client' as const, name: actor.name, clientId: actor.clientId }, branches: [] };
  return { ...base, user: null, branches: [] };
}

export function authRoutes(app: App): void {
  read(app, {
    path: '/v1/session',
    tag: 'identity',
    summary: 'Current visitor or signed-in person, with a CSRF token',
    access: 'public',
    handler: async (ctx) => {
      if (ctx.actor.kind === 'guest' && !ctx.actor.csrf) ctx.actor = await issueGuest(ctx);
      return sessionView(ctx);
    },
  });

  read(app, {
    path: '/v1/auth/prelude',
    post: true,
    tag: 'identity',
    summary: 'Key stretching parameters. The answer is the same whether or not the account exists',
    access: 'guest',
    body: () => obj({ handle: handle(), kind: z.enum(['staff', 'client']) }),
    handler: async (ctx, { body }) => ({
      salt: await hmac(ctx.env.SESSION_PEPPER, `salt:${body.kind}:${body.handle}`),
      iterations: ITERATIONS,
    }),
  });

  write(app, {
    path: '/v1/setup',
    tag: 'identity',
    summary: 'Create the salon, its first owner and first outlet. Works once per installation',
    access: 'guest',
    body: () =>
      obj({
        setupToken: z.string().min(16).max(200),
        salon: required(80),
        name: required(80),
        handle: handle(),
        proof: proof(),
        totpSecret: totpSecret(),
        totpCode: totpCode(),
        branch: obj({
          name: required(80),
          slug: z
            .string()
            .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
            .max(40),
          timeZone: z.string().max(60).refine(isTimeZone),
        }),
        locale: z.enum(['id', 'en']).default('id'),
      }),
    handler: async (ctx, { body }) => {
      await throttle(ctx, 'setup', ctx.ip, 10, 900);
      if (!(await safeEqual(body.setupToken, ctx.env.SETUP_TOKEN))) throw forbidden();
      const step = requireTotp(body.totpSecret, body.totpCode, ctx.now);
      const userId = newId('usr');
      const branchId = newId('br');
      const recovery = await makeRecovery(ctx, userId);
      const session = await newSession(ctx, userId, 'staff', ctx.req.headers.get('User-Agent') ?? '');
      return {
        status: 201,
        secret: true,
        body: { recoveryCodes: recovery.codes, branchId },
        write: [
          guard('setup_done', sql`NOT EXISTS (SELECT 1 FROM org)`),
          insert('org', { id: 'org', name: body.salon }),
          insert('users', {
            id: userId,
            kind: 'staff',
            handle: body.handle,
            name: body.name,
            password_hash: await passwordHash(ctx, userId, body.proof),
            totp_secret: await encryptTotp(ctx, body.totpSecret),
            totp_step: step,
            locale: body.locale,
          }),
          insert('grants', { id: newId('grt'), user_id: userId, role: 'owner', branch_id: null, created_by: 'setup' }),
          insert('branches', { id: branchId, slug: body.branch.slug, name: body.branch.name, time_zone: body.branch.timeZone, currency: currencyOf(body.branch.timeZone) }),
          ...seedBranch(branchId),
          ...recovery.write,
          session.write,
        ],
        audit: { action: 'salon.setup', target: branchId, branchId, actor: `staff:${userId}` },
        after: () => ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', session.token, STAFF_SESSION)),
      };
    },
  });

  write(app, {
    path: '/v1/auth/login',
    tag: 'identity',
    summary: 'Sign in. Staff must also supply an authenticator or recovery code',
    access: 'guest',
    body: () => obj({ kind: z.enum(['staff', 'client']), handle: handle(), proof: proof(), second: second().default(''), device: text(120).default('') }),
    handler: async (ctx, { body }) => {
      await throttle(ctx, 'login-ip', ctx.ip, 40, 900);
      await throttle(ctx, 'login', `${body.kind}:${body.handle}`, 8, 900);
      const bad = new ApiError(401, 'bad_credentials');
      const user = await ctx.db.one<UserRow>(sql`
        SELECT id, password_hash, totp_secret, totp_step, status FROM users WHERE kind = ${body.kind} AND handle = ${body.handle}`);
      const hash = await passwordHash(ctx, user?.id ?? 'nobody', body.proof);
      if (!(await safeEqual(hash, user?.password_hash ?? 'nothing')) || !user || user.status !== 'active') throw bad;
      const factor = body.kind === 'staff' ? await checkSecondFactor(ctx, user, body.second) : [];
      if (!factor) throw bad;
      const session = await newSession(ctx, user.id, body.kind, body.device || (ctx.req.headers.get('User-Agent') ?? ''));
      return {
        body: { ok: true },
        write: [...factor, session.write],
        audit: { action: 'session.start', target: user.id, detail: { factor: body.kind === 'staff' ? (/^\d{6}$/.test(body.second) ? 'totp' : 'recovery') : 'password' } },
        after: () => ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', session.token, session.maxAge)),
      };
    },
  });

  write(app, {
    path: '/v1/auth/logout',
    tag: 'identity',
    summary: 'End this session on the server and on the device',
    access: 'signed-in',
    handler: async (ctx) => {
      const actor = ctx.actor as Extract<typeof ctx.actor, { sessionId: string }>;
      return {
        body: { ok: true },
        write: [sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE id = ${actor.sessionId}`],
        audit: { action: 'session.end', target: actor.userId },
        after: () => ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', '', 0)),
      };
    },
  });

  write(app, {
    path: '/v1/account/register',
    tag: 'identity',
    summary: 'Create a client account. It starts empty: earlier visits are linked only with proof of control',
    access: 'guest',
    body: () => obj({ handle: handle(), name: required(80), phone: text(30).default(''), locale: z.enum(['id', 'en']).default('id'), proof: proof() }),
    handler: async (ctx, { body }) => {
      await throttle(ctx, 'register', ctx.ip, 10, 3600);
      const userId = newId('usr');
      const clientId = newId('cli');
      const session = await newSession(ctx, userId, 'client', ctx.req.headers.get('User-Agent') ?? '');
      return {
        status: 201,
        body: { clientId },
        write: [
          guard('handle_taken', sql`NOT EXISTS (SELECT 1 FROM users WHERE kind = 'client' AND handle = ${body.handle})`),
          insert('users', { id: userId, kind: 'client', handle: body.handle, name: body.name, password_hash: await passwordHash(ctx, userId, body.proof), locale: body.locale }),
          // Without a number there is nothing to message, so news stays in the account.
          insert('clients', {
            id: clientId,
            user_id: userId,
            name: body.name,
            phone: body.phone,
            email: body.handle,
            contact: body.phone ? 'whatsapp' : 'inbox',
            locale: body.locale,
          }),
          session.write,
        ],
        audit: { action: 'client.register', target: clientId },
        after: () => ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', session.token, CLIENT_SESSION)),
      };
    },
  });

  read(app, {
    path: '/v1/me/sessions',
    tag: 'identity',
    summary: 'Devices signed in to this account',
    access: 'signed-in',
    handler: async (ctx) => {
      const actor = ctx.actor as Extract<typeof ctx.actor, { sessionId: string }>;
      const rows = await ctx.db.all<{ id: string; device: string; created_at: number; seen_at: number }>(sql`
        SELECT id, device, created_at, seen_at FROM sessions WHERE user_id = ${actor.userId} AND revoked_at IS NULL AND expires_at > ${ctx.now} ORDER BY seen_at DESC`);
      return { sessions: rows.map((r) => ({ id: r.id, device: r.device, startedAt: r.created_at, seenAt: r.seen_at, current: r.id === actor.sessionId })) };
    },
  });

  write(app, {
    path: '/v1/me/sessions/:id/revoke',
    tag: 'identity',
    summary: 'Sign another device out',
    access: 'signed-in',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const actor = ctx.actor as Extract<typeof ctx.actor, { sessionId: string }>;
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM sessions WHERE id = ${params.id} AND user_id = ${actor.userId})`),
          sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE id = ${params.id} AND revoked_at IS NULL`,
        ],
        audit: { action: 'session.revoke', target: params.id },
      };
    },
  });

  // ---- Staff access ----
  read(app, {
    path: '/v1/access',
    tag: 'access',
    summary: 'Team accounts, roles, live sessions and pending invitations',
    access: 'staff',
    handler: async (ctx) => {
      need(ctx, 'access.manage', null);
      const [users, invites] = (await ctx.db.many([
        sql`SELECT u.id, u.name, u.handle, u.status, st.id AS staff_id,
              (SELECT json_group_array(json_object('role', role, 'branchId', branch_id)) FROM grants WHERE user_id = u.id) AS grants,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ${ctx.now}) AS sessions,
              (SELECT MAX(seen_at) FROM sessions s WHERE s.user_id = u.id) AS seen_at
            FROM users u LEFT JOIN staff st ON st.user_id = u.id WHERE u.kind = 'staff' ORDER BY u.status, u.name`,
        sql`SELECT id, kind, handle, name, roles, expires_at FROM invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ${ctx.now} ORDER BY created_at DESC`,
      ])) as [
        { id: string; name: string; handle: string; status: string; staff_id: string | null; grants: string; sessions: number; seen_at: number | null }[],
        { id: string; kind: string; handle: string; name: string; roles: string; expires_at: number }[],
      ];
      return {
        users: users.map((u) => ({
          id: u.id,
          name: u.name,
          handle: u.handle,
          status: u.status,
          staffId: u.staff_id,
          grants: json<Grant[]>(u.grants, []),
          sessions: u.sessions,
          seenAt: u.seen_at,
        })),
        invites: invites.map((i) => ({ id: i.id, kind: i.kind, handle: i.handle, name: i.name, roles: json<Grant[]>(i.roles, []), expiresAt: i.expires_at })),
      };
    },
  });

  const grantSchema = lazy(() =>
    z
      .array(obj({ role: z.enum(ROLES), branchId: id.nullable() }))
      .min(1)
      .max(20),
  );
  const checkGrants = (grants: Grant[]) => {
    for (const g of grants) if ((g.role === 'owner') !== (g.branchId === null)) throw invalid('owner_covers_all_outlets');
  };

  write(app, {
    path: '/v1/access/invites',
    tag: 'access',
    summary: 'Invite someone to the team. The link is shown once and expires in 72 hours',
    access: 'staff',
    body: () => obj({ handle: handle(), name: required(80), roles: grantSchema(), staffId: id.nullable().default(null) }),
    handler: async (ctx, { body }) => {
      const actor = needAnywhere(ctx, 'staff.manage');
      checkGrants(body.roles);
      // Managers may only invite front-line roles, and only into outlets they manage.
      for (const g of body.roles) {
        if (permits(actor.grants, 'access.manage', null)) continue;
        if (['owner', 'manager', 'finance'].includes(g.role) || !permits(actor.grants, 'staff.manage', g.branchId)) throw forbidden();
      }
      const token = randomToken();
      const inviteId = newId('inv');
      return {
        status: 201,
        secret: true,
        body: { id: inviteId, token, expiresAt: ctx.now + 72 * 3600 },
        write: [
          guard('handle_taken', sql`NOT EXISTS (SELECT 1 FROM users WHERE kind = 'staff' AND handle = ${body.handle})`),
          sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE handle = ${body.handle} AND used_at IS NULL AND revoked_at IS NULL`,
          ...(body.staffId ? [guard('already_linked', sql`EXISTS (SELECT 1 FROM staff WHERE id = ${body.staffId} AND user_id IS NULL)`)] : []),
          insert('invites', {
            id: inviteId,
            token_hash: await sha256(token),
            kind: 'staff',
            handle: body.handle,
            name: body.name,
            roles: JSON.stringify(body.roles),
            staff_id: body.staffId,
            expires_at: ctx.now + 72 * 3600,
            created_by: actor.userId,
          }),
        ],
        audit: { action: 'access.invite', target: inviteId, branchId: body.roles[0]?.branchId ?? null, detail: { roles: body.roles.map((r) => r.role) } },
      };
    },
  });

  write(app, {
    path: '/v1/access/invites/:id/revoke',
    tag: 'access',
    summary: 'Cancel an invitation',
    access: 'staff',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'access.manage', null);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM invites WHERE id = ${params.id} AND used_at IS NULL)`),
          sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE id = ${params.id}`,
        ],
        audit: { action: 'access.invite_revoked', target: params.id },
      };
    },
  });

  interface Invite {
    id: string;
    /** 1 when the link replaces a lost authenticator instead of a password. */
    factor: number;
    kind: 'staff' | 'reset';
    handle: string;
    name: string;
    roles: string;
    user_id: string | null;
    staff_id: string | null;
  }
  const findInvite = async (ctx: Ctx, token: string): Promise<Invite> => {
    await throttle(ctx, 'invite', ctx.ip, 30, 900);
    const row = await ctx.db.one<Invite>(sql`
      SELECT id, kind, factor, handle, name, roles, user_id, staff_id FROM invites
      WHERE token_hash = ${await sha256(token)} AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${ctx.now}`);
    if (!row) throw new ApiError(404, 'invite_expired');
    return row;
  };
  const token = lazy(() => z.string().regex(/^[\w-]{43}$/));

  read(app, {
    path: '/v1/auth/invite',
    post: true,
    tag: 'identity',
    summary: 'Look up an invitation or reset link before accepting it',
    access: 'guest',
    body: () => obj({ token: token() }),
    handler: async (ctx, { body }) => {
      const i = await findInvite(ctx, body.token);
      return { kind: i.kind, handle: i.handle, name: i.name, replaces: i.factor ? ('authenticator' as const) : ('password' as const) };
    },
  });

  write(app, {
    path: '/v1/auth/invite/accept',
    tag: 'identity',
    summary: 'Create a team account with a password and an authenticator',
    access: 'guest',
    body: () => obj({ token: token(), name: required(80), proof: proof(), totpSecret: totpSecret(), totpCode: totpCode(), locale: z.enum(['id', 'en']).default('id') }),
    handler: async (ctx, { body }) => {
      const invite = await findInvite(ctx, body.token);
      if (invite.kind !== 'staff') throw notFound();
      const step = requireTotp(body.totpSecret, body.totpCode, ctx.now);
      const userId = newId('usr');
      const recovery = await makeRecovery(ctx, userId);
      const session = await newSession(ctx, userId, 'staff', ctx.req.headers.get('User-Agent') ?? '');
      return {
        status: 201,
        secret: true,
        body: { recoveryCodes: recovery.codes },
        write: [
          guard('invite_expired', sql`EXISTS (SELECT 1 FROM invites WHERE id = ${invite.id} AND used_at IS NULL AND revoked_at IS NULL)`),
          sql`UPDATE invites SET used_at = ${ctx.now} WHERE id = ${invite.id}`,
          insert('users', {
            id: userId,
            kind: 'staff',
            handle: invite.handle,
            name: body.name,
            password_hash: await passwordHash(ctx, userId, body.proof),
            totp_secret: await encryptTotp(ctx, body.totpSecret),
            totp_step: step,
            locale: body.locale,
          }),
          ...insertMany(
            'grants',
            ['id', 'user_id', 'role', 'branch_id', 'created_by'],
            json<Grant[]>(invite.roles, []).map((g) => [newId('grt'), userId, g.role, g.branchId, invite.id]),
          ),
          ...(invite.staff_id ? [sql`UPDATE staff SET user_id = ${userId} WHERE id = ${invite.staff_id} AND user_id IS NULL`] : []),
          ...recovery.write,
          session.write,
        ],
        audit: { action: 'access.accepted', target: userId },
        after: () => ctx.setHeader('Set-Cookie', cookie(ctx.req, 'tbl', session.token, STAFF_SESSION)),
      };
    },
  });

  /** What a recovery link replaces. The other factor is always asked for, so no link opens an account by itself. */
  const lost = lazy(() => z.enum(['password', 'authenticator']).default('password'));
  type Lost = 'password' | 'authenticator';

  const resetInvite = async (ctx: Ctx, userHandle: string, kind: 'staff' | 'client', by: string, replaces: Lost = 'password') => {
    const user = await ctx.db.one<{ id: string; name: string }>(sql`SELECT id, name FROM users WHERE kind = ${kind} AND handle = ${userHandle} AND status = 'active'`);
    if (!user) throw notFound();
    const value = randomToken();
    return {
      token: value,
      userId: user.id,
      write: [
        sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE user_id = ${user.id} AND kind = 'reset' AND used_at IS NULL`,
        insert('invites', {
          id: newId('inv'),
          token_hash: await sha256(value),
          kind: 'reset',
          factor: replaces === 'authenticator' ? 1 : 0,
          handle: userHandle,
          name: user.name,
          user_id: user.id,
          expires_at: ctx.now + 3600,
          created_by: by,
        }),
      ],
    };
  };

  write(app, {
    path: '/v1/access/users/:id/reset',
    tag: 'access',
    summary: 'Issue a one-hour link for a lost password or a lost authenticator. The person still needs the factor they did not lose',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ lost: lost() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'access.manage', null);
      // An open session alone must not be a way around one's own authenticator.
      if (body.lost === 'authenticator' && params.id === actor.userId) throw conflict('needs_other_person');
      const user = await ctx.db.one<{ handle: string }>(sql`SELECT handle FROM users WHERE id = ${params.id} AND kind = 'staff'`);
      if (!user) throw notFound();
      const r = await resetInvite(ctx, user.handle, 'staff', actor.userId, body.lost);
      return {
        status: 201,
        secret: true,
        body: { token: r.token, expiresAt: ctx.now + 3600 },
        write: r.write,
        audit: { action: 'access.reset_issued', target: params.id, detail: { lost: body.lost } },
      };
    },
  });

  write(app, {
    path: '/v1/setup/recover',
    tag: 'identity',
    summary: 'Owner recovery with the operator setup token. It only issues a link, which still demands the factor that was not lost',
    access: 'guest',
    body: () => obj({ setupToken: z.string().min(16).max(200), handle: handle(), lost: lost() }),
    handler: async (ctx, { body }) => {
      await throttle(ctx, 'setup', ctx.ip, 10, 900);
      if (!(await safeEqual(body.setupToken, ctx.env.SETUP_TOKEN))) throw forbidden();
      const r = await resetInvite(ctx, body.handle, 'staff', 'operator', body.lost);
      return {
        status: 201,
        secret: true,
        body: { token: r.token, expiresAt: ctx.now + 3600 },
        write: [guard('not_found', sql`EXISTS (SELECT 1 FROM grants WHERE user_id = ${r.userId} AND role = 'owner')`), ...r.write],
        audit: { action: 'access.owner_recovery', target: r.userId, detail: { lost: body.lost } },
      };
    },
  });

  write(app, {
    path: '/v1/auth/reset',
    tag: 'identity',
    summary: 'Set a new password with a reset link and the existing second factor. All sessions end',
    access: 'guest',
    body: () => obj({ token: token(), proof: proof(), second: second().default('') }),
    handler: async (ctx, { body }) => {
      const invite = await findInvite(ctx, body.token);
      if (invite.kind !== 'reset' || invite.factor || !invite.user_id) throw notFound();
      const user = await ctx.db.one<UserRow & { kind: string }>(sql`SELECT id, kind, password_hash, totp_secret, totp_step, status FROM users WHERE id = ${invite.user_id}`);
      if (user?.status !== 'active') throw notFound();
      await throttle(ctx, 'reset', user.id, 8, 900);
      const factor = user.kind === 'staff' ? await checkSecondFactor(ctx, user, body.second) : [];
      if (!factor) throw new ApiError(401, 'bad_second_factor');
      return {
        body: { ok: true },
        write: [
          guard('invite_expired', sql`EXISTS (SELECT 1 FROM invites WHERE id = ${invite.id} AND used_at IS NULL AND revoked_at IS NULL)`),
          sql`UPDATE invites SET used_at = ${ctx.now} WHERE id = ${invite.id}`,
          ...factor,
          sql`UPDATE users SET password_hash = ${await passwordHash(ctx, user.id, body.proof)} WHERE id = ${user.id}`,
          sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE user_id = ${user.id} AND revoked_at IS NULL`,
        ],
        audit: { action: 'access.password_reset', target: user.id },
      };
    },
  });

  /** A new authenticator comes with new recovery codes, and every open session ends except the one that asked. */
  const replaceFactor = async (ctx: Ctx, userId: string, secret: string, code: string, keep: string | null) => {
    const step = requireTotp(secret, code, ctx.now);
    const recovery = await makeRecovery(ctx, userId);
    return {
      codes: recovery.codes,
      write: [
        sql`UPDATE users SET totp_secret = ${await encryptTotp(ctx, secret)}, totp_step = ${step} WHERE id = ${userId} AND kind = 'staff'`,
        ...recovery.write,
        sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE user_id = ${userId} AND kind = 'reset' AND used_at IS NULL AND revoked_at IS NULL`,
        sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE user_id = ${userId} AND revoked_at IS NULL AND id IS NOT ${keep}`,
      ],
    };
  };

  write(app, {
    path: '/v1/auth/authenticator',
    tag: 'identity',
    summary: 'Connect a new authenticator with a recovery link and the current password. All sessions end',
    access: 'guest',
    body: () => obj({ token: token(), proof: proof(), totpSecret: totpSecret(), totpCode: totpCode() }),
    handler: async (ctx, { body }) => {
      const invite = await findInvite(ctx, body.token);
      if (invite.kind !== 'reset' || !invite.factor || !invite.user_id) throw notFound();
      const user = await ctx.db.one<UserRow>(sql`SELECT id, password_hash, totp_secret, totp_step, status FROM users WHERE id = ${invite.user_id} AND kind = 'staff'`);
      if (user?.status !== 'active') throw notFound();
      await throttle(ctx, 'reset', user.id, 8, 900);
      if (!(await safeEqual(await passwordHash(ctx, user.id, body.proof), user.password_hash))) throw new ApiError(401, 'bad_password');
      const next = await replaceFactor(ctx, user.id, body.totpSecret, body.totpCode, null);
      return {
        secret: true,
        body: { recoveryCodes: next.codes },
        write: [
          guard('invite_expired', sql`EXISTS (SELECT 1 FROM invites WHERE id = ${invite.id} AND used_at IS NULL AND revoked_at IS NULL)`),
          guard('stale_version', sql`(SELECT password_hash FROM users WHERE id = ${user.id}) = ${user.password_hash}`),
          sql`UPDATE invites SET used_at = ${ctx.now} WHERE id = ${invite.id}`,
          ...next.write,
        ],
        audit: { action: 'access.authenticator_replaced', target: user.id, detail: { by: 'link' } },
      };
    },
  });

  write(app, {
    path: '/v1/me/authenticator',
    tag: 'identity',
    summary: 'Move to a new authenticator with a code from the old one or a recovery code. Other sessions end',
    access: 'staff',
    body: () => obj({ second: second(), totpSecret: totpSecret(), totpCode: totpCode() }),
    handler: async (ctx, { body }) => {
      const actor = staff(ctx);
      await throttle(ctx, 'reset', actor.userId, 8, 900);
      const user = await ctx.db.one<UserRow>(sql`SELECT id, password_hash, totp_secret, totp_step, status FROM users WHERE id = ${actor.userId}`);
      const factor = user && (await checkSecondFactor(ctx, user, body.second));
      if (!factor) throw invalid('bad_second_factor');
      const next = await replaceFactor(ctx, actor.userId, body.totpSecret, body.totpCode, actor.sessionId);
      return {
        secret: true,
        body: { recoveryCodes: next.codes },
        write: [...factor, ...next.write],
        audit: { action: 'access.authenticator_replaced', target: actor.userId, detail: { by: 'self' } },
      };
    },
  });

  write(app, {
    path: '/v1/me/recovery-codes',
    tag: 'identity',
    summary: 'Replace recovery codes. Requires a fresh authenticator code',
    access: 'staff',
    body: () => obj({ totpCode: totpCode() }),
    handler: async (ctx, { body }) => {
      const actor = staff(ctx);
      await throttle(ctx, 'reset', actor.userId, 8, 900);
      const user = await ctx.db.one<UserRow>(sql`SELECT id, password_hash, totp_secret, totp_step, status FROM users WHERE id = ${actor.userId}`);
      const factor = user && (await checkSecondFactor(ctx, user, body.totpCode));
      if (!factor) throw invalid('bad_totp');
      const recovery = await makeRecovery(ctx, actor.userId);
      return { secret: true, body: { recoveryCodes: recovery.codes }, write: [...factor, ...recovery.write], audit: { action: 'access.recovery_replaced', target: actor.userId } };
    },
  });

  write(app, {
    path: '/v1/access/users/:id/grants',
    method: 'put',
    tag: 'access',
    summary: 'Replace roles and outlet scope. Takes effect on the next request',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ grants: grantSchema() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'access.manage', null);
      checkGrants(body.grants);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM users WHERE id = ${params.id} AND kind = 'staff' AND status = 'active')`),
          sql`DELETE FROM grants WHERE user_id = ${params.id}`,
          ...insertMany(
            'grants',
            ['id', 'user_id', 'role', 'branch_id', 'created_by'],
            body.grants.map((g) => [newId('grt'), params.id, g.role, g.branchId, actor.userId]),
          ),
          guard('last_owner', sql`EXISTS (SELECT 1 FROM grants g CROSS JOIN users u ON u.id = g.user_id WHERE g.role = 'owner' AND u.status = 'active')`),
        ],
        audit: { action: 'access.grants', target: params.id, detail: { grants: body.grants } },
      };
    },
  });

  write(app, {
    path: '/v1/access/users/:id/sessions/revoke',
    tag: 'access',
    summary: 'Sign a team member out everywhere',
    access: 'staff',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'access.manage', null);
      if (params.id === staff(ctx).userId) throw conflict('use_logout');
      return {
        body: { ok: true },
        write: [sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE user_id = ${params.id} AND revoked_at IS NULL`],
        audit: { action: 'access.sessions_revoked', target: params.id },
      };
    },
  });
}
