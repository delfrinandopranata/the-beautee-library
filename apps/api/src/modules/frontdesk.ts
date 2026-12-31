import { dayBounds, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../core/context.ts';
import { guard, json, sql } from '../core/db.ts';
import { notFound } from '../core/errors.ts';
import { type App, id, lazy, obj, read, required, write } from '../core/router.ts';
import { clientHere, knownClients } from './accounts.ts';
import { getBranch } from './branches.ts';
import { deskReadiness, readinessFor } from './care/readiness.ts';
import { publicService, publishedServices } from './catalog.ts';
import { getVisit, newLink } from './visits.ts';

const params = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));

interface Found {
  id: string;
  name: string;
  phone: string;
  account: number;
  visits: number;
  lastVisit: number | null;
}

interface Row {
  id: string;
  starts: number;
  items: string;
}

/** 0812…, 62812… and +62 812… are the same number, and so are 012… and +60 12…. */
export function phoneForms(q: string): string[] {
  const digits = q.replace(/\D/g, '');
  if (digits.length < 8) return [];
  const own = digits.replace(/^(0|62|60)/, '');
  return [...new Set([digits, own, `0${own}`, `62${own}`, `60${own}`])];
}

export function frontDeskRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/desk/services',
    tag: 'desk',
    summary: 'Bookable services with options, and who can do each of them today',
    access: 'staff',
    params,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'visits.read', p.branchId);
      const b = await getBranch(ctx, p.branchId);
      const today = toLocal(ctx.now, b.time_zone).date;
      const [services, rest] = await Promise.all([
        publishedServices(ctx, b.id),
        ctx.db.many([
          sql`SELECT id, name_id, name_en FROM categories ORDER BY sort, name_id`,
          sql`SELECT st.id, st.name, (SELECT json_group_array(service_id) FROM staff_skills k WHERE k.staff_id = st.id AND +k.branch_id = ${b.id} AND k.valid_from <= ${today} AND (k.valid_to IS NULL OR k.valid_to >= ${today})) AS services
              FROM staff st JOIN assignments a ON a.resource_id = st.id AND a.branch_id = ${b.id} AND a.active = 1 WHERE st.status = 'active' ORDER BY st.name`,
        ]),
      ]);
      const [categories, people] = rest as [{ id: string; name_id: string; name_en: string }[], { id: string; name: string; services: string }[]];
      return {
        categories: categories.filter((c) => services.some((s) => s.category_id === c.id)).map((c) => ({ id: c.id, name: { id: c.name_id, en: c.name_en } })),
        services: services.map(publicService),
        people: people.map((s) => ({ id: s.id, name: s.name, services: json<string[]>(s.services, []) })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/desk/find',
    post: true,
    tag: 'desk',
    summary: 'Find a client by name or full phone number, or a visit by its booking code',
    access: 'staff',
    params,
    body: () => obj({ q: required(80) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'clients.read', p.branchId);
      need(ctx, 'visits.read', p.branchId);
      const q = body.q.trim();
      const code = q.toUpperCase().replace(/\s/g, '');
      const visits = /^[A-Z2-9]{6}$/.test(code)
        ? await ctx.db.all(
            sql`SELECT v.id, v.code, v.state, v.starts, v.ends, c.name AS client FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.branch_id = ${p.branchId} AND v.code = ${code}`,
          )
        : [];
      const columns = `c.id, c.name, c.phone, c.user_id IS NOT NULL AS account, (SELECT COUNT(*) FROM visits WHERE client_id = c.id AND branch_id = ?1) AS visits,
        (SELECT MAX(starts) FROM visits WHERE client_id = c.id AND branch_id = ?1 AND state = 'completed') AS lastVisit`;
      const live = 'c.merged_into IS NULL AND c.anonymized_at IS NULL';
      const known = '(EXISTS (SELECT 1 FROM visits WHERE client_id = c.id AND branch_id = ?1) OR EXISTS (SELECT 1 FROM client_outlets WHERE client_id = c.id AND branch_id = ?1))';
      const forms = phoneForms(q);
      const find = (where: string, ...args: string[]): Promise<Found[]> =>
        ctx.db.all<Found>({ sql: `SELECT ${columns} FROM clients c WHERE ${live} AND ${where} ORDER BY visits DESC, c.name LIMIT 10`, args: [p.branchId, ...args] });
      let clients: Found[] = [];
      if (forms.length) {
        // A full number is proof enough that the desk is talking to this person, whichever outlet they visited.
        clients = await find(`replace(replace(replace(c.phone, ' ', ''), '-', ''), '+', '') IN (SELECT value FROM json_each(?2))`, JSON.stringify(forms));
      } else if (q.length >= 2 && !/^\d+$/.test(q)) {
        const like = q.replace(/[\\%_]/g, '\\$&');
        clients = await find(`${known} AND c.name >= ?2 COLLATE NOCASE AND c.name < ?3 COLLATE NOCASE`, q, `${q}\u{10ffff}`);
        // Only when nobody's name starts this way is the whole list read.
        if (clients.length === 0 && q.length >= 3) clients = await find(`${known} AND c.name LIKE ?2 ESCAPE '\\'`, `%${like}%`);
      }
      // Someone found by their number alone may be a client of another outlet. The desk welcomes them here before using the record.
      const here = clients.length
        ? new Set(
            (
              await knownClients(
                ctx,
                p.branchId,
                clients.map((c) => c.id),
              )
            ).map((c) => c.id),
          )
        : new Set();
      return { visits, clients: clients.map((c) => ({ ...c, account: c.account === 1, here: here.has(c.id) })) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/desk/clients/:id/welcome',
    tag: 'desk',
    summary: 'Use the record of a client of another outlet, after they gave their full phone number. Who did this is recorded',
    access: 'staff',
    params: one,
    body: () => obj({ phone: required(30) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'clients.read', p.branchId);
      need(ctx, 'visits.write', p.branchId);
      const forms = JSON.stringify(phoneForms(body.phone));
      const known = sql`EXISTS (SELECT 1 FROM clients c WHERE c.id = ${p.id} AND c.merged_into IS NULL AND c.anonymized_at IS NULL
        AND replace(replace(replace(c.phone, ' ', ''), '-', ''), '+', '') IN (SELECT value FROM json_each(${forms})))`;
      // An unknown id and a wrong number answer the same.
      if (!(await ctx.db.one({ sql: `SELECT 1 WHERE ${known.sql}`, args: known.args }))) throw notFound();
      return {
        body: { ok: true },
        write: [
          guard('client_not_found', known),
          sql`INSERT INTO client_outlets (client_id, branch_id, how, actor, at) VALUES (${p.id}, ${p.branchId}, 'phone', ${ctx.actor.id}, ${ctx.now}) ON CONFLICT DO NOTHING`,
        ],
        audit: { action: 'client.welcome', target: p.id, branchId: p.branchId, detail: { how: 'phone' } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/desk/clients/:id/visits',
    tag: 'desk',
    summary: 'What a client already has booked here, and what was done last time, to book from',
    access: 'staff',
    params: one,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'clients.read', p.branchId);
      need(ctx, 'visits.read', p.branchId);
      const { locale } = await clientHere(ctx, p.branchId, p.id);
      const items = `(SELECT json_group_array(json_object('serviceId', x.service_id, 'title', json_object('id', x.title_id, 'en', x.title_en), 'staffId', x.staff_id, 'staff', x.name, 'optionIds', json(x.options)))
        FROM (SELECT i.*, s.name FROM visit_items i LEFT JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id ORDER BY i.seq) x) AS items`;
      const [next, last] = (await ctx.db.many([
        {
          sql: `SELECT v.id, v.starts, ${items} FROM visits v WHERE v.client_id = ?1 AND v.starts > ?2 AND v.branch_id = ?3 AND v.state = 'confirmed' ORDER BY v.starts LIMIT 4`,
          args: [p.id, ctx.now - 3600, p.branchId],
        },
        {
          sql: `SELECT v.id, v.starts, ${items} FROM visits v WHERE v.client_id = ?1 AND v.branch_id = ?2 AND v.state = 'completed' ORDER BY v.starts DESC LIMIT 1`,
          args: [p.id, p.branchId],
        },
      ])) as [Row[], Row[]];
      const shown = (v: Row) => ({ ...v, items: json(v.items, []) });
      return { locale, next: next.map(shown), last: last[0] ? shown(last[0]) : null };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/link',
    tag: 'desk',
    summary: 'Make a private link for the client of a visit. Replacing it stops every earlier link',
    access: 'staff',
    params: one,
    body: () => obj({ replace: z.boolean().default(false) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'visits.write', p.branchId);
      const v = await getVisit(ctx, p.id, p.branchId);
      const link = await newLink(ctx, v, body.replace);
      return {
        status: 201,
        secret: true,
        body: { token: link.token },
        write: link.write,
        audit: { action: 'visit.link', target: v.id, branchId: v.branch_id, detail: { replace: body.replace } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/arrivals',
    tag: 'desk',
    summary: 'Who is expected, waiting and being served today',
    access: 'staff',
    params,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'visits.read', p.branchId);
      const b = await getBranch(ctx, p.branchId);
      const today = dayBounds(toLocal(ctx.now, b.time_zone).date, b.time_zone);
      const rows = await ctx.db.all<{ id: string; client_id: string | null; first: number }>(sql`
        SELECT v.id, v.client_id, v.code, v.state, v.starts, v.ends, v.arrived_at AS arrivedAt, CASE WHEN v.state = 'confirmed' THEN v.expected_at END AS expectedAt, v.version, c.name AS client,
          -- At any outlet, as far as the app knows.
          v.client_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM visits p WHERE p.client_id = v.client_id AND p.starts < v.starts AND p.state = 'completed') AS first,
          (SELECT title_id FROM visit_items WHERE visit_id = v.id ORDER BY seq LIMIT 1) AS titleId, (SELECT title_en FROM visit_items WHERE visit_id = v.id ORDER BY seq LIMIT 1) AS titleEn,
          (SELECT group_concat(DISTINCT s.name) FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id) AS staff
        FROM visits v LEFT JOIN clients c ON c.id = v.client_id
        WHERE v.branch_id = ${b.id} AND v.starts >= ${today.start} AND v.starts < ${today.end} AND v.state IN ('confirmed','arrived','in_service') ORDER BY v.starts LIMIT 200`);
      const ready = rows.length ? await readinessFor(ctx, rows) : new Map();
      return { asOf: ctx.now, visits: rows.map(({ client_id: _, first, ...v }) => ({ ...v, first: Boolean(first), readiness: deskReadiness(ready.get(v.id)) })) };
    },
  });
}
