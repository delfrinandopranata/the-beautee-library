import { FOUND_BY } from '@tbl/domain';
import * as z from 'zod';
import { auditStatements } from '../../core/command.ts';
import { can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { type App, cut, id, lazy, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { consentWrites, contact, newClient } from '../booking.ts';
import { getBranch } from '../branches.ts';
import { DESK_KEYS } from '../preferences.ts';
import { stopWaiting } from './outreach.ts';
import { branchClient, compose, DAY, live, marketingOk, phoneDigits, seenAt } from './shared.ts';

const at = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const PAGE = 40;
/** A client counts as lapsed after this many days without a visit or a booking. */
export const LAPSED_DAYS = 90;

interface ListRow {
  id: string;
  name: string;
  phone: string;
  visits: number;
  last: number | null;
  next: number | null;
  due: number | null;
  tags: string;
  marketing: number;
}

export function clientRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/clients/search',
    post: true,
    tag: 'clients',
    summary: 'Find clients of an outlet. The search text travels in the body, never in the address',
    access: 'staff',
    params: at,
    body: () =>
      obj({
        q: text(80).default(''),
        tag: text(40).default(''),
        show: z.enum(['all', 'due', 'lapsed', 'new']).default('all'),
        after: obj({ name: z.string().max(80), id })
          .nullable()
          .default(null),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.read', params.branchId);
      const b = params.branchId;
      const like = `%${body.q.replace(/[\\%_]/g, '\\$&')}%`;
      const digits = phoneDigits(body.q).replace(/\D/g, '');
      const byPhone = digits.length >= 4 && /^[\d\s+-]+$/.test(body.q) ? `%${digits}%` : '';
      const rows = await ctx.db.all<ListRow>(
        compose(
          sql`WITH base AS (
            SELECT c.id, c.name, c.phone,
              (SELECT COUNT(*) FROM visits v WHERE v.branch_id = ${b} AND v.state = 'completed' AND v.client_id = c.id) AS visits,
              (SELECT MIN(completed_at) FROM visits v WHERE v.branch_id = ${b} AND v.state = 'completed' AND v.client_id = c.id) AS first,
              (SELECT MAX(completed_at) FROM visits v WHERE v.branch_id = ${b} AND v.state = 'completed' AND v.client_id = c.id) AS last,
              (SELECT MIN(starts) FROM visits v WHERE v.client_id = c.id AND v.branch_id = ${b} AND v.state = 'confirmed' AND v.starts > ${ctx.now}) AS next,
              (SELECT v.completed_at + MIN(COALESCE(v.return_days, sv.rebook_days)) * 86400 FROM visits v JOIN visit_items i ON i.visit_id = v.id JOIN service_versions sv ON sv.id = i.service_version_id
                WHERE v.id = (SELECT id FROM visits z WHERE z.branch_id = ${b} AND z.state = 'completed' AND z.client_id = c.id ORDER BY z.completed_at DESC LIMIT 1)
                  AND COALESCE(v.return_days, sv.rebook_days) IS NOT NULL) AS due,
              (SELECT json_group_array(tag) FROM client_tags t WHERE t.client_id = c.id) AS tags,
          `,
          marketingOk('c.id'),
          ` AS marketing
            FROM clients c WHERE c.merged_into IS NULL AND c.anonymized_at IS NULL AND `,
          seenAt('c.id', b),
          sql` AND (${body.q} = '' OR c.name LIKE ${like} ESCAPE '\\' OR (${byPhone} <> '' AND replace(replace(replace(c.phone,' ',''),'-',''),'+','') LIKE ${byPhone}))
              AND (${body.tag} = '' OR EXISTS (SELECT 1 FROM client_tags t WHERE t.client_id = c.id AND t.tag = ${body.tag}))
              AND (${body.after?.id ?? ''} = '' OR (c.name COLLATE NOCASE, c.id) > (${body.after?.name ?? ''}, ${body.after?.id ?? ''}))
          ) SELECT id, name, phone, visits, last, next, due, tags, marketing FROM base
          WHERE ${body.show} = 'all'
            OR (${body.show} = 'due' AND due <= ${ctx.now + 7 * DAY} AND next IS NULL)
            OR (${body.show} = 'lapsed' AND last < ${ctx.now - LAPSED_DAYS * DAY} AND next IS NULL)
            OR (${body.show} = 'new' AND first > ${ctx.now - 30 * DAY})
          ORDER BY name COLLATE NOCASE, id LIMIT ${PAGE + 1}`,
        ),
      );
      const items = rows.slice(0, PAGE).map((r) => ({ ...r, tags: JSON.parse(r.tags) as string[], marketing: r.marketing === 1 }));
      const lastRow = items.at(-1);
      return { items, next: rows.length > PAGE && lastRow ? { name: lastRow.name, id: lastRow.id } : null };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients',
    tag: 'clients',
    summary: 'Write down a client who has not booked yet. The record belongs to this outlet until they visit another one',
    access: 'staff',
    params: at,
    body: () => obj({ contact: contact(), locale: z.enum(['id', 'en']), foundBy: z.enum(FOUND_BY).nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const fresh = newClient(body.contact, 'reception', body.locale, body.foundBy);
      return {
        status: 201,
        body: { id: fresh.id },
        write: [fresh.write, insert('client_outlets', { client_id: fresh.id, branch_id: params.branchId, how: 'phone', actor: ctx.actor.id, at: ctx.now })],
        audit: { action: 'client.add', target: fresh.id, branchId: params.branchId },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/client-tags',
    tag: 'clients',
    summary: 'Tags in use at this outlet',
    access: 'staff',
    params: at,
    handler: async (ctx, { params }) => {
      need(ctx, 'clients.read', params.branchId);
      return {
        items: await ctx.db.all<{ tag: string; clients: number }>(
          compose(
            'SELECT t.tag, COUNT(*) AS clients FROM client_tags t JOIN clients c ON c.id = t.client_id WHERE c.merged_into IS NULL AND ',
            seenAt('c.id', params.branchId),
            ' GROUP BY t.tag ORDER BY clients DESC, t.tag LIMIT 60',
          ),
        ),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/clients/:id',
    tag: 'clients',
    summary: 'A client profile for the desk: visits, contact choices, tags and everyday notes. Treatment notes are never included',
    access: 'staff',
    params: one,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      const actor = need(ctx, 'clients.read', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const c = await branchClient(ctx, b.id, params.id);
      const money = can(ctx, 'reports.sales', b.id);
      const [allVisits, tags, allNotes, prefs, consent, merges, holds, requests, spend, due, done] = (await ctx.db.many([
        sql`SELECT v.id, v.code, v.state, v.starts, v.source, v.completed_at AS completedAt,
              (SELECT json_group_array(json_object('id', i.title_id, 'en', i.title_en)) FROM visit_items i WHERE i.visit_id = v.id) AS items,
              (SELECT group_concat(DISTINCT s.name) FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id) AS staff
            FROM visits v WHERE v.client_id = ${c.id} AND v.branch_id = ${b.id} AND v.state NOT IN ('held','expired') ORDER BY v.starts DESC LIMIT ${query.shown + 1}`,
        sql`SELECT tag FROM client_tags WHERE client_id = ${c.id} ORDER BY tag`,
        sql`SELECT n.id, n.body, n.at, u.name AS author FROM client_notes n LEFT JOIN users u ON u.id = substr(n.author, 7) AND n.author = 'staff:' || u.id WHERE n.client_id = ${c.id} AND n.branch_id = ${b.id} ORDER BY n.at DESC, n.id DESC LIMIT ${query.shown + 1}`,
        sql`SELECT key, value FROM client_preferences WHERE client_id = ${c.id} AND key IN (SELECT value FROM json_each(${JSON.stringify(DESK_KEYS)}))`,
        sql`SELECT granted, at FROM consents WHERE client_id = ${c.id} AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1`,
        sql`SELECT m.id, m.at, m.reason, m.moved, u.name AS actor FROM client_merges m LEFT JOIN users u ON u.id = substr(m.actor, 7) AND m.actor = 'staff:' || u.id WHERE m.into_client_id = ${c.id} ORDER BY m.at DESC LIMIT 20`,
        sql`SELECT COUNT(*) AS n FROM legal_holds WHERE client_id = ${c.id} AND released_at IS NULL`,
        sql`SELECT kind, state, due_at AS dueAt FROM privacy_requests WHERE client_id = ${c.id} AND state IN ('open','verified')`,
        money
          ? sql`SELECT COUNT(*) AS invoices, COALESCE(SUM(earned),0) - COALESCE((SELECT SUM(r.earned) FROM refunds r JOIN invoices x ON x.id = r.invoice_id
                WHERE x.client_id = ${c.id} AND x.branch_id = ${b.id} AND x.state = 'settled' AND r.state = 'succeeded'),0) AS net, MAX(settled_at) AS last
              FROM invoices WHERE client_id = ${c.id} AND branch_id = ${b.id} AND state = 'settled'`
          : sql`SELECT NULL AS invoices WHERE 0`,
        sql`SELECT v.completed_at + MIN(COALESCE(v.return_days, sv.rebook_days)) * 86400 AS at FROM visits v JOIN visit_items i ON i.visit_id = v.id JOIN service_versions sv ON sv.id = i.service_version_id
            WHERE v.id = (SELECT id FROM visits z WHERE z.branch_id = ${b.id} AND z.state = 'completed' AND z.client_id = ${c.id} ORDER BY z.completed_at DESC LIMIT 1) AND COALESCE(v.return_days, sv.rebook_days) IS NOT NULL`,
        sql`SELECT COALESCE(SUM(state = 'completed'), 0) AS n, COALESCE(SUM(state = 'no_show'), 0) AS missed FROM visits WHERE client_id = ${c.id} AND branch_id = ${b.id} AND state IN ('completed','no_show')`,
      ])) as [
        { id: string; code: string; state: string; starts: number; source: string; completedAt: number | null; items: string; staff: string | null }[],
        { tag: string }[],
        { id: string; body: string; at: number; author: string | null }[],
        { key: string; value: string }[],
        { granted: number; at: number }[],
        { id: string; at: number; reason: string; moved: string; actor: string | null }[],
        { n: number }[],
        { kind: string; state: string; dueAt: number }[],
        { invoices: number; net: number; last: number | null }[],
        { at: number | null }[],
        { n: number; missed: number }[],
      ];
      const [visits, notes] = [cut(allVisits, query.shown), cut(allNotes, query.shown)];
      // Opening contact details is recorded, so an owner can see who looked at whom.
      await ctx.db.write(auditStatements(ctx, [{ action: 'client.view', target: c.id, branchId: b.id }]));
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        locale: c.locale,
        contact: c.contact,
        source: c.source,
        foundBy: c.found_by,
        createdAt: c.created_at,
        version: c.version,
        anonymized: c.anonymized_at !== null,
        account: c.user_id !== null,
        timeZone: b.time_zone,
        marketing: consent[0] ? { granted: consent[0].granted === 1, at: consent[0].at } : null,
        more: { visits: visits.more, notes: notes.more },
        visits: visits.rows.map((v) => ({ ...v, items: JSON.parse(v.items) as { id: string; en: string }[] })),
        completed: done[0]?.n ?? 0,
        missed: done[0]?.missed ?? 0,
        rebookDue: due[0]?.at ?? null,
        tags: tags.map((x) => x.tag),
        notes: notes.rows,
        preferences: prefs,
        merges: merges.map((m) => ({ id: m.id, at: m.at, reason: m.reason, actor: m.actor, moved: moved(m.moved) })),
        held: (holds[0]?.n ?? 0) > 0,
        requests,
        spend: money ? (spend[0] ?? null) : null,
        may: { edit: can(ctx, 'clients.write', b.id), merge: can(ctx, 'clients.merge', b.id), privacy: can(ctx, 'privacy.manage', b.id), by: actor.name },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id',
    method: 'put',
    tag: 'clients',
    summary: 'Correct contact details and the preferred channel for booking messages',
    access: 'staff',
    params: one,
    body: () => contact().extend({ locale: z.enum(['id', 'en']), foundBy: z.enum(FOUND_BY).nullable().optional(), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const foundBy = body.foundBy === undefined ? c.found_by : body.foundBy;
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM clients WHERE id = ${c.id} AND merged_into IS NULL AND anonymized_at IS NULL) = ${body.version}`),
          sql`UPDATE clients SET name = ${body.name}, phone = ${body.phone}, email = ${body.email}, contact = ${body.preference}, locale = ${body.locale}, found_by = ${foundBy}, version = version + 1 WHERE id = ${c.id}`,
        ],
        audit: {
          action: 'client.update',
          target: c.id,
          branchId: params.branchId,
          // Which fields changed, never their content.
          detail: {
            fields: [
              c.name !== body.name && 'name',
              c.phone !== body.phone && 'phone',
              c.email !== body.email && 'email',
              c.contact !== body.preference && 'contact',
              c.found_by !== foundBy && 'found_by',
            ].filter(Boolean),
          },
        },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/tags',
    method: 'put',
    tag: 'clients',
    summary: 'Replace the tags of a client',
    access: 'staff',
    params: one,
    body: () => obj({ tags: z.array(required(40)).max(12) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const list = JSON.stringify([...new Set(body.tags.map((x) => x.toLowerCase()))]);
      return {
        body: { ok: true },
        write: [
          sql`DELETE FROM client_tags WHERE client_id = ${c.id} AND tag NOT IN (SELECT value FROM json_each(${list}))`,
          sql`INSERT INTO client_tags (client_id, tag, actor, at) SELECT ${c.id}, value, ${ctx.actor.id}, ${ctx.now} FROM json_each(${list}) WHERE true ON CONFLICT DO NOTHING`,
        ],
        audit: { action: 'client.tags', target: c.id, branchId: params.branchId, detail: { count: body.tags.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/notes',
    tag: 'clients',
    summary: 'Add an everyday note for the desk',
    access: 'staff',
    params: one,
    body: () => obj({ body: required(400) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const noteId = newId('cnt');
      return {
        status: 201,
        body: { id: noteId },
        write: [insert('client_notes', { id: noteId, client_id: c.id, branch_id: params.branchId, body: body.body, author: ctx.actor.id, at: ctx.now })],
        audit: { action: 'client.note', target: c.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/client-notes/:id',
    method: 'delete',
    tag: 'clients',
    summary: 'Remove an everyday note',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      need(ctx, 'clients.write', params.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM client_notes WHERE id = ${params.id} AND branch_id = ${params.branchId})`),
          guard('legal_hold', sql`NOT EXISTS (SELECT 1 FROM legal_holds h JOIN client_notes n ON n.client_id = h.client_id WHERE n.id = ${params.id} AND h.released_at IS NULL)`),
          sql`DELETE FROM client_notes WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
        ],
        audit: { action: 'client.note_removed', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/marketing',
    tag: 'clients',
    summary: 'Record what the client said about offers and follow-up messages',
    access: 'staff',
    params: one,
    body: () => obj({ granted: z.boolean(), how: z.enum(['in_person', 'phone', 'message']) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      return {
        body: { ok: true },
        write: [
          ...consentWrites(ctx, c.id, null, [{ purpose: 'marketing', granted: body.granted, document: `marketing:1\nrecorded by staff: ${body.how}` }]),
          ...(body.granted ? [] : [stopWaiting(c.id, 'opted_out')]),
        ],
        audit: { action: body.granted ? 'consent.grant' : 'consent.withdraw', target: c.id, branchId: params.branchId, detail: { purpose: 'marketing', how: body.how } },
      };
    },
  });
}

/** Number of records that moved, per kind, from the stored list of identifiers. */
export function moved(stored: string): Record<string, number> {
  const all = JSON.parse(stored) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(all)
      .map(([k, v]) => [k, Array.isArray(v) ? v.length : v ? 1 : 0] as const)
      .filter(([, n]) => n > 0),
  );
}
