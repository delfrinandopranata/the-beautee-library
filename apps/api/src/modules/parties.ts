import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../core/auth.ts';
import { type Ctx, need } from '../core/context.ts';
import { newId, randomToken, sha256 } from '../core/crypto.ts';
import { insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, lazy, obj, read, required, write } from '../core/router.ts';
import { contact } from './booking.ts';
import { type BranchRow, currentPolicy, getBranch } from './branches.ts';
import { publishedServices } from './catalog.ts';
import {
  assertDate,
  loadSnapshot,
  manyVisits,
  occupy,
  type PlannedVisit,
  type PricedItem,
  placeIn,
  priceItem,
  type Selection,
  type Snapshot,
  selections,
  startsOn,
} from './engine.ts';
import { newLink, visitEvent } from './visits.ts';

const MAX_MEMBERS = 8;
const member = lazy(() => ({ selections: selections(), start: instant }));

interface Planned {
  ok: boolean;
  start: number;
  end: number | null;
  total: number;
  totalMax: number;
  staff: (string | null)[];
  others: number[];
}

/**
 * Plan guests one after another in the same snapshot, so two guests never count on the same chair.
 * All of them must come on one day.
 */
async function planParty(ctx: Ctx, b: BranchRow, members: readonly { selections: Selection[]; start: number }[]) {
  const dates = new Set(members.map((m) => toLocal(m.start, b.time_zone).date));
  const [date] = dates;
  if (!date || dates.size > 1) throw invalid('party_one_day');
  assertDate(ctx, b, date);
  const [versions, snap] = await Promise.all([
    publishedServices(ctx, b.id, [...new Set(members.flatMap((m) => m.selections.map((s) => s.serviceId)))]),
    loadSnapshot(ctx, b, date, date),
  ]);
  const priced = members.map((m) =>
    m.selections.map((s): PricedItem => {
      const v = versions.find((x) => x.service_id === s.serviceId);
      if (!v) throw invalid('service_unavailable', { serviceId: s.serviceId });
      return priceItem(v, s);
    }),
  );
  const visits: (PlannedVisit['placement'] | null)[] = members.map(() => null);
  const working: Snapshot = { ...snap };
  // Guests who asked for someone go first, so a guest who takes anyone never gets that person.
  const asked = (m: { selections: Selection[] }) => m.selections.some((s) => s.staffId);
  const order = members.map((m, i) => ({ m, i }));
  for (const { m, i } of [...order.filter((x) => asked(x.m)), ...order.filter((x) => !asked(x.m))]) {
    const p = m.start >= ctx.now - 300 ? placeIn(b, priced[i] ?? [], m.start, working) : null;
    if (p) occupy(working, p);
    visits[i] = p;
  }
  const rows = members.map((m, i): Planned => {
    const items = priced[i] ?? [];
    const p = visits[i];
    const others = p
      ? []
      : startsOn(ctx, b, items, date, working, { ignoreLead: true })
          .map((x) => x.start)
          .sort((x, y) => Math.abs(x - m.start) - Math.abs(y - m.start))
          .slice(0, 4)
          .sort((x, y) => x - y);
    return {
      ok: Boolean(p),
      start: m.start,
      end: p?.end ?? null,
      total: items.reduce((a, x) => a + x.price, 0),
      totalMax: items.reduce((a, x) => a + x.priceMax, 0),
      staff: p?.items.map((x) => x.person) ?? [],
      others,
    };
  });
  return { rows, priced, visits, rev: snap.rev };
}

const branch = lazy(() => z.object({ branchId: id }));

export function partyRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/parties/preview',
    post: true,
    tag: 'parties',
    summary: 'Plan a group: who fits at which time, and what each visit costs',
    access: 'staff',
    params: branch,
    body: () => obj({ members: z.array(obj(member())).min(2).max(MAX_MEMBERS) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const { rows } = await planParty(ctx, b, body.members);
      const names = new Map(
        (
          await ctx.db.all<{ id: string; name: string }>(
            sql`SELECT id, name FROM staff WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...new Set(rows.flatMap((r) => r.staff).filter((s) => s !== null))])}))`,
          )
        ).map((s) => [s.id, s.name]),
      );
      return { timeZone: b.time_zone, members: rows.map((r) => ({ ...r, staff: r.staff.map((s) => names.get(s ?? '') ?? null) })) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/parties',
    tag: 'parties',
    summary: 'Book a group. Everyone is booked or nobody is, unless a smaller group was agreed first',
    access: 'staff',
    params: branch,
    body: () =>
      obj({
        name: required(80),
        members: z
          .array(obj({ ...member(), clientId: id.nullable().default(null), contact: contact().nullable().default(null) }))
          .min(2)
          .max(MAX_MEMBERS),
        /** Position of the member who pays for everyone. Null means each pays their own. */
        payer: z.number().int().min(0).nullable(),
        allowPartial: z.boolean(),
        termsExplained: z.literal(true),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      if (body.members.some((m) => !m.clientId && !m.contact)) throw invalid('contact_required');
      if (body.payer !== null && !body.members[body.payer]) throw invalid();
      const known = body.members.flatMap((m) => (m.clientId ? [m.clientId] : []));
      if (new Set(known).size !== known.length) throw invalid('party_repeated');
      const b = await getBranch(ctx, params.branchId);
      const [planned, policy, found] = await Promise.all([
        planParty(ctx, b, body.members),
        currentPolicy(ctx, b.id),
        ctx.db.all<{ id: string }>(
          sql`SELECT id FROM clients WHERE id IN (SELECT value FROM json_each(${JSON.stringify(known)})) AND merged_into IS NULL AND anonymized_at IS NULL`,
        ),
      ]);
      if (found.length !== known.length) throw invalid('client_not_found');
      const left = planned.rows.flatMap((r, i) => (r.ok ? [] : [i]));
      if (left.length && !body.allowPartial) throw conflict('party_conflict', { members: planned.rows });
      if (body.members.length - left.length < 1) throw conflict('party_conflict', { members: planned.rows });
      const partyId = newId('pty');
      // Every guest has a record of their own, so nobody reads another guest's details.
      const people = body.members.map((m, i) => ({ i, id: m.clientId ?? newId('cli'), contact: m.clientId ? null : m.contact }));
      const payer = body.payer === null ? null : (people[body.payer]?.id ?? null);
      const come = people.filter((p) => !left.includes(p.i));
      const stored = people.filter((p) => p.contact && (come.includes(p) || p.id === payer));
      const many = manyVisits(
        ctx,
        b,
        planned.rev,
        policy?.id ?? null,
        come.map((p): PlannedVisit => ({ items: planned.priced[p.i] ?? [], placement: planned.visits[p.i] as PlannedVisit['placement'], clientId: p.id, partyId })),
      );
      const token = randomToken();
      const last = Math.max(...many.visits.map((v) => v.ends));
      const links = await Promise.all(many.visits.map((v) => newLink(ctx, v, false)));
      const linkRows: Statement[] = links.flatMap((l) => l.write);
      return {
        status: 201,
        secret: true,
        body: { partyId, token, visits: many.visits.map((v, n) => ({ ...v, member: come[n]?.i ?? 0, token: links[n]?.token ?? '' })), left },
        write: [
          ...insertMany(
            'clients',
            ['id', 'name', 'phone', 'email', 'contact', 'locale', 'source'],
            stored.map((p) => [p.id, p.contact?.name ?? '', p.contact?.phone ?? '', p.contact?.email ?? '', p.contact?.preference ?? 'none', ctx.locale, 'reception']),
          ),
          insert('parties', {
            id: partyId,
            branch_id: b.id,
            name: body.name,
            payer_client_id: payer,
            allow_partial: body.allowPartial ? 1 : 0,
            created_by: ctx.actor.id,
            created_at: ctx.now,
          }),
          ...many.write,
          ...(policy
            ? insertMany(
                'consents',
                ['id', 'client_id', 'visit_id', 'purpose', 'granted', 'document', 'locale', 'actor', 'origin_client_id', 'at'],
                come.map((p, n) => [
                  newId('con'),
                  p.id,
                  many.visits[n]?.id ?? null,
                  'terms',
                  1,
                  `policy:${policy.id}\nexplained at the desk`,
                  ctx.locale,
                  ctx.actor.id,
                  p.id,
                  ctx.now,
                ]),
              )
            : []),
          ...linkRows,
          insert('guest_links', { id: newId('lnk'), token_hash: await sha256(token), purpose: 'party', party_id: partyId, expires_at: last + 30 * 86_400 }),
        ],
        events: many.visits.map((v) => visitEvent('visit.confirmed', { id: v.id, branch_id: b.id }, 2)),
        replan: true,
        audit: { action: 'party.create', target: partyId, branchId: b.id, detail: { visits: many.visits.length, left: left.length } },
      };
    },
  });

  /** Times, services and charges only. Notes, contact details, forms and photos of a guest stay with that guest. */
  const partyView = async (ctx: Ctx, partyId: string, branchId: string | null) => {
    const p = await ctx.db.one<{ id: string; name: string; payer: string | null; payer_client_id: string | null; branch: string; zone: string; address: string }>(sql`
      SELECT p.id, p.name, p.payer_client_id, c.name AS payer, b.name AS branch, b.time_zone AS zone, b.address FROM parties p JOIN branches b ON b.id = p.branch_id LEFT JOIN clients c ON c.id = p.payer_client_id
      WHERE p.id = ${partyId} AND (${branchId} IS NULL OR p.branch_id = ${branchId})`);
    if (!p) throw notFound();
    const visits = await ctx.db.all<{ id: string; code: string; state: string; starts: number; ends: number; total: number; totalMax: number; guest: string; items: string }>(sql`
      SELECT v.id, v.code, v.state, v.starts, v.ends, v.quote_total AS total, v.quote_max AS totalMax, c.name AS guest,
        (SELECT json_group_array(json_object('title', json_object('id', i.title_id, 'en', i.title_en), 'staff', s.name, 'starts', i.starts))
          FROM (SELECT * FROM visit_items WHERE visit_id = v.id ORDER BY seq) i LEFT JOIN staff s ON s.id = i.staff_id) AS items
      FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.party_id = ${p.id} ORDER BY v.starts, v.rowid LIMIT 20`);
    const live = visits.filter((v) => !['cancelled', 'no_show', 'expired'].includes(v.state));
    return {
      id: p.id,
      name: p.name,
      payer: p.payer,
      branch: p.branch,
      address: p.address,
      timeZone: p.zone,
      visits: visits.map(({ id: visitId, ...v }) => ({ ...v, items: json(v.items, []), ...(branchId ? { id: visitId } : {}) })),
      total: live.reduce((a, v) => a + v.total, 0),
      totalMax: live.reduce((a, v) => a + v.totalMax, 0),
    };
  };

  read(app, {
    path: '/v1/branches/:branchId/parties/:id',
    tag: 'parties',
    summary: 'A group with each guest’s time and charge',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    handler: (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      return partyView(ctx, params.id, params.branchId);
    },
  });

  read(app, {
    path: '/v1/party-link',
    tag: 'parties',
    summary: 'The group plan for its coordinator, opened with a private link',
    access: 'guest',
    handler: async (ctx) => {
      await throttle(ctx, 'link', ctx.ip, 120, 900);
      const token = ctx.req.headers.get('X-Visit-Token') ?? '';
      const link = await ctx.db.one<{ party_id: string }>(
        sql`SELECT party_id FROM guest_links WHERE token_hash = ${await sha256(token)} AND purpose = 'party' AND revoked_at IS NULL AND expires_at > ${ctx.now}`,
      );
      if (!link) throw new ApiError(404, 'link_invalid');
      return partyView(ctx, link.party_id, null);
    },
  });
}
