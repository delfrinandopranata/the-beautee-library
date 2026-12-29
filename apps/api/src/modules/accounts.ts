import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../core/auth.ts';
import { type Ctx, client, need } from '../core/context.ts';
import { newId, randomCode, safeEqual, sha256 } from '../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, notFound } from '../core/errors.ts';
import { type App, cut, id, lazy, obj, page, read, required, version, write } from '../core/router.ts';
import { passwordHash } from './auth.ts';
import { consentWrites } from './booking.ts';
import { stopWaiting } from './crm/outreach.ts';
import { adoptRelations } from './crm/shared.ts';
import { notice } from './notices.ts';

const CODE_SECONDS = 1800;
const RESET_SECONDS = 3600;
const deskCode = lazy(() =>
  z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^[A-Z2-9]{8}$/)),
);
const proof = lazy(() => z.string().regex(/^[\w-]{43}$/));
const phone = lazy(() =>
  z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^\+?[\d\s-]{8,20}$/),
  ]),
);

/** The same shape the browser derives, so a short code read out at the desk works with the normal reset route. */
export const resetToken = (handle: string, code: string) => sha256(`reset:${handle.trim().toLowerCase()}:${code}`);

interface VisitListRow {
  id: string;
  code: string;
  state: string;
  starts: number;
  ends: number;
  hold_expires: number;
  total: number;
  total_max: number;
  branch: string;
  slug: string;
  zone: string;
  items: string;
}

function visitQuery(clientId: string, clause: string, args: (string | number)[], order: string, limit: number): Statement {
  return {
    sql: `SELECT v.id, v.code, v.state, v.starts, v.ends, v.hold_expires, v.quote_total AS total, v.quote_max AS total_max, b.name AS branch, b.slug, b.time_zone AS zone,
        (SELECT json_group_array(json_object('serviceId', i.service_id, 'title', json_object('id', i.title_id, 'en', i.title_en), 'staffId', i.staff_id, 'staff', s.name, 'optionIds', json(i.options)))
           FROM (SELECT * FROM visit_items WHERE visit_id = v.id ORDER BY seq) i LEFT JOIN staff s ON s.id = i.staff_id) AS items
      FROM visits v JOIN branches b ON b.id = v.branch_id WHERE v.client_id = ? AND ${clause} ORDER BY v.starts ${order}, v.id ${order} LIMIT ?`,
    args: [clientId, ...args, limit],
  };
}
const listed = (v: VisitListRow) => ({
  id: v.id,
  code: v.code,
  state: v.state,
  starts: v.starts,
  ends: v.ends,
  holdExpires: v.state === 'held' ? v.hold_expires : null,
  total: v.total,
  totalMax: v.total_max,
  branch: v.branch,
  branchSlug: v.slug,
  timeZone: v.zone,
  items: json<{ serviceId: string; title: { id: string; en: string }; staffId: string | null; staff: string | null; optionIds: string[] }[]>(v.items, []),
});

/** Move visits, and what belongs to each of them, from one client record to the account. */
function adopt(clientId: string, fromClient: string, visits: readonly string[]): Statement[] {
  const ids = JSON.stringify(visits);
  return [
    sql`UPDATE visits SET client_id = ${clientId} WHERE id IN (SELECT value FROM json_each(${ids})) AND client_id = ${fromClient}`,
    ...['intakes', 'consents', 'invoices', 'notifications', 'care_notes', 'cases', 'reviews'].map((table) => ({
      sql: `UPDATE ${table} SET client_id = ? WHERE visit_id IN (SELECT value FROM json_each(?)) AND client_id = ?`,
      args: [clientId, ids, fromClient],
    })),
    ...adoptRelations(clientId, fromClient, visits),
  ];
}

/** A client this outlet knows: they visited, wait for a place, were found here by their full phone number, or registered and have not been anywhere yet. */
export async function clientHere(ctx: Ctx, branchId: string, clientId: string) {
  const [c] = await knownClients(ctx, branchId, [clientId]);
  if (!c) throw notFound();
  return c;
}
export function knownClients(ctx: Ctx, branchId: string, clientIds: readonly string[]) {
  return ctx.db.all<{ id: string; user_id: string | null; name: string; locale: string }>(sql`
    SELECT id, user_id, name, locale FROM clients c WHERE id IN (SELECT value FROM json_each(${JSON.stringify(clientIds)})) AND merged_into IS NULL AND anonymized_at IS NULL
      AND (EXISTS (SELECT 1 FROM visits WHERE client_id = c.id AND branch_id = ${branchId}) OR EXISTS (SELECT 1 FROM waitlist WHERE client_id = c.id AND branch_id = ${branchId})
        OR EXISTS (SELECT 1 FROM client_outlets WHERE client_id = c.id AND branch_id = ${branchId})
        OR (user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM visits WHERE client_id = c.id)))`);
}

export function accountRoutes(app: App): void {
  read(app, {
    path: '/v1/me/profile',
    tag: 'account',
    summary: 'Contact details and message choices of the signed-in client',
    access: 'client',
    handler: async (ctx) => {
      const me = client(ctx);
      const row = await ctx.db.one<{ name: string; phone: string; locale: string; contact: string; version: number; handle: string; marketing: number | null }>(sql`
        SELECT c.name, c.phone, c.locale, c.contact, c.version, u.handle,
          (SELECT granted FROM consents WHERE client_id = c.id AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1) AS marketing
        FROM clients c JOIN users u ON u.id = c.user_id WHERE c.id = ${me.clientId}`);
      if (!row) throw notFound();
      return { ...row, marketing: row.marketing === 1 };
    },
  });

  write(app, {
    path: '/v1/me/profile',
    method: 'put',
    tag: 'account',
    summary: 'Update contact details and message choices',
    access: 'client',
    body: () =>
      obj({ name: required(80), phone: phone(), locale: z.enum(['id', 'en']), contact: z.enum(['whatsapp', 'phone', 'email', 'inbox', 'none']), marketing: z.boolean(), version }),
    handler: async (ctx, { body }) => {
      const me = client(ctx);
      if (['whatsapp', 'phone'].includes(body.contact) && !body.phone) throw new ApiError(422, 'contact_required');
      const last = await ctx.db.one<{ granted: number }>(
        sql`SELECT granted FROM consents WHERE client_id = ${me.clientId} AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1`,
      );
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM clients WHERE id = ${me.clientId}) = ${body.version}`),
          sql`UPDATE clients SET name = ${body.name}, phone = ${body.phone}, locale = ${body.locale}, contact = ${body.contact}, version = version + 1 WHERE id = ${me.clientId}`,
          sql`UPDATE users SET name = ${body.name}, locale = ${body.locale} WHERE id = ${me.userId}`,
          // Consent is a history, so a row is added only when the choice changes.
          ...((last?.granted ?? 0) === (body.marketing ? 1 : 0)
            ? []
            : consentWrites(ctx, me.clientId, null, [{ purpose: 'marketing', granted: body.marketing, document: 'marketing:1' }])),
          // A later yes must not bring back what was waiting before the no.
          ...(body.marketing ? [] : [stopWaiting(me.clientId, 'opted_out')]),
        ],
        audit: { action: 'client.profile', target: me.clientId, detail: { contact: body.contact, marketing: body.marketing } },
      };
    },
  });

  read(app, {
    path: '/v1/me/visits',
    tag: 'account',
    summary: 'Upcoming visits, and past ones a page at a time',
    access: 'client',
    query: page,
    handler: async (ctx, { query }) => {
      const me = client(ctx);
      const live = `((v.state = 'confirmed' AND v.ends > ${ctx.now}) OR v.state IN ('arrived','in_service') OR (v.state = 'held' AND v.hold_expires > ${ctx.now}))`;
      // Two visits can start at the same time, so the place in the list is the time and the visit.
      const [at, after = ''] = (query.cursor ?? '').split('.');
      const before = Number(at) || 9_999_999_999;
      const limit = Math.min(query.limit, 20);
      const [upcoming, past] = (await ctx.db.many([
        visitQuery(me.clientId, live, [], 'ASC', 200),
        visitQuery(
          me.clientId,
          `NOT ${live} AND v.state NOT IN ('held','expired') AND COALESCE(v.close_reason, '') <> 'replaced' AND (v.starts < ? OR (v.starts = ? AND v.id < ?))`,
          [before, before, after],
          'DESC',
          limit + 1,
        ),
      ])) as [VisitListRow[], VisitListRow[]];
      const { rows, more } = cut(past, limit);
      const last = rows.at(-1);
      return { upcoming: query.cursor ? [] : upcoming.map(listed), past: rows.map(listed), next: more && last ? `${last.starts}.${last.id}` : null };
    },
  });

  read(app, {
    path: '/v1/me/again',
    tag: 'account',
    summary: 'When services of finished visits are due again, for what is still offered and not booked yet',
    access: 'client',
    handler: async (ctx) => {
      const me = client(ctx);
      // The last time counts for each service, wherever it was. After three months of silence the page stops asking.
      const rows = await ctx.db.all<{
        service_id: string;
        title_id: string;
        title_en: string;
        staff_id: string | null;
        options: string;
        last: number;
        due: number;
        slug: string;
        zone: string;
        horizon: number;
      }>(sql`
        WITH had AS (SELECT i.service_id, i.title_id, i.title_en, i.staff_id, i.options, v.branch_id, COALESCE(v.completed_at, v.ends) AS last,
            COALESCE(v.return_days, sv.rebook_days) AS days, ROW_NUMBER() OVER (PARTITION BY i.service_id ORDER BY v.starts DESC, i.seq) AS turn
          FROM visits v CROSS JOIN visit_items i ON i.visit_id = v.id JOIN service_versions sv ON sv.id = i.service_version_id
          WHERE v.client_id = ${me.clientId} AND v.state = 'completed' AND v.source <> 'corrective' AND v.starts > ${ctx.now - 460 * 86_400})
        SELECT h.service_id, h.title_id, h.title_en, h.staff_id, h.options, h.last, h.last + h.days * 86400 AS due, b.slug, b.time_zone AS zone, b.horizon_days AS horizon
        FROM had h JOIN branches b ON b.id = h.branch_id AND b.status = 'open' JOIN services s ON s.id = h.service_id AND s.status = 'published'
          JOIN service_branches sb ON sb.service_id = h.service_id AND sb.branch_id = h.branch_id
        WHERE h.turn = 1 AND h.days > 0 AND h.last + h.days * 86400 > ${ctx.now - 90 * 86_400}
          AND NOT EXISTS (SELECT 1 FROM visits n JOIN visit_items ni ON ni.visit_id = n.id AND ni.service_id = h.service_id
            WHERE n.client_id = ${me.clientId} AND ((n.state = 'confirmed' AND n.ends > ${ctx.now}) OR n.state IN ('arrived','in_service') OR (n.state = 'held' AND n.hold_expires > ${ctx.now})))
        ORDER BY due, h.service_id LIMIT 5`);
      return {
        services: rows.map((r) => {
          const today = toLocal(ctx.now, r.zone).date;
          const day = toLocal(r.due, r.zone).date;
          return {
            serviceId: r.service_id,
            title: { id: r.title_id, en: r.title_en },
            staffId: r.staff_id,
            optionIds: json<string[]>(r.options, []),
            branchSlug: r.slug,
            timeZone: r.zone,
            last: r.last,
            due: r.due,
            late: day <= today,
            // Where the booking page opens. Beyond what can be booked it chooses a day itself.
            date: day > today && day <= addDays(today, r.horizon) ? day : '',
          };
        }),
      };
    },
  });

  write(app, {
    path: '/v1/me/visits/link',
    tag: 'account',
    summary: 'Add earlier visits to this account with a private visit link or a one-time code from the desk. Names and phone numbers prove nothing',
    access: 'client',
    body: () => z.union([obj({ token: z.string().regex(/^[\w-]{43}$/) }), obj({ code: deskCode() })]),
    handler: async (ctx, { body }) => {
      const me = client(ctx);
      await throttle(ctx, 'link-visit', me.id, 10, 3600);
      if ('token' in body) {
        const hash = await sha256(body.token);
        const v = await ctx.db.one<{ id: string; client_id: string | null; owner: string | null }>(sql`
          SELECT v.id, v.client_id, c.user_id AS owner FROM guest_links l JOIN visits v ON v.id = l.visit_id LEFT JOIN clients c ON c.id = v.client_id
          WHERE l.token_hash = ${hash} AND l.purpose = 'manage' AND l.revoked_at IS NULL AND l.expires_at > ${ctx.now}`);
        if (!v?.client_id) throw new ApiError(404, 'link_invalid');
        if (v.client_id === me.clientId) return { body: { linked: 0 }, write: [], audit: { action: 'client.link_repeat', target: v.id } };
        if (v.owner) throw conflict('visit_has_account');
        return {
          body: { linked: 1 },
          write: [
            guard(
              'link_invalid',
              sql`EXISTS (SELECT 1 FROM guest_links l JOIN visits v ON v.id = l.visit_id WHERE l.token_hash = ${hash} AND l.revoked_at IS NULL AND v.client_id = ${v.client_id})`,
            ),
            ...adopt(me.clientId, v.client_id, [v.id]),
          ],
          audit: { action: 'client.link_visit', target: v.id, detail: { by: 'link', from: v.client_id, to: me.clientId } },
        };
      }
      const hash = await sha256(`claim:${body.code}`);
      const link = await ctx.db.one<{ id: string; target_id: string }>(sql`
        SELECT l.id, l.target_id FROM guest_links l JOIN clients c ON c.id = l.target_id
        WHERE l.token_hash = ${hash} AND l.purpose = 'claim' AND l.revoked_at IS NULL AND l.expires_at > ${ctx.now} AND c.user_id IS NULL AND c.merged_into IS NULL`);
      if (!link) throw new ApiError(404, 'code_invalid');
      const visits = await ctx.db.all<{ id: string }>(sql`SELECT id FROM visits WHERE client_id = ${link.target_id} ORDER BY starts DESC LIMIT 200`);
      return {
        body: { linked: visits.length },
        write: [
          guard('code_invalid', sql`EXISTS (SELECT 1 FROM guest_links WHERE id = ${link.id} AND revoked_at IS NULL)`),
          sql`UPDATE guest_links SET revoked_at = ${ctx.now} WHERE id = ${link.id}`,
          ...adopt(
            me.clientId,
            link.target_id,
            visits.map((v) => v.id),
          ),
        ],
        audit: { action: 'client.link_visit', target: me.clientId, detail: { by: 'desk_code', from: link.target_id, visits: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/me/password',
    tag: 'account',
    summary: 'Change the password with the current one. Other devices are signed out',
    access: 'client',
    body: () => obj({ current: proof(), proof: proof() }),
    handler: async (ctx, { body }) => {
      const me = client(ctx);
      await throttle(ctx, 'reset', me.userId, 8, 900);
      const user = await ctx.db.one<{ password_hash: string }>(sql`SELECT password_hash FROM users WHERE id = ${me.userId}`);
      if (!user || !(await safeEqual(user.password_hash, await passwordHash(ctx, me.userId, body.current)))) throw new ApiError(422, 'wrong_password');
      return {
        body: { ok: true },
        write: [
          guard('wrong_password', sql`(SELECT password_hash FROM users WHERE id = ${me.userId}) = ${user.password_hash}`),
          sql`UPDATE users SET password_hash = ${await passwordHash(ctx, me.userId, body.proof)} WHERE id = ${me.userId}`,
          sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE user_id = ${me.userId} AND id <> ${me.sessionId} AND revoked_at IS NULL`,
        ],
        audit: { action: 'client.password', target: me.userId },
      };
    },
  });

  // ---- At the desk, after checking who the person is ----
  const params = lazy(() => z.object({ branchId: id, id }));

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/link-code',
    tag: 'desk',
    summary: 'A one-time code that adds this client’s earlier visits to an account. Only after checking identity in person',
    access: 'staff',
    params,
    body: () => obj({ verified: z.literal(true) }),
    handler: async (ctx, { params: p }) => {
      need(ctx, 'clients.write', p.branchId);
      const c = await clientHere(ctx, p.branchId, p.id);
      if (c.user_id) throw conflict('client_has_account');
      const code = randomCode(8);
      return {
        status: 201,
        secret: true,
        body: { code, expiresAt: ctx.now + CODE_SECONDS },
        write: [
          sql`UPDATE guest_links SET revoked_at = ${ctx.now} WHERE purpose = 'claim' AND target_id = ${c.id} AND revoked_at IS NULL`,
          insert('guest_links', { id: newId('lnk'), token_hash: await sha256(`claim:${code}`), purpose: 'claim', target_id: c.id, expires_at: ctx.now + CODE_SECONDS }),
        ],
        audit: { action: 'client.link_code', target: c.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/reset-code',
    tag: 'desk',
    summary: 'A one-hour code for a client who forgot the password. Only after checking identity in person',
    access: 'staff',
    params,
    body: () => obj({ verified: z.literal(true) }),
    handler: async (ctx, { params: p }) => {
      const actor = need(ctx, 'clients.write', p.branchId);
      const c = await clientHere(ctx, p.branchId, p.id);
      const user = await ctx.db.one<{ id: string; handle: string }>(sql`SELECT id, handle FROM users WHERE id = ${c.user_id} AND kind = 'client' AND status = 'active'`);
      if (!user) throw conflict('client_has_no_account');
      const code = randomCode(8);
      const inviteId = newId('inv');
      return {
        status: 201,
        secret: true,
        body: { code, expiresAt: ctx.now + RESET_SECONDS },
        write: [
          sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE user_id = ${user.id} AND kind = 'reset' AND used_at IS NULL AND revoked_at IS NULL`,
          insert('invites', {
            id: inviteId,
            token_hash: await sha256(await resetToken(user.handle, code)),
            kind: 'reset',
            handle: user.handle,
            user_id: user.id,
            expires_at: ctx.now + RESET_SECONDS,
            created_by: actor.userId,
          }),
          notice(ctx, { audience: 'client', clientId: c.id, userId: user.id }, { kind: 'account_reset_code', key: `reset:${inviteId}`, branchId: p.branchId }),
        ],
        audit: { action: 'client.reset_code', target: c.id, branchId: p.branchId },
      };
    },
  });
}
