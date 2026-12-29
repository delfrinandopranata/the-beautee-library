import { CANCEL_WHY, cancelOutcome, dayBounds, FOUND_BY, type FoundBy, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../core/auth.ts';
import { type Ctx, can, need } from '../core/context.ts';
import { newId, seal, sha256, unseal } from '../core/crypto.ts';
import { guard, insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, invalid } from '../core/errors.ts';
import { type App, id, instant, lazy, localDate, obj, read, required, text, version, write } from '../core/router.ts';
import { clientHere } from './accounts.ts';
import { type BranchRow, currentPolicy, featureOn, getBranch, intakeOpen } from './branches.ts';
import { deskReadiness, readiness } from './care/readiness.ts';
import {
  assertOffered,
  assertShown,
  confirmWrites,
  holdWrites,
  nextDates,
  type PricedItem,
  placeAt,
  priceSelections,
  type Selection,
  searchDay,
  selections,
  shownPrice,
} from './engine.ts';
import { reserveWrites } from './finance/prepaid.ts';
import { termsFor } from './finance/prepaid-rules.ts';
import { keptFor } from './operations/found.ts';
import {
  agreedItems,
  clientView,
  clientVisit,
  closeVisit,
  depositClaim,
  depositHeld,
  freedHolds,
  getItems,
  getVisit,
  lostFee,
  movedFee,
  moveVisit,
  neverPaid,
  newLink,
  noClaim,
  sayComing,
  sayLate,
  type VisitRow,
  visitEvent,
} from './visits.ts';

interface Quote {
  b: string;
  s: Selection[];
  v: string[];
  t: number;
  m: number;
  p: string | null;
  d: number;
  x: number;
}
const QUOTE_SECONDS = 1800;
/** Staff check transfers by hand, so a visit waiting for a deposit is held longer than a normal one. */
export const DEPOSIT_HOLD_SECONDS = 1800;
const MAX_HOLDS = 2;

export function quoteView(items: readonly PricedItem[]) {
  return {
    total: items.reduce((a, i) => a + i.price, 0),
    totalMax: items.reduce((a, i) => a + i.priceMax, 0),
    priceState: items.every((i) => i.version.price_type === 'fixed') ? ('agreed' as const) : ('estimate' as const),
    minutes: items.reduce((a, i) => a + i.minutes, 0),
    lines: items.map((i) => ({
      serviceId: i.version.service_id,
      title: { id: i.version.name_id, en: i.version.name_en },
      price: i.price,
      priceMax: i.priceMax,
      priceType: i.version.price_type,
      minutes: i.minutes,
      options: i.version.options.filter((o) => i.selection.optionIds.includes(o.id)).map((o) => ({ id: o.nameId, en: o.nameEn })),
    })),
  };
}

export const contact = lazy(() =>
  obj({
    name: required(80),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[\d\s-]{8,20}$/),
    email: z.union([z.literal(''), z.email().max(120)]).default(''),
    preference: z.enum(['whatsapp', 'phone', 'email', 'inbox', 'none']).default('whatsapp'),
  }),
);

/** Guests always get a fresh record. A matching phone or name is never treated as proof of identity. */
export function newClient(c: z.output<ReturnType<typeof contact>>, source: string, locale: 'id' | 'en', foundBy: FoundBy | null = null): { id: string; write: Statement } {
  const clientId = newId('cli');
  return { id: clientId, write: insert('clients', { id: clientId, name: c.name, phone: c.phone, email: c.email, contact: c.preference, locale, source, found_by: foundBy }) };
}

export function consentWrites(ctx: Ctx, clientId: string, visitId: string | null, rows: { purpose: string; granted: boolean; document: string }[]): Statement[] {
  return insertMany(
    'consents',
    ['id', 'client_id', 'visit_id', 'purpose', 'granted', 'document', 'locale', 'actor', 'origin_client_id', 'at'],
    rows.map((r) => [newId('con'), clientId, visitId, r.purpose, r.granted ? 1 : 0, r.document, ctx.locale, ctx.actor.id, clientId, ctx.now]),
  );
}

/** The terms and deposit someone saw have to be the ones in force now, or they look at them again. */
async function assertTerms(ctx: Ctx, b: BranchRow, seen: { policyId: string | null; deposit: number }, want: Parameters<typeof termsFor>[2]) {
  const now = await termsFor(ctx, b, want);
  if ((now.policy?.id ?? null) !== seen.policyId || now.deposit !== seen.deposit) throw conflict('quote_changed');
  return now;
}
/** The services of a quote or an offer, as packages are matched to them. */
export const asItems = (items: readonly PricedItem[]) => items.map((i, n) => ({ id: String(n), service_id: i.version.service_id, price: i.price }));
const ownClient = (ctx: Ctx) => (ctx.actor.kind === 'client' ? ctx.actor.clientId : null);

const visitParams = lazy(() => z.object({ id }));
const deskParams = lazy(() => z.object({ branchId: id, id }));
/** Ids separated by commas. An empty place means anyone suitable. */
const idList = lazy(() =>
  z
    .string()
    .regex(/^[\w,-]{0,500}$/)
    .transform((v) => v.split(',').map((x) => x || null))
    .optional(),
);

const day = (at: number) => new Date(at * 1000).toISOString().slice(0, 10);

interface CalendarRow {
  id: string;
  state: string;
  items: string;
}
interface CalendarItem {
  id: string;
  seq: number;
  staffId: string | null;
}
/** States in which a visit takes up its person and place. */
const OCCUPIES = ['held', 'confirmed', 'arrived', 'in_service', 'completed'];

export function bookingRoutes(app: App): void {
  read(app, {
    path: '/v1/availability',
    post: true,
    tag: 'booking',
    summary: 'Quote a selection and list feasible start times on a date, with nearby dates when it is full',
    access: 'guest',
    body: () => obj({ branchId: id, selections: selections(), date: localDate }),
    handler: async (ctx, { body }) => {
      const b = await getBranch(ctx, body.branchId);
      const desk = ctx.actor.kind === 'staff';
      if (desk) need(ctx, 'visits.write', b.id);
      else if (!(await intakeOpen(ctx, b))) throw conflict('online_booking_off');
      const items = await priceSelections(ctx, b.id, body.selections);
      const [{ placements, snap }, { policy, deposit }] = await Promise.all([
        searchDay(ctx, b, items, body.date, { ignoreLead: desk }),
        termsFor(ctx, b, { clientId: ownClient(ctx), at: dayBounds(body.date, b.time_zone).start, items: asItems(items) }),
      ]);
      const next = placements.length ? [] : await nextDates(ctx, b, items, body.date, 14, { ignoreLead: desk });
      const view = quoteView(items);
      const names = new Map(
        (
          await ctx.db.all<{ id: string; name: string }>(
            sql`SELECT id, name FROM staff WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...new Set([...snap.skills.values()].flat())])}))`,
          )
        ).map((s) => [s.id, s.name]),
      );
      const quote: Quote = {
        b: b.id,
        s: body.selections,
        v: items.map((i) => i.version.id),
        t: view.total,
        m: view.totalMax,
        p: policy?.id ?? null,
        d: deposit,
        x: ctx.now + QUOTE_SECONDS,
      };
      return {
        quote: { id: await seal(ctx.env.SESSION_PEPPER, 'quote', quote), ...view, deposit, expiresAt: quote.x, policyId: quote.p },
        date: body.date,
        timeZone: b.time_zone,
        slots: placements.map((p) => ({
          offerId: `at_${p.start}`,
          start: p.start,
          end: p.end,
          staff: p.items.map((i) => ({ id: i.person, name: names.get(i.person ?? '') ?? null })),
        })),
        next,
      };
    },
  });

  write(app, {
    path: '/v1/holds',
    tag: 'booking',
    summary: 'Hold a start time for a few minutes while the client finishes',
    access: 'guest',
    body: () => obj({ branchId: id, quoteId: z.string().min(20).max(6000), offerId: z.string().regex(/^at_\d{9,10}$/), replaces: id.nullable().default(null) }),
    handler: async (ctx, { body }) => {
      if (ctx.actor.kind === 'staff') throw invalid('use_desk_booking');
      if (!ctx.actor.id) throw new ApiError(401, 'session_required');
      if (!ctx.replans) {
        await throttle(ctx, 'hold-ip', ctx.ip, 30, 3600);
        await throttle(ctx, 'hold', ctx.actor.id, 12, 3600);
      }
      const quote = await unseal<Quote>(ctx.env.SESSION_PEPPER, 'quote', body.quoteId);
      if (!quote || quote.b !== body.branchId) throw invalid('quote_invalid');
      if (quote.x < ctx.now) throw conflict('quote_expired');
      const b = await getBranch(ctx, body.branchId);
      if (!(await intakeOpen(ctx, b))) throw conflict('online_booking_off');
      const items = await priceSelections(ctx, b.id, quote.s);
      const view = quoteView(items);
      if (view.total !== quote.t || view.totalMax !== quote.m || items.some((i, n) => i.version.id !== quote.v[n])) throw conflict('quote_changed');
      const ignoreVisits = body.replaces ? [body.replaces] : [];
      const start = Number(body.offerId.slice(3));
      await assertTerms(ctx, b, { policyId: quote.p, deposit: quote.d }, { clientId: ownClient(ctx), at: start, items: asItems(items) });
      assertOffered(b, start);
      const { placement, rev } = await placeAt(ctx, b, items, start, { ignoreVisits });
      const hold = holdWrites(ctx, {
        branch: b,
        items,
        placement,
        rev,
        source: 'online',
        holder: ctx.actor.id,
        policyId: quote.p,
        depositRequired: quote.d,
        holdSeconds: quote.d > 0 ? Math.max(b.hold_seconds, DEPOSIT_HOLD_SECONDS) : b.hold_seconds,
        clientId: ctx.actor.kind === 'client' ? ctx.actor.clientId : null,
      });
      return {
        status: 201,
        body: { holdId: hold.id, expiresAt: new Date(hold.expires * 1000).toISOString(), quoteId: body.quoteId, start: placement.start, end: placement.end, version: 1 },
        write: [
          ...(body.replaces
            ? [
                sql`UPDATE visits SET state = 'cancelled', closed_at = ${ctx.now}, close_reason = 'replaced', version = version + 1 WHERE id = ${body.replaces} AND holder = ${ctx.actor.id} AND state = 'held' AND client_id IS ${ctx.actor.kind === 'client' ? ctx.actor.clientId : null}`,
              ]
            : []),
          guard('too_many_holds', sql`(SELECT COUNT(*) FROM visits WHERE holder = ${ctx.actor.id} AND state = 'held' AND hold_expires > unixepoch()) < ${MAX_HOLDS}`),
          ...hold.write,
        ],
        replan: true,
        audit: { action: 'hold.create', target: hold.id, branchId: b.id },
      };
    },
  });

  write(app, {
    path: '/v1/holds/:id/release',
    tag: 'booking',
    summary: 'Give a held time back',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => ({
      body: { ok: true },
      write: [
        sql`UPDATE visits SET state = 'cancelled', closed_at = ${ctx.now}, close_reason = 'released', version = version + 1 WHERE id = ${params.id} AND holder = ${ctx.actor.id} AND state = 'held'`,
        freedHolds(ctx, [params.id]),
      ],
      audit: { action: 'hold.release', target: params.id },
    }),
  });

  write(app, {
    path: '/v1/bookings',
    tag: 'booking',
    summary: 'Turn a live hold into a booking after the client accepts price and terms',
    access: 'guest',
    body: () =>
      obj({
        holdId: id,
        contact: contact().nullable().default(null),
        policyId: id.nullable(),
        acceptTotal: z.number().int().min(0),
        note: text(500).default(''),
        marketing: z.boolean().default(false),
        locale: z.enum(['id', 'en']).default('id'),
      }),
    handler: async (ctx, { body }) => {
      const v = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${body.holdId} AND holder = ${ctx.actor.id}`);
      if (!v) throw new ApiError(404, 'hold_not_found');
      // Someone who lost the answer and starts over is told that the visit exists, not that the time is gone.
      if (v.state === 'confirmed') throw conflict('already_submitted');
      if (v.state !== 'held' || v.hold_expires <= ctx.now) throw conflict('hold_expired');
      if (v.quote_total !== body.acceptTotal || v.policy_id !== body.policyId) throw conflict('quote_changed');
      const [b, items] = await Promise.all([getBranch(ctx, v.branch_id), getItems(ctx, v.id)]);
      const { covers } = await assertTerms(ctx, b, { policyId: v.policy_id, deposit: v.deposit_required }, { clientId: v.client_id, at: v.starts, items });
      const policy = v.policy_id ? await ctx.db.one<{ terms_id: string; terms_en: string }>(sql`SELECT terms_id, terms_en FROM policies WHERE id = ${v.policy_id}`) : null;
      const signedIn = ctx.actor.kind === 'client' ? ctx.actor.clientId : null;
      if (!signedIn && !body.contact) throw invalid('contact_required');
      if (v.client_id && v.client_id !== signedIn) throw conflict('already_submitted');
      const fresh = signedIn || !body.contact ? null : newClient(body.contact, 'online', body.locale);
      const clientId = signedIn ?? fresh?.id ?? '';
      const link = await newLink(ctx, v, false);
      const waiting = v.deposit_required > 0;
      return {
        status: 201,
        secret: true,
        body: {
          visitId: v.id,
          code: v.code,
          state: waiting ? 'awaiting_deposit' : 'confirmed',
          token: link.token,
          deposit: v.deposit_required,
          holdExpires: waiting ? v.hold_expires : null,
        },
        write: [
          ...(fresh ? [fresh.write] : []),
          sql`UPDATE visits SET client_id = ${clientId}, request_note = ${body.note}, locale = ${body.locale} WHERE id = ${v.id}`,
          ...consentWrites(ctx, clientId, v.id, [
            { purpose: 'terms', granted: true, document: `policy:${v.policy_id ?? 'none'}\n${body.locale === 'en' ? (policy?.terms_en ?? '') : (policy?.terms_id ?? '')}` },
            ...(signedIn && !body.marketing ? [] : [{ purpose: 'marketing', granted: body.marketing, document: 'marketing:1' }]),
          ]),
          ...link.write,
          ...(waiting
            ? [
                guard('hold_expired', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND state = 'held' AND hold_expires > unixepoch())`),
                insert('deposit_events', { id: newId('dep'), visit_id: v.id, kind: 'requested', amount: v.deposit_required, actor: ctx.actor.id }),
              ]
            : [
                ...confirmWrites(ctx, v.id, v.version),
                // A package that stands in for the deposit is set aside at once, so it cannot stand in for a second visit.
                ...covers.flatMap((c) => reserveWrites(ctx, v.id, c.itemId, c.packageId)),
              ]),
        ],
        events: [visitEvent(waiting ? 'visit.awaiting_deposit' : 'visit.confirmed', v, waiting ? v.version : v.version + 1)],
        audit: { action: waiting ? 'booking.awaiting_deposit' : 'booking.confirm', target: v.id, branchId: v.branch_id, detail: { total: v.quote_total } },
      };
    },
  });

  // ---- The client's own visit ----
  read(app, {
    path: '/v1/visit-link',
    tag: 'visits',
    summary: 'Open a visit with its private link. The token travels in a header, never in the address',
    access: 'guest',
    handler: async (ctx) => {
      await throttle(ctx, 'link', ctx.ip, 120, 900);
      const token = ctx.req.headers.get('X-Visit-Token') ?? '';
      const link = await ctx.db.one<{ visit_id: string }>(sql`
        SELECT visit_id FROM guest_links WHERE token_hash = ${await sha256(token)} AND purpose = 'manage' AND revoked_at IS NULL AND expires_at > ${ctx.now}`);
      if (!link) throw new ApiError(404, 'link_invalid');
      return clientView(ctx, await getVisit(ctx, link.visit_id));
    },
  });

  read(app, {
    path: '/v1/visits/:id',
    tag: 'visits',
    summary: 'One visit, for its own client',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => clientView(ctx, await clientVisit(ctx, params.id)),
  });

  read(app, {
    path: '/v1/visits/:id/alternatives',
    tag: 'visits',
    summary: 'Times this visit could move to, at the price already agreed, with the same people or with anyone who is free',
    access: 'guest',
    params: visitParams,
    query: () => z.object({ date: localDate, anyone: z.literal('1').optional() }),
    handler: async (ctx, { params, query }) => {
      const v = await clientVisit(ctx, params.id);
      return alternatives(ctx, v, query.date, false, query.anyone ? { staffIds: [] } : {});
    },
  });

  write(app, {
    path: '/v1/bookings/:id/move',
    tag: 'visits',
    summary: 'Client moves their own visit. The old private link stops working and a new one is returned',
    access: 'guest',
    params: visitParams,
    body: () => obj({ start: instant, version, anyone: z.boolean().default(false) }),
    handler: async (ctx, { params, body }) => {
      const v = await clientVisit(ctx, params.id);
      if (!(await clientView(ctx, v)).canChange) throw conflict('change_window_closed');
      assertOffered(await getBranch(ctx, v.branch_id), body.start);
      const move = await moveVisit(ctx, v, { start: body.start, version: body.version, ignoreLead: false, reason: 'client', ...(body.anyone ? { staffIds: [] } : {}) });
      const link = await newLink(ctx, { id: v.id, ends: move.ends }, true);
      return {
        secret: true,
        body: { starts: move.starts, ends: move.ends, version: v.version + 1, token: link.token },
        write: [...move.write, ...link.write],
        events: move.events,
        replan: true,
        audit: { action: 'visit.move', target: v.id, branchId: v.branch_id, detail: { from: v.starts, to: move.starts } },
      };
    },
  });

  write(app, {
    path: '/v1/bookings/:id/cancel',
    tag: 'visits',
    summary: 'Client cancels their own visit under the terms they accepted',
    access: 'guest',
    params: visitParams,
    body: () => obj({ version, acceptFee: z.number().int().min(0), why: z.enum(CANCEL_WHY).optional() }),
    handler: async (ctx, { params, body }) => {
      const v = await clientVisit(ctx, params.id);
      if (v.state === 'arrived' || v.state === 'in_service') throw conflict('already_here');
      if (v.starts <= ctx.now) throw conflict('visit_started');
      const exempt = neverPaid(v, await depositHeld(ctx, v.id));
      const close = await closeVisit(ctx, v, { reason: 'client', exempt, note: '', version: body.version, why: body.why });
      // The fee can only have changed if the cutoff passed while the page was open.
      if (close.outcome.fee !== body.acceptFee) throw conflict('fee_changed', { fee: close.outcome.fee });
      return {
        body: { state: 'cancelled', ...close.outcome },
        // Money the client says is on its way is looked for first.
        write: [...(v.state === 'held' ? [noClaim(v.id)] : []), ...close.write],
        events: close.events ?? [],
        audit: { action: 'visit.cancel', target: v.id, branchId: v.branch_id, detail: { by: 'client', fee: close.outcome.fee } },
      };
    },
  });

  write(app, {
    path: '/v1/bookings/:id/found',
    tag: 'visits',
    summary: 'Client says how they came to know the salon, or that they would rather not say. The first answer stays',
    access: 'guest',
    params: visitParams,
    body: () => obj({ by: z.enum([...FOUND_BY, 'unsaid']) }),
    handler: async (ctx, { params, body }) => {
      const v = await clientVisit(ctx, params.id);
      if (!v.client_id) throw conflict('invalid_transition');
      return {
        body: { ok: true },
        write: [sql`UPDATE clients SET found_by = ${body.by} WHERE id = ${v.client_id} AND found_by IS NULL AND anonymized_at IS NULL`],
        audit: { action: 'client.found', target: v.client_id, branchId: v.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/bookings/:id/coming',
    tag: 'visits',
    summary: 'Client says that they are coming, from two days to two hours before the visit. Doing so twice changes nothing',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      return { body: { ok: true }, write: sayComing(ctx, v).write, audit: { action: 'visit.coming', target: v.id, branchId: v.branch_id } };
    },
  });

  write(app, {
    path: '/v1/bookings/:id/late',
    tag: 'visits',
    summary: 'Client says how many minutes late they will be, or 0 for on time after all. The visit keeps its time',
    access: 'guest',
    params: visitParams,
    body: () => obj({ minutes: z.number().int().min(0).max(30) }),
    handler: async (ctx, { params, body }) => {
      const v = await clientVisit(ctx, params.id);
      await throttle(ctx, 'late', v.id, 10, 3600);
      const said = await sayLate(ctx, v, body.minutes);
      return {
        body: { expectedAt: said.expectedAt },
        write: said.write,
        events: said.events ?? [],
        audit: { action: 'visit.late', target: v.id, branchId: v.branch_id, detail: { minutes: body.minutes } },
      };
    },
  });

  write(app, {
    path: '/v1/bookings/:id/deposit-claim',
    tag: 'visits',
    summary: 'Client says the deposit was transferred. Finance still has to find it in the bank record before the visit is confirmed',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const claim = await depositClaim(ctx, v);
      return {
        status: 201,
        body: { amount: claim.amount },
        write: claim.write,
        audit: { action: 'deposit.claim', target: v.id, branchId: v.branch_id, detail: { by: 'client', amount: claim.amount } },
      };
    },
  });

  // ---- Reception ----
  read(app, {
    path: '/v1/branches/:branchId/calendar',
    tag: 'desk',
    summary: 'Visits, lanes and downtime for up to 14 days',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () =>
      z.object({
        from: instant.or(z.coerce.number().int()),
        to: z.coerce.number().int(),
        /** The day sheet also says which visits are paid. A calendar that stays open does not ask for it. */
        paid: z.literal('1').optional(),
      }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'visits.read', params.branchId);
      const from = Number(query.from);
      const to = Math.min(query.to, from + 14 * 86_400);
      // Every open calendar asks for this once a minute, all day, so each visit is looked up once and the rest is put together here.
      const [rows, claims, flagged, people, blocks, lanes, hours, closures] = (await ctx.db.many([
        sql`SELECT v.id, v.code, v.state, v.source, v.starts, v.ends, v.version, v.quote_total AS total, v.price_state AS priceState, v.hold_expires AS holdExpires, v.deposit_required AS depositRequired,
              v.party_id AS partyId, v.series_id AS seriesId, v.arrived_at AS arrivedAt, CASE WHEN v.state = 'confirmed' THEN v.expected_at END AS expectedAt, CASE WHEN v.state = 'confirmed' THEN v.coming_at END AS comingAt, c.name AS client,
              (SELECT json_group_array(json_object('id', i.id, 'seq', i.seq, 'titleId', i.title_id, 'titleEn', i.title_en, 'staffId', i.staff_id, 'starts', i.starts, 'ends', i.ends)) FROM visit_items i WHERE i.visit_id = v.id) AS items
            FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.branch_id = ${params.branchId} AND v.starts >= ${from} AND v.starts < ${to}
              AND (v.state NOT IN ('held','expired') OR (v.state = 'held' AND v.hold_expires > ${ctx.now})) ORDER BY v.starts LIMIT 1000`,
        sql`SELECT visit_id AS visitId, resource_id AS resourceId, starts, ends FROM claims WHERE branch_id = ${params.branchId} AND starts >= ${from} AND starts < ${to} LIMIT 5000`,
        sql`SELECT visit_id AS id FROM interventions WHERE branch_id = ${params.branchId} AND state = 'open'`,
        sql`SELECT id, name FROM staff`,
        sql`SELECT id, resource_id AS resourceId, kind, starts, ends, reason FROM blocks WHERE branch_id = ${params.branchId} AND released_at IS NULL AND ends > ${from} AND starts < ${to}`,
        sql`SELECT r.id, r.kind, r.name, r.condition FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE a.branch_id = ${params.branchId} AND a.active = 1 AND r.condition <> 'retired' ORDER BY r.kind, r.sort, r.name`,
        sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${params.branchId} ORDER BY weekday, opens`,
        sql`SELECT date_from AS dateFrom, date_to AS dateTo, reason_id AS reasonId, reason_en AS reasonEn FROM branch_closures WHERE branch_id = ${params.branchId} AND date_to >= ${day(from - 86_400)} AND date_from <= ${day(to + 86_400)}`,
      ])) as [CalendarRow[], { visitId: string }[], { id: string }[], { id: string; name: string }[], unknown[], unknown[], unknown[], unknown[]];
      const settled = query.paid
        ? await ctx.db.all<{ id: string }>(
            sql`SELECT v.id FROM visits v CROSS JOIN invoices i ON i.visit_id = v.id AND i.visit_id IS NOT NULL AND i.state <> 'void'
                WHERE v.branch_id = ${params.branchId} AND v.starts >= ${from} AND v.starts < ${to} AND i.state = 'settled' LIMIT 1000`,
          )
        : [];
      const attention = new Set(flagged.map((x) => x.id));
      const names = new Map(people.map((p) => [p.id, p.name]));
      const busy = new Set(rows.filter((v) => OCCUPIES.includes(v.state)).map((v) => v.id));
      return {
        asOf: ctx.now,
        visits: rows.map(({ items: _, ...v }) => ({ ...v, attention: attention.has(v.id) })),
        items: rows.flatMap((v) =>
          json<CalendarItem[]>(v.items, [])
            .sort((a, z) => a.seq - z.seq)
            .map(({ seq: _, ...i }) => ({ ...i, visitId: v.id, staff: names.get(i.staffId ?? '') ?? null })),
        ),
        claims: claims.filter((x) => busy.has(x.visitId)),
        ...(query.paid && { paid: settled.map((x) => x.id) }),
        blocks,
        lanes,
        hours,
        closures,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/visits/:id',
    tag: 'desk',
    summary: 'Visit detail for the desk: contact, services, history and readiness, without private notes',
    access: 'staff',
    params: deskParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const [items, rest, view, ready] = await Promise.all([
        getItems(ctx, v.id),
        ctx.db.many([
          sql`SELECT id, name, phone, email, contact, locale, user_id IS NOT NULL AS account FROM clients WHERE id = ${v.client_id}`,
          sql`SELECT e.at, e.kind, e.detail, u.name AS actor FROM visit_events e LEFT JOIN users u ON u.id = substr(e.actor, 7) AND e.actor = 'staff:' || u.id WHERE e.visit_id = ${v.id} ORDER BY e.id DESC LIMIT 50`,
          sql`SELECT id, CASE WHEN source LIKE 'hours:%' THEN 'hours' WHEN source LIKE 'horizon:%' THEN 'horizon' ELSE reason END AS reason, note, created_at AS at FROM interventions WHERE visit_id = ${v.id} AND state = 'open'`,
          sql`SELECT c.resource_id AS id, r.name, r.kind, MIN(c.starts) AS starts, MAX(c.ends) AS ends FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ${v.id} GROUP BY c.resource_id`,
          { sql: `SELECT ${movedFee('?')} AS fee`, args: [v.id] },
          sql`SELECT MIN(s.rebook_days) AS days FROM visit_items i JOIN service_versions s ON s.id = i.service_version_id WHERE i.visit_id = ${v.id}`,
          keptFor(v.branch_id, v.client_id),
        ]),
        clientView(ctx, v),
        readiness(ctx, v),
      ]);
      const [client, events, attention, units, moved, rebook, leftBehind] = rest as [
        Record<string, unknown>[],
        { detail: string }[],
        unknown[],
        unknown[],
        { fee: number }[],
        { days: number | null }[],
        { id: string; what: string; place: string }[],
      ];
      const open = can(ctx, 'visits.override', v.branch_id) ? null : (moved[0]?.fee ?? 0);
      const outcome = (reason: 'client' | 'salon' | 'no_show', exempt = false) => {
        const o = cancelOutcome({ policy: view.policy.rules, startsAt: v.starts, now: ctx.now, quoteTotal: v.quote_total, depositVerified: view.deposit.verified, reason, exempt });
        return { late: o.late, fee: o.fee, refundable: o.refundable, withheld: o.withheld };
      };
      return {
        ...view,
        source: v.source,
        requestNote: v.request_note,
        partyId: v.party_id,
        seriesId: v.series_id,
        correctiveOf: v.corrective_of,
        arrivedAt: v.arrived_at,
        startedAt: v.started_at,
        completedAt: v.completed_at,
        cancelWhy: v.cancel_why,
        items: items.map((i) => ({
          id: i.id,
          serviceId: i.service_id,
          title: { id: i.title_id, en: i.title_en },
          staffId: i.staff_id,
          preferredStaffId: i.preferred_staff_id,
          optionIds: json<string[]>(i.options, []),
          staff: i.staff_name,
          starts: i.starts,
          ends: i.ends,
          price: i.price,
          priceMax: i.price_max,
          priceType: i.price_type,
        })),
        /** After how many days the first of these services is due again. */
        rebookDays: v.return_days ?? rebook[0]?.days ?? null,
        /** Whether the practitioner chose that time for this client. */
        returnAsked: v.return_days !== null,
        client: client[0] ? { ...client[0], account: client[0].account === 1 } : null,
        outcomes: { client: outcome('client'), salon: outcome('salon'), no_show: outcome('no_show') },
        // The fee that a manager has to waive when reception cancels on behalf of the salon, or for the client after a late move.
        salonWaits: open === null ? 0 : lostFee('salon', outcome('client').fee, open),
        clientWaits: open === null ? 0 : lostFee('client', outcome('client').fee, open),
        noShowFrom: v.starts + view.policy.rules.graceMinutes * 60,
        // Whether required forms are in order, by the rule that lets work start. The answers stay with the practitioner.
        readiness: deskReadiness(ready),
        history: events.map((e) => ({ ...e, detail: json(e.detail, {}) })),
        attention,
        units,
        leftBehind,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits',
    tag: 'desk',
    summary: 'Book for a client at the desk or by phone, including walk-ins. Uses the same claims as online booking',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () =>
      obj({
        selections: selections(),
        start: instant,
        ...shownPrice(),
        clientId: id.nullable().default(null),
        contact: contact().nullable().default(null),
        source: z.enum(['reception', 'walk_in']),
        pins: z.array(id).max(10).default([]),
        note: text(500).default(''),
        channel: text(40).default('direct'),
        termsExplained: z.literal(true),
        /** The client's language, for messages. */
        locale: z.enum(['id', 'en']).optional(),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      if (body.source === 'walk_in' && !(await featureOn(ctx, b.id, 'walk_ins'))) throw conflict('walk_ins_off');
      if (!body.clientId && !body.contact) throw invalid('contact_required');
      const [items, policy] = await Promise.all([
        priceSelections(ctx, b.id, body.selections),
        currentPolicy(ctx, b.id),
        body.clientId ? clientHere(ctx, b.id, body.clientId) : null,
      ]);
      assertShown(items, body);
      const { placement, rev } = await placeAt(ctx, b, items, body.start, { ignoreLead: true, pins: body.pins });
      const fresh = body.clientId || !body.contact ? null : newClient(body.contact, body.source, body.locale ?? ctx.locale);
      const clientId = body.clientId ?? fresh?.id ?? null;
      const hold = holdWrites(ctx, {
        branch: b,
        items,
        placement,
        rev,
        source: body.source,
        holder: ctx.actor.id,
        holdSeconds: 60,
        policyId: policy?.id ?? null,
        depositRequired: 0,
        channel: body.channel,
        clientId,
        ...(body.locale ? { locale: body.locale } : {}),
        extra: { request_note: body.note },
      });
      const link = await newLink(ctx, { id: hold.id, ends: placement.end }, false);
      return {
        status: 201,
        secret: true,
        body: { visitId: hold.id, code: hold.code, starts: placement.start, ends: placement.end, version: 2, token: link.token },
        write: [
          ...(fresh ? [fresh.write] : [guard('client_not_found', sql`EXISTS (SELECT 1 FROM clients WHERE id = ${clientId} AND merged_into IS NULL AND anonymized_at IS NULL)`)]),
          ...hold.write,
          ...confirmWrites(ctx, hold.id, 1),
          ...(clientId && policy ? consentWrites(ctx, clientId, hold.id, [{ purpose: 'terms', granted: true, document: `policy:${policy.id}\nexplained at the desk` }]) : []),
          ...link.write,
        ],
        events: [visitEvent('visit.confirmed', { id: hold.id, branch_id: b.id }, 2)],
        replan: true,
        audit: { action: 'visit.create', target: hold.id, branchId: b.id, detail: { source: body.source, starts: placement.start } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/visits/:id/alternatives',
    tag: 'desk',
    summary: 'Free times for moving a visit',
    access: 'staff',
    params: deskParams,
    query: () => z.object({ date: localDate, staffIds: idList(), pins: idList() }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'visits.write', params.branchId);
      return alternatives(ctx, await getVisit(ctx, params.id, params.branchId), query.date, true, query);
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/move',
    tag: 'desk',
    summary: 'Move a visit to another time, person or unit, with a reason',
    access: 'staff',
    params: deskParams,
    body: () => obj({ start: instant, version, staffIds: z.array(id.nullable()).max(5).optional(), pins: z.array(id).max(10).optional(), reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const move = await moveVisit(ctx, v, {
        start: body.start,
        version: body.version,
        ignoreLead: true,
        reason: body.reason,
        ...(body.staffIds ? { staffIds: body.staffIds } : {}),
        ...(body.pins ? { pins: body.pins } : {}),
      });
      return {
        body: { starts: move.starts, ends: move.ends, version: v.version + 1 },
        write: move.write,
        events: move.events,
        replan: true,
        audit: { action: 'visit.move', target: v.id, branchId: v.branch_id, detail: { from: v.starts, to: move.starts } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/close',
    tag: 'desk',
    summary: 'Cancel a visit or record a no-show. Waiving the fee needs a manager',
    access: 'staff',
    params: deskParams,
    body: () =>
      obj({
        reason: z.enum(['client', 'salon', 'no_show']),
        exempt: z.boolean().default(false),
        note: text(300).default(''),
        /** Why the client cancels, if they said so. */
        why: z.enum(CANCEL_WHY).optional(),
        version,
        acceptFee: z.number().int().min(0).optional(),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, body.exempt ? 'visits.override' : 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const close = await closeVisit(ctx, v, body);
      // The amount on screen must be the amount recorded, even when the deadline passes in between.
      if (body.acceptFee !== undefined && close.outcome.fee !== body.acceptFee) throw conflict('fee_changed', { fee: close.outcome.fee });
      return {
        body: { state: body.reason === 'no_show' ? 'no_show' : 'cancelled', ...close.outcome, waits: close.waits },
        write: close.write,
        events: close.events ?? [],
        audit: { action: 'visit.close', target: v.id, branchId: v.branch_id, detail: { reason: body.reason, fee: close.outcome.fee, exempt: body.exempt, forgone: close.forgone } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/arrive',
    tag: 'desk',
    summary: 'Check a client in. Checking in twice changes nothing',
    access: 'staff',
    params: deskParams,
    /** How the desk made sure this is the client: booking code, phone number, identity card, or known in person. */
    body: () => obj({ verified: z.enum(['code', 'phone', 'id_card', 'known']) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const b = await getBranch(ctx, v.branch_id);
      const done = ['arrived', 'in_service', 'completed'].includes(v.state);
      if (!done && v.state !== 'confirmed') throw conflict('invalid_transition');
      if (!done && toLocal(v.starts, b.time_zone).date !== toLocal(ctx.now, b.time_zone).date) throw conflict('not_today');
      return {
        body: { state: done ? v.state : 'arrived', early: v.starts - ctx.now > 600, late: ctx.now - v.starts > 0 },
        // The guard makes two desks pressing at once settle on one arrival.
        write: done
          ? []
          : [
              guard('invalid_transition', sql`(SELECT state FROM visits WHERE id = ${v.id}) = 'confirmed'`),
              sql`UPDATE visits SET state = 'arrived', arrived_at = ${ctx.now}, version = version + 1 WHERE id = ${v.id}`,
              { ...insert('visit_events', { visit_id: v.id, at: ctx.now, actor: ctx.actor.id, kind: 'arrived', detail: JSON.stringify({ verified: body.verified }) }) },
            ],
        events: done ? [] : [visitEvent('visit.arrived', v, v.version + 1)],
        audit: { action: 'visit.arrive', target: v.id, branchId: v.branch_id, detail: { repeated: done, ...(done ? {} : { verified: body.verified }) } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/interventions',
    tag: 'desk',
    summary: 'Visits that need a decision after a closure, leave, downtime or overrun',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      return {
        items:
          await ctx.db.all(sql`SELECT n.id, CASE WHEN n.source LIKE 'hours:%' THEN 'hours' WHEN n.source LIKE 'horizon:%' THEN 'horizon' ELSE n.reason END AS reason, n.created_at AS at, n.visit_id AS visitId, v.code, v.starts, v.state, c.name AS client, r.name AS resource
          FROM interventions n JOIN visits v ON v.id = n.visit_id LEFT JOIN clients c ON c.id = v.client_id LEFT JOIN resources r ON r.id = n.resource_id
          WHERE n.branch_id = ${params.branchId} AND n.state = 'open' ORDER BY v.starts LIMIT 200`),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/interventions/:id/resolve',
    tag: 'desk',
    summary: 'Keep a flagged visit as it is, with a note',
    access: 'staff',
    params: deskParams,
    body: () => obj({ note: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.override', params.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM interventions WHERE id = ${params.id} AND branch_id = ${params.branchId} AND state = 'open')`),
          sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = ${body.note} WHERE id = ${params.id}`,
        ],
        audit: { action: 'intervention.resolve', target: params.id, branchId: params.branchId },
      };
    },
  });
}

async function alternatives(ctx: Ctx, v: VisitRow, date: string, desk: boolean, want: { staffIds?: (string | null)[] | undefined; pins?: (string | null)[] | undefined } = {}) {
  const b = await getBranch(ctx, v.branch_id);
  const items = await agreedItems(ctx, await getItems(ctx, v.id), want.staffIds);
  const pins = (want.pins ?? []).filter((p) => p !== null);
  const opts = { ignoreLead: desk, ignoreVisits: [v.id], ...(pins.length ? { pins } : {}) };
  const { placements } = await searchDay(ctx, b, items, date, opts);
  return {
    timeZone: b.time_zone,
    slots: placements.filter((p) => (desk && want.staffIds) || p.start !== v.starts).map((p) => ({ start: p.start, end: p.end })),
    next: placements.length ? [] : await nextDates(ctx, b, items, date, 14, opts),
  };
}
