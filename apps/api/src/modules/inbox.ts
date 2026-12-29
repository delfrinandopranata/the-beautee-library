import * as z from 'zod';
import { type Ctx, can, client, need, staff } from '../core/context.ts';
import { newId, randomToken, sha256 } from '../core/crypto.ts';
import { guard, insert, json, type SqlValue, type Statement, sql } from '../core/db.ts';
import { conflict, notFound } from '../core/errors.ts';
import { type App, cut, id, lazy, obj, page, read, shown, write } from '../core/router.ts';
import { getVisit, newLink } from './visits.ts';

interface NoticeRow {
  id: string;
  kind: string;
  params: string;
  visit_id: string | null;
  branch_id: string | null;
  client_id: string | null;
  created_at: number;
  read_at: number | null;
  code: string | null;
  starts: number | null;
  service_id: string | null;
  service_en: string | null;
  branch: string | null;
  zone: string | null;
  client: string | null;
  person: string | null;
}

/** What a notice is about: the first service of its visit, or the package or membership it names. */
const title = (
  language: 'id' | 'en',
) => `CASE WHEN n.kind IN ('package_ending','package_paused','package_continued') THEN (SELECT l.name_${language} FROM packages p JOIN package_plans l ON l.id = p.plan_id WHERE p.id = json_extract(n.params, '$.packageId'))
  WHEN n.kind IN ('membership_ending','membership_paused','membership_continued','membership_cancelled') THEN (SELECT l.name_${language} FROM memberships m JOIN membership_plans l ON l.id = m.plan_id WHERE m.id = json_extract(n.params, '$.membershipId'))
  ELSE (SELECT title_${language} FROM visit_items WHERE visit_id = v.id ORDER BY seq LIMIT 1) END`;
/** Names and titles are read when a notice is shown. The stored row holds ids, codes and numbers only. */
const DETAIL = `n.id, n.kind, n.params, n.visit_id, n.branch_id, n.client_id, n.created_at, n.read_at, v.code, v.starts, b.name AS branch, b.time_zone AS zone, c.name AS client,
  (SELECT name FROM staff WHERE id = json_extract(n.params, '$.staffId')) AS person,
  ${title('id')} AS service_id, ${title('en')} AS service_en`;
const JOINS = 'LEFT JOIN visits v ON v.id = n.visit_id LEFT JOIN branches b ON b.id = n.branch_id';

function noticeView(n: NoticeRow, withClient: boolean) {
  const params = json<Record<string, SqlValue>>(n.params, {});
  return {
    id: n.id,
    kind: n.kind,
    params,
    at: n.created_at,
    unread: n.read_at === null,
    visitId: n.visit_id,
    branchId: n.branch_id,
    code: n.code,
    starts: typeof params.starts === 'number' ? params.starts : n.starts,
    service: n.service_id ? { id: n.service_id, en: n.service_en ?? '' } : null,
    branch: n.branch,
    timeZone: n.zone,
    client: withClient ? n.client : null,
    person: withClient ? n.person : null,
  };
}

/**
 * A message is only worth passing on while it is still true: the visit has not moved, been cancelled
 * or started, a deposit is still fully unpaid and not said to be sent, a package or credit still has what it speaks of, an offer is still open, and feedback has not been given yet. The same rule filters the list and is checked again on sending.
 */
const STILL_TRUE = `(CASE
  WHEN n.kind IN ('visit_confirmed','visit_moved','reminder_day') THEN v.state = 'confirmed' AND v.starts = json_extract(n.params, '$.starts') AND v.starts > unixepoch()
  WHEN n.kind = 'visit_awaiting_deposit' THEN v.state = 'held' AND v.hold_expires > unixepoch()
    AND NOT EXISTS (SELECT 1 FROM deposit_events d WHERE d.visit_id = n.visit_id AND (d.kind = 'verified' OR (d.kind = 'pending' AND d.closed_at IS NULL)))
  WHEN n.kind = 'visit_cancelled' THEN v.state = 'cancelled' AND v.starts > unixepoch() - 86400
  WHEN n.kind = 'waitlist_offer' THEN EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.id = json_extract(n.params, '$.offerId') AND o.state = 'open' AND o.expires_at > unixepoch())
  WHEN n.kind = 'visit_feedback' THEN n.created_at > unixepoch() - 14 * 86400 AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.visit_id = n.visit_id)
    AND NOT EXISTS (SELECT 1 FROM cases k WHERE k.visit_id IN (n.visit_id, v.corrective_of) AND k.state <> 'resolved')
  WHEN n.kind = 'review_answered' THEN n.created_at > unixepoch() - 14 * 86400 AND EXISTS (SELECT 1 FROM reviews r WHERE r.visit_id = n.visit_id AND r.reply <> '')
  WHEN n.kind = 'package_ending' THEN EXISTS (SELECT 1 FROM packages p WHERE p.id = json_extract(n.params, '$.packageId') AND p.state = 'active' AND p.expires_at = json_extract(n.params, '$.expires')
    AND p.expires_at > unixepoch() AND p.visits - (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state <> 'released') = json_extract(n.params, '$.left'))
  WHEN n.kind = 'membership_ending' THEN EXISTS (SELECT 1 FROM memberships m WHERE m.id = json_extract(n.params, '$.membershipId') AND m.state = 'active' AND m.ends_at = json_extract(n.params, '$.expires') AND m.ends_at > unixepoch())
  WHEN n.kind IN ('package_paused','package_continued') THEN n.created_at > unixepoch() - 14 * 86400 AND EXISTS (SELECT 1 FROM packages p WHERE p.id = json_extract(n.params, '$.packageId')
    AND CASE n.kind WHEN 'package_paused' THEN p.state = 'frozen' ELSE p.state = 'active' AND p.expires_at = json_extract(n.params, '$.expires') AND p.expires_at > unixepoch() END)
  WHEN n.kind IN ('membership_paused','membership_continued') THEN n.created_at > unixepoch() - 14 * 86400 AND EXISTS (SELECT 1 FROM memberships m WHERE m.id = json_extract(n.params, '$.membershipId')
    AND CASE n.kind WHEN 'membership_paused' THEN m.state = 'frozen' ELSE m.state = 'active' AND m.ends_at = json_extract(n.params, '$.expires') AND m.ends_at > unixepoch() END)
  WHEN n.kind IN ('credit_given','credit_given_until','credit_ending') THEN n.created_at > unixepoch() - 14 * 86400 AND EXISTS (SELECT 1 FROM credit_accounts a WHERE a.id = json_extract(n.params, '$.accountId')
    AND a.state = 'active' AND (a.expires_at IS NULL OR a.expires_at > unixepoch()) AND (SELECT SUM(amount) FROM credit_entries e WHERE e.account_id = a.id) = json_extract(n.params, '$.amount'))
  WHEN n.kind = 'found_item' THEN EXISTS (SELECT 1 FROM found_items f WHERE f.id = json_extract(n.params, '$.itemId') AND f.client_id = n.client_id AND f.state = 'kept')
  ELSE n.created_at > unixepoch() - 14 * 86400 END)`;

/** These messages say all there is to say, so they carry no private link. */
const NO_LINK = ['visit_cancelled', 'refund_done', 'deposit_returned', 'late_returned'];

const deskParams = lazy(() => z.object({ branchId: id, id }));

/** Who the notices belong to. */
function mine(ctx: Ctx): { where: string; arg: string } {
  if (ctx.actor.kind === 'client') return { where: "n.client_id = ? AND n.audience = 'client'", arg: client(ctx).clientId };
  return { where: "n.user_id = ? AND n.audience = 'staff'", arg: staff(ctx).userId };
}

export function inboxRoutes(app: App): void {
  read(app, {
    path: '/v1/me/notices',
    tag: 'notices',
    summary: 'Notices for the signed-in client or team member, newest first',
    access: 'signed-in',
    query: page,
    handler: async (ctx, { query }) => {
      const who = mine(ctx);
      const before = query.cursor ?? '~';
      const [rows, unread] = (await ctx.db.many([
        {
          sql: `SELECT ${DETAIL} FROM notifications n ${JOINS} LEFT JOIN clients c ON c.id = v.client_id WHERE ${who.where} AND n.id < ? ORDER BY n.id DESC LIMIT ?`,
          args: [who.arg, before, query.limit + 1],
        },
        { sql: `SELECT COUNT(*) AS n FROM (SELECT 1 FROM notifications n WHERE ${who.where} AND n.read_at IS NULL LIMIT 100)`, args: [who.arg] },
      ])) as [NoticeRow[], { n: number }[]];
      const items = rows.slice(0, query.limit);
      return { items: items.map((n) => noticeView(n, ctx.actor.kind === 'staff')), unread: unread[0]?.n ?? 0, next: rows.length > query.limit ? (items.at(-1)?.id ?? null) : null };
    },
  });

  write(app, {
    path: '/v1/me/notices/read',
    tag: 'notices',
    summary: 'Mark everything up to this notice as read',
    access: 'signed-in',
    body: () => obj({ upTo: id }),
    handler: async (ctx, { body }) => {
      const who = mine(ctx);
      return {
        body: { ok: true },
        write: [{ sql: `UPDATE notifications AS n SET read_at = ? WHERE ${who.where} AND n.id <= ? AND n.read_at IS NULL`, args: [ctx.now, who.arg, body.upTo] }],
        audit: { action: 'notices.read', target: body.upTo },
      };
    },
  });

  // ---- Messages the desk passes on by hand ----
  read(app, {
    path: '/v1/branches/:branchId/handoffs',
    tag: 'desk',
    summary:
      'Messages waiting to be passed on to clients. Outdated ones are left out. Deposits with a time limit come first, news about returned money goes by the day it is from, and asking how it was comes after everything that cannot wait',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'visits.write', params.branchId);
      const found = await ctx.db.all<NoticeRow & { contact: string }>({
        sql: `SELECT ${DETAIL}, c.contact FROM notifications n ${JOINS} JOIN clients c ON c.id = n.client_id
          WHERE n.branch_id = ? AND n.audience = 'desk' AND n.handled_at IS NULL AND c.anonymized_at IS NULL AND c.contact IN ('whatsapp','phone','email') AND ${STILL_TRUE} ORDER BY CASE WHEN n.kind = 'visit_awaiting_deposit' THEN 0 WHEN n.kind IN ('visit_feedback','package_ending','credit_ending','membership_ending','found_item') THEN 2 ELSE 1 END, CASE WHEN n.kind IN ('refund_done','deposit_returned','late_returned','review_answered','credit_given','credit_given_until','package_ending','credit_ending','membership_ending','found_item') THEN n.created_at ELSE COALESCE(v.starts, 0) END, n.id LIMIT ?`,
        args: [params.branchId, query.shown + 1],
      });
      const { rows, more } = cut(found, query.shown);
      return { items: rows.map((n) => ({ ...noticeView(n, true), contact: n.contact })), more };
    },
  });

  const pending = async (ctx: Ctx, branchId: string, noticeId: string) => {
    need(ctx, 'visits.write', branchId);
    const n = await ctx.db.one<{ id: string; kind: string; params: string; visit_id: string | null; client_id: string; ok: number; handled_at: number | null }>({
      sql: `SELECT n.id, n.kind, n.params, n.visit_id, n.client_id, n.handled_at, ${STILL_TRUE} AS ok FROM notifications n ${JOINS} WHERE n.id = ? AND n.branch_id = ? AND n.audience = 'desk'`,
      args: [noticeId, branchId],
    });
    if (!n) throw notFound();
    return n;
  };

  write(app, {
    path: '/v1/branches/:branchId/handoffs/:id/compose',
    tag: 'desk',
    summary: 'Contact details and a fresh private link for one message. Nothing is sent',
    access: 'staff',
    params: deskParams,
    handler: async (ctx, { params }) => {
      const n = await pending(ctx, params.branchId, params.id);
      const c = await ctx.db.one<{ name: string; phone: string; email: string; contact: string; locale: string }>(
        sql`SELECT name, phone, email, contact, locale FROM clients WHERE id = ${n.client_id}`,
      );
      // The visit or the client's choice may have changed since the list was opened.
      if (!n.ok || !c || ['none', 'inbox'].includes(c.contact)) throw conflict('message_outdated');
      let link: { path: string; write: Statement[] } | null = null;
      if (n.kind === 'waitlist_offer') {
        const offerId = String(json<Record<string, SqlValue>>(n.params, {}).offerId ?? '');
        const token = randomToken();
        link = {
          path: `/offer#${token}`,
          write: [insert('guest_links', { id: newId('lnk'), token_hash: await sha256(token), purpose: 'offer', target_id: offerId, expires_at: ctx.now + 7 * 86_400 })],
        };
      } else if (n.visit_id && !NO_LINK.includes(n.kind)) {
        const made = await newLink(ctx, await getVisit(ctx, n.visit_id, params.branchId), false);
        link = { path: `/visit${n.kind === 'visit_feedback' || n.kind === 'review_answered' ? '?review' : ''}#${made.token}`, write: made.write };
      }
      return {
        secret: true,
        body: { name: c.name, phone: c.phone, email: c.email, contact: c.contact, locale: c.locale, link: link?.path ?? null },
        write: link?.write ?? [],
        audit: { action: 'handoff.compose', target: n.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/handoffs/:id/done',
    tag: 'desk',
    summary: 'Record that a message was passed on, or that it is not needed',
    access: 'staff',
    params: deskParams,
    body: () => obj({ sent: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      const n = await pending(ctx, params.branchId, params.id);
      if (n.handled_at) return { body: { ok: true }, write: [], audit: { action: 'handoff.repeat', target: n.id, branchId: params.branchId } };
      return {
        body: { ok: true },
        write: [
          guard('stale_version', sql`(SELECT handled_at FROM notifications WHERE id = ${n.id}) IS NULL`),
          sql`UPDATE notifications SET handled_at = ${ctx.now}, handled_by = ${staff(ctx).userId} WHERE id = ${n.id}`,
        ],
        audit: { action: body.sent ? 'handoff.sent' : 'handoff.dismissed', target: n.id, branchId: params.branchId },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/handoffs/count',
    tag: 'desk',
    summary: 'How many messages wait at the desk',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      if (!can(ctx, 'visits.write', params.branchId)) return { waiting: 0 };
      const row = await ctx.db.one<{ n: number }>({
        sql: `SELECT COUNT(*) AS n FROM notifications n ${JOINS} JOIN clients c ON c.id = n.client_id WHERE n.branch_id = ? AND n.audience = 'desk' AND n.handled_at IS NULL
          AND c.anonymized_at IS NULL AND c.contact IN ('whatsapp','phone','email') AND ${STILL_TRUE}`,
        args: [params.branchId],
      });
      return { waiting: row?.n ?? 0 };
    },
  });
}
