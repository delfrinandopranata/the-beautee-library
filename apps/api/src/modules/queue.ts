import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, insert, json, sql } from '../core/db.ts';
import { conflict, invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, lazy, obj, read, required, text, write } from '../core/router.ts';
import { clientHere } from './accounts.ts';
import { consentWrites, newClient } from './booking.ts';
import { type BranchRow, currentPolicy, featureOn, getBranch } from './branches.ts';
import { publishedServices } from './catalog.ts';
import {
  confirmWrites,
  history,
  holdWrites,
  loadSnapshot,
  occupy,
  type PricedItem,
  placeAt,
  placeIn,
  priceItem,
  priceSelections,
  type Selection,
  type Snapshot,
  selections,
} from './engine.ts';
import { newLink, visitEvent } from './visits.ts';

interface Ticket {
  id: string;
  branch_id: string;
  date: string;
  number: number;
  visit_id: string | null;
  name: string;
  phone: string;
  selections: string;
  state: 'waiting' | 'called' | 'served' | 'left';
  estimate_at: number | null;
  created_at: number;
}

/** Planning further ahead than this says little about a real wait, and costs time on every refresh. */
const PLANNED = 8;
const LOOK_AHEAD = 6 * 3600;

const minute = (at: number) => Math.floor(at / 60) * 60;

/**
 * When each waiting guest could start, in queue order: confirmed bookings keep their time and every
 * guest is planned around the guests before them. Null means it cannot be worked out, or not today.
 */
async function estimates(ctx: Ctx, b: BranchRow, tickets: readonly Ticket[], snap: Snapshot): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const open = tickets.slice(0, PLANNED).map((t) => ({ t, list: json<Selection[]>(t.selections, []) }));
  const versions = open.some((x) => x.list.length) ? await publishedServices(ctx, b.id, [...new Set(open.flatMap((x) => x.list.map((s) => s.serviceId)))]) : [];
  const from = minute(ctx.now);
  for (const { t, list } of open) {
    let items: PricedItem[] = [];
    try {
      items = list.map((s) => {
        const v = versions.find((x) => x.service_id === s.serviceId);
        if (!v) throw invalid('service_unavailable');
        return priceItem(v, s);
      });
    } catch {
      items = [];
    }
    if (!items.length) {
      out.set(t.id, null);
      continue;
    }
    const step = 10 * 60;
    let found: number | null = null;
    for (let at = from; at < from + LOOK_AHEAD; at += step) {
      const p = placeIn(b, items, at, snap);
      if (!p) continue;
      occupy(snap, p);
      found = at;
      break;
    }
    out.set(t.id, found);
  }
  return out;
}

/** People and places that are free this minute. */
function freeNow(ctx: Ctx, snap: Snapshot) {
  const free = (kind: 'person' | 'unit') => {
    const list = snap.resources.filter((r) => (kind === 'person') === (r.kind === 'person') && (kind === 'person' || ['chair', 'room', 'station'].includes(r.kind)));
    const working = list.filter((r) => r.windows.some((w) => w.start <= ctx.now && ctx.now < w.end));
    return { working: working.length, free: working.filter((r) => !r.busy.some((x) => x.start <= ctx.now && ctx.now < x.end)).length };
  };
  return { people: free('person'), places: free('unit') };
}

const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));

export function queueRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/queue',
    tag: 'queue',
    summary: 'Walk-in guests of today with an expected start for each, and who is free now',
    access: 'staff',
    params: branch,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const date = toLocal(ctx.now, b.time_zone).date;
      const [tickets, snap] = await Promise.all([
        ctx.db.all<Ticket>(sql`SELECT * FROM queue_tickets WHERE branch_id = ${b.id} AND date = ${date} AND state IN ('waiting','called') ORDER BY number LIMIT 100`),
        loadSnapshot(ctx, b, date, date),
      ]);
      const capacity = freeNow(ctx, snap);
      const when = await estimates(ctx, b, tickets, snap);
      const names = new Map(
        (await publishedServices(ctx, b.id, [...new Set(tickets.flatMap((t) => json<Selection[]>(t.selections, []).map((s) => s.serviceId)))])).map((v) => [
          v.service_id,
          { id: v.name_id, en: v.name_en },
        ]),
      );
      return {
        asOf: ctx.now,
        timeZone: b.time_zone,
        capacity,
        tickets: tickets.map((t) => ({
          id: t.id,
          number: t.number,
          name: t.name,
          // To find the client this guest already is. Only for those who may look up clients.
          phone: can(ctx, 'clients.read', b.id) ? t.phone : '',
          state: t.state,
          at: t.created_at,
          services: json<Selection[]>(t.selections, []).flatMap((s) => names.get(s.serviceId) ?? []),
          selections: json<Selection[]>(t.selections, []),
          estimate: t.estimate_at ?? when.get(t.id) ?? null,
          byHand: t.estimate_at !== null,
        })),
      };
    },
  });

  read(app, {
    path: '/v1/queue/:slug',
    tag: 'queue',
    summary: 'The waiting-room board: numbers and expected times only, never names or services',
    access: 'public',
    anonymous: true,
    params: () => z.object({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/) }),
    handler: async (ctx, { params }) => {
      const b = await ctx.db.one<BranchRow>(sql`SELECT * FROM branches WHERE slug = ${params.slug} AND status = 'open'`);
      if (!b || !(await featureOn(ctx, b.id, 'walk_ins'))) throw notFound();
      const date = toLocal(ctx.now, b.time_zone).date;
      const tickets = await ctx.db.all<Ticket>(
        sql`SELECT * FROM queue_tickets WHERE branch_id = ${b.id} AND date = ${date} AND state IN ('waiting','called') ORDER BY number LIMIT 100`,
      );
      const when = tickets.length ? await estimates(ctx, b, tickets, await loadSnapshot(ctx, b, date, date)) : new Map<string, number | null>();
      return {
        branch: b.name,
        timeZone: b.time_zone,
        asOf: ctx.now,
        called: tickets.filter((t) => t.state === 'called').map((t) => t.number),
        waiting: tickets.filter((t) => t.state === 'waiting').map((t) => ({ number: t.number, estimate: t.estimate_at ?? when.get(t.id) ?? null })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/queue',
    tag: 'queue',
    summary: 'Give a walk-in guest a number. A number never moves ahead of a booking',
    access: 'staff',
    params: branch,
    body: () => obj({ name: required(80), phone: text(20).default(''), selections: selections().or(z.array(z.never()).length(0)) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      if (!(await featureOn(ctx, b.id, 'walk_ins'))) throw conflict('walk_ins_off');
      if (body.selections.length) await priceSelections(ctx, b.id, body.selections);
      const date = toLocal(ctx.now, b.time_zone).date;
      const last = await ctx.db.one<{ n: number | null }>(sql`SELECT MAX(number) AS n FROM queue_tickets WHERE branch_id = ${b.id} AND date = ${date}`);
      const number = (last?.n ?? 0) + 1;
      const ticketId = newId('que');
      return {
        status: 201,
        body: { id: ticketId, number },
        write: [
          // Two desks adding at once would pick the same number, so the second one asks again.
          guard('try_again', sql`COALESCE((SELECT MAX(number) FROM queue_tickets WHERE branch_id = ${b.id} AND date = ${date}), 0) = ${number - 1}`),
          insert('queue_tickets', {
            id: ticketId,
            branch_id: b.id,
            date,
            number,
            name: body.name,
            phone: body.phone,
            selections: JSON.stringify(body.selections),
            created_at: ctx.now,
          }),
        ],
        audit: { action: 'queue.add', target: ticketId, branchId: b.id, detail: { number } },
      };
    },
  });

  const ticket = async (ctx: Ctx, branchId: string, ticketId: string): Promise<Ticket> => {
    need(ctx, 'visits.write', branchId);
    const t = await ctx.db.one<Ticket>(sql`SELECT * FROM queue_tickets WHERE id = ${ticketId} AND branch_id = ${branchId}`);
    if (!t) throw notFound();
    return t;
  };
  const inLine = (t: Ticket) => guard('ticket_closed', sql`(SELECT state FROM queue_tickets WHERE id = ${t.id}) IN ('waiting','called')`);

  write(app, {
    path: '/v1/branches/:branchId/queue/:id/call',
    tag: 'queue',
    summary: 'Call a guest. Calling someone before an earlier guest needs a reason',
    access: 'staff',
    params: one,
    body: () => obj({ skipReason: z.enum(['', 'away', 'no_capacity']).default('') }),
    handler: async (ctx, { params, body }) => {
      const t = await ticket(ctx, params.branchId, params.id);
      return {
        body: { state: 'called', number: t.number },
        write: [
          guard('ticket_closed', sql`(SELECT state FROM queue_tickets WHERE id = ${t.id}) = 'waiting'`),
          ...(body.skipReason
            ? []
            : [
                guard(
                  'earlier_waiting',
                  sql`NOT EXISTS (SELECT 1 FROM queue_tickets WHERE branch_id = ${t.branch_id} AND date = ${t.date} AND number < ${t.number} AND state = 'waiting')`,
                ),
              ]),
          sql`UPDATE queue_tickets SET state = 'called' WHERE id = ${t.id}`,
        ],
        audit: { action: 'queue.call', target: t.id, branchId: t.branch_id, detail: { number: t.number, skipped: body.skipReason } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/queue/:id/return',
    tag: 'queue',
    summary: 'Put a called guest who did not come forward back in line',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      const t = await ticket(ctx, params.branchId, params.id);
      return {
        body: { state: 'waiting' },
        write: [guard('ticket_closed', sql`(SELECT state FROM queue_tickets WHERE id = ${t.id}) = 'called'`), sql`UPDATE queue_tickets SET state = 'waiting' WHERE id = ${t.id}`],
        audit: { action: 'queue.return', target: t.id, branchId: t.branch_id, detail: { number: t.number } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/queue/:id/leave',
    tag: 'queue',
    summary: 'Record that a guest left without a visit',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      const t = await ticket(ctx, params.branchId, params.id);
      return {
        body: { state: 'left' },
        write: [inLine(t), sql`UPDATE queue_tickets SET state = 'left' WHERE id = ${t.id}`],
        audit: { action: 'queue.leave', target: t.id, branchId: t.branch_id, detail: { number: t.number } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/queue/:id/estimate',
    tag: 'queue',
    summary: 'Set the expected time by hand, or go back to the calculated one',
    access: 'staff',
    params: one,
    body: () => obj({ at: instant.nullable() }),
    handler: async (ctx, { params, body }) => {
      const t = await ticket(ctx, params.branchId, params.id);
      if (body.at !== null && (body.at < ctx.now - 300 || body.at > ctx.now + 86_400)) throw invalid('date_past');
      return {
        body: { ok: true },
        write: [inLine(t), sql`UPDATE queue_tickets SET estimate_at = ${body.at} WHERE id = ${t.id}`],
        audit: { action: 'queue.estimate', target: t.id, branchId: t.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/queue/:id/start',
    tag: 'queue',
    summary: 'Seat a guest now. The chair and the person are reserved exactly like a booking, so two desks cannot give out the same one',
    access: 'staff',
    params: one,
    body: () => obj({ selections: selections(), clientId: id.nullable().default(null), phone: text(20).default(''), termsExplained: z.literal(true) }),
    handler: async (ctx, { params, body }) => {
      const t = await ticket(ctx, params.branchId, params.id);
      if (!['waiting', 'called'].includes(t.state)) throw conflict('ticket_closed');
      const b = await getBranch(ctx, t.branch_id);
      const [items, policy] = await Promise.all([priceSelections(ctx, b.id, body.selections), currentPolicy(ctx, b.id)]);
      const { placement, rev } = await placeAt(ctx, b, items, minute(ctx.now), { ignoreLead: true });
      if (body.clientId) await clientHere(ctx, b.id, body.clientId);
      const phone = body.phone || t.phone;
      const fresh = body.clientId ? null : newClient({ name: t.name, phone, email: '', preference: phone ? 'whatsapp' : 'none' }, 'walk_in', ctx.locale);
      const clientId = body.clientId ?? fresh?.id ?? '';
      const hold = holdWrites(ctx, {
        branch: b,
        items,
        placement,
        rev,
        source: 'walk_in',
        holder: ctx.actor.id,
        holdSeconds: 60,
        policyId: policy?.id ?? null,
        depositRequired: 0,
        clientId,
      });
      const link = await newLink(ctx, { id: hold.id, ends: placement.end }, false);
      return {
        status: 201,
        secret: true,
        body: { visitId: hold.id, code: hold.code, starts: placement.start, ends: placement.end, token: link.token },
        write: [
          inLine(t),
          ...(fresh ? [fresh.write] : []),
          ...hold.write,
          ...confirmWrites(ctx, hold.id, 1),
          // The guest is standing at the desk, so the visit starts checked in.
          sql`UPDATE visits SET state = 'arrived', arrived_at = ${ctx.now}, version = version + 1 WHERE id = ${hold.id}`,
          history(ctx, hold.id, 'arrived'),
          sql`UPDATE queue_tickets SET state = 'served', visit_id = ${hold.id} WHERE id = ${t.id}`,
          ...(policy ? consentWrites(ctx, clientId, hold.id, [{ purpose: 'terms', granted: true, document: `policy:${policy.id}\nexplained at the desk` }]) : []),
          ...link.write,
        ],
        events: [visitEvent('visit.confirmed', { id: hold.id, branch_id: b.id }, 2), visitEvent('visit.arrived', { id: hold.id, branch_id: b.id }, 3)],
        replan: true,
        audit: { action: 'queue.start', target: t.id, branchId: b.id, detail: { number: t.number, visitId: hold.id } },
      };
    },
  });
}
