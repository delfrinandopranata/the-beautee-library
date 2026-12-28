import { addDays, dayBounds, isLocalDate, toInstant, toLocal, weekday } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../core/auth.ts';
import { type Ctx, client, need } from '../core/context.ts';
import { newId, sha256 } from '../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, invalid, notFound } from '../core/errors.ts';
import { type OutboxEvent, onEvent } from '../core/jobs.ts';
import { type App, cut, id, instant, lazy, localDate, minuteOfDay, obj, read, shown, version, write } from '../core/router.ts';
import { clientHere } from './accounts.ts';
import { asItems, consentWrites, contact, DEPOSIT_HOLD_SECONDS, newClient, quoteView } from './booking.ts';
import { type BranchRow, getBranch, intakeOpen } from './branches.ts';
import { publishedServices } from './catalog.ts';
import { confirmWrites, holdWrites, loadSnapshot, occupy, type PricedItem, placeAt, placeIn, priceItem, priceSelections, type Selection, selections, startsOn } from './engine.ts';
import { termsFor } from './finance/prepaid-rules.ts';
import { tellClient } from './reminders.ts';
import { clientView, getItems, moveVisit, newLink, type VisitRow, visitEvent } from './visits.ts';

const OFFER_SECONDS = 3600;
/** Longest list one freed time is checked against in a run. */
const CANDIDATES = 40;

interface EntryRow {
  id: string;
  branch_id: string;
  client_id: string;
  selections: string;
  date_from: string;
  date_to: string;
  minute_from: number;
  minute_to: number;
  weekdays: string;
  contact_ok: number;
  state: 'waiting' | 'offered' | 'claimed' | 'closed';
  created_at: number;
  version: number;
}
interface OfferRow {
  id: string;
  waitlist_id: string;
  branch_id: string;
  starts: number;
  slot_until: number | null;
  expires_at: number;
  state: 'open' | 'claimed' | 'declined' | 'expired';
}

function wants(e: EntryRow, start: number, zone: string): boolean {
  const at = toLocal(start, zone);
  return e.date_from <= at.date && at.date <= e.date_to && e.minute_from <= at.minute && at.minute < e.minute_to && json<number[]>(e.weekdays, []).includes(weekday(at.date));
}

/** Offers made in the evening stay open until the morning, so nobody loses a place while asleep. */
export function offerExpiry(now: number, start: number, b: BranchRow): number {
  const at = toLocal(now, b.time_zone);
  const quiet = at.minute < 8 * 60 || at.minute >= 20 * 60;
  const morning = toInstant(at.minute < 8 * 60 ? at.date : addDays(at.date, 1), 9 * 60, b.time_zone);
  return Math.min(quiet ? morning : now + OFFER_SECONDS, start - b.lead_minutes * 60);
}

const openAt = (ctx: Ctx, b: BranchRow, start: number): Guard =>
  guard('offer_open', sql`NOT EXISTS (SELECT 1 FROM waitlist_offers WHERE branch_id = ${b.id} AND state = 'open' AND expires_at > ${ctx.now} AND starts = ${start})`);

/** One open offer per freed period, and one per person. */
async function offerWrites(ctx: Ctx, b: BranchRow, e: EntryRow, start: number, until: number, key: string, room: Guard): Promise<(Statement | Guard)[]> {
  const offerId = newId('off');
  const expires = offerExpiry(ctx.now, start, b);
  return [
    room,
    guard('stale_version', sql`EXISTS (SELECT 1 FROM waitlist WHERE id = ${e.id} AND state = 'waiting' AND version = ${e.version})`),
    sql`UPDATE waitlist SET state = 'offered', version = version + 1 WHERE id = ${e.id}`,
    insert('waitlist_offers', { id: offerId, waitlist_id: e.id, branch_id: b.id, starts: start, slot_until: until, expires_at: expires, created_at: ctx.now }),
    insert('outbox', {
      id: newId('evt'),
      topic: 'waitlist.expiry',
      branch_id: b.id,
      payload: JSON.stringify({ offerId }),
      dedupe: `waitlist.expiry:${offerId}`,
      due_at: expires,
      request_id: ctx.requestId,
    }),
    ...(await tellClient(ctx, e.client_id, { kind: 'waitlist_offer', key, branchId: b.id, params: { offerId, starts: start, expires }, byHand: true })),
  ];
}

/**
 * Give a freed period to the first person in line whose wishes and services fit it. The order is the
 * order of joining. Someone who already declined or missed this time is passed over.
 */
async function offerNext(ctx: Ctx, event: OutboxEvent, branchId: string, from: number, until: number) {
  const b = await getBranch(ctx, branchId);
  const earliest = Math.max(from, ctx.now + b.lead_minutes * 60 + 900);
  if (earliest >= until) return { suppress: 'too_late' };
  const date = toLocal(earliest, b.time_zone).date;
  const entries = await ctx.db.all<EntryRow>(sql`
    SELECT w.* FROM waitlist w WHERE w.branch_id = ${b.id} AND w.state = 'waiting' AND w.contact_ok = 1 AND w.date_from <= ${date} AND w.date_to >= ${date}
      AND NOT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.waitlist_id = w.id AND o.starts >= ${from} AND o.starts < ${until})
    ORDER BY w.created_at, w.id LIMIT ${CANDIDATES}`);
  if (!entries.length) return { suppress: 'nobody_waiting' };
  const day = dayBounds(date, b.time_zone);
  const offered = await ctx.db.all<{ id: string; selections: string; starts: number }>(sql`
    SELECT o.id, o.starts, w.selections FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id
    WHERE o.branch_id = ${b.id} AND o.state = 'open' AND o.expires_at > ${ctx.now} AND o.starts >= ${day.start} AND o.starts < ${day.end} ORDER BY o.created_at, o.id`);
  const wanted = entries.map((e) => ({ e, list: json<Selection[]>(e.selections, []) }));
  const [versions, snap] = await Promise.all([
    publishedServices(ctx, b.id, [...new Set([...wanted.flatMap((w) => w.list), ...offered.flatMap((o) => json<Selection[]>(o.selections, []))].map((s) => s.serviceId))]),
    loadSnapshot(ctx, b, date, date),
  ]);
  const priced = (list: readonly Selection[]): PricedItem[] | null => {
    try {
      return list.map((s) => {
        const v = versions.find((x) => x.service_id === s.serviceId);
        if (!v) throw invalid('service_unavailable');
        return priceItem(v, s);
      });
    } catch {
      // The service or an option was withdrawn. Reception still sees this person on the list.
      return null;
    }
  };
  // Room that was already offered to someone is not offered again, but a second free place at the same time is.
  const working = { ...snap };
  for (const o of offered) {
    const p = placeIn(b, priced(json<Selection[]>(o.selections, [])) ?? [], o.starts, working);
    if (p) occupy(working, p);
  }
  const room = guard(
    'offer_open',
    sql`(SELECT COUNT(*) FROM waitlist_offers WHERE branch_id = ${b.id} AND state = 'open' AND expires_at > ${ctx.now} AND starts >= ${day.start} AND starts < ${day.end}) = ${offered.length}`,
  );
  for (const { e, list } of wanted) {
    const items = priced(list);
    if (!items) continue;
    for (let t = Math.ceil(earliest / 60 / b.slot_minutes) * b.slot_minutes * 60; t < until; t += b.slot_minutes * 60) {
      if (wants(e, t, b.time_zone) && placeIn(b, items, t, working)) return { write: await offerWrites(ctx, b, e, t, until, `${event.id}:offer`, room) };
    }
  }
  return { suppress: 'no_match' };
}

const sameServices = (a: readonly string[], b: readonly string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * Someone who booked what they were waiting for, at a time they had asked for, leaves the list. Otherwise they would
 * be offered the same thing again, and hold up the next person. A visit outside their wishes changes nothing.
 * This comes before the handlers that offer freed time.
 */
for (const topic of ['visit.confirmed', 'visit.moved']) {
  onEvent(topic, async (ctx, event) => {
    const v = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${event.payload.visitId ?? null}`);
    if (v?.state !== 'confirmed') return { suppress: 'not_confirmed' };
    const entries = await ctx.db.all<EntryRow>(sql`SELECT * FROM waitlist WHERE client_id = ${v.client_id} AND branch_id = ${v.branch_id} AND state IN ('waiting','offered')`);
    if (!entries.length) return { suppress: 'nobody_waiting' };
    const [b, items] = await Promise.all([getBranch(ctx, v.branch_id), getItems(ctx, v.id)]);
    const got = entries.filter(
      (e) =>
        // Whoever joins after booking wants another visit.
        (topic === 'visit.moved' || e.created_at <= (v.confirmed_at ?? 0)) &&
        wants(e, v.starts, b.time_zone) &&
        sameServices(
          json<Selection[]>(e.selections, []).map((s) => s.serviceId),
          items.map((i) => i.service_id),
        ),
    );
    if (!got.length) return { suppress: 'still_waiting' };
    const ids = JSON.stringify(got.map((e) => e.id));
    return {
      write: [
        sql`INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id)
          SELECT 'evt_' || lower(hex(randomblob(16))), 'waitlist.next', branch_id, json_object('from', starts, 'until', COALESCE(slot_until, starts + 60)), 'waitlist.next:' || id, ${ctx.now}, ${ctx.requestId}
          FROM waitlist_offers WHERE waitlist_id IN (SELECT value FROM json_each(${ids})) AND state = 'open' ON CONFLICT (dedupe) DO NOTHING`,
        sql`UPDATE waitlist_offers SET state = 'declined', decided_at = ${ctx.now} WHERE waitlist_id IN (SELECT value FROM json_each(${ids})) AND state = 'open'`,
        sql`UPDATE waitlist SET state = 'closed', version = version + 1 WHERE id IN (SELECT value FROM json_each(${ids})) AND state IN ('waiting','offered')`,
      ],
    };
  });
}

for (const topic of ['visit.cancelled', 'visit.no_show', 'visit.moved']) {
  onEvent(topic, async (ctx, event) => {
    const v = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${event.payload.visitId ?? null}`);
    const from = Number(topic === 'visit.moved' ? event.payload.from : v?.starts);
    if (!v || !from || (topic === 'visit.moved' && from === event.payload.to)) return { suppress: 'nothing_freed' };
    return offerNext(ctx, event, v.branch_id, from, from + (v.ends - v.starts));
  });
}

onEvent('waitlist.next', (ctx, event) => offerNext(ctx, event, event.branchId ?? '', Number(event.payload.from), Number(event.payload.until)));

const passOn = (o: OfferRow) => ({
  topic: 'waitlist.next',
  branchId: o.branch_id,
  payload: { from: o.starts, until: o.slot_until ?? o.starts + 60 },
  dedupe: `waitlist.next:${o.id}`,
});

onEvent('waitlist.expiry', async (ctx, event) => {
  const o = await ctx.db.one<OfferRow>(sql`SELECT * FROM waitlist_offers WHERE id = ${event.payload.offerId ?? null}`);
  if (o?.state !== 'open') return { suppress: 'answered' };
  const next = passOn(o);
  return {
    write: [
      sql`UPDATE waitlist_offers SET state = 'expired', decided_at = ${ctx.now} WHERE id = ${o.id} AND state = 'open'`,
      sql`UPDATE waitlist SET state = 'waiting', version = version + 1 WHERE id = ${o.waitlist_id} AND state = 'offered'`,
      insert('outbox', {
        id: newId('evt'),
        topic: next.topic,
        branch_id: o.branch_id,
        payload: JSON.stringify(next.payload),
        dedupe: next.dedupe,
        due_at: ctx.now,
        request_id: ctx.requestId,
      }),
    ],
  };
});

const when = lazy(() => ({
  dateFrom: localDate,
  dateTo: localDate,
  minuteFrom: minuteOfDay.default(0),
  minuteTo: minuteOfDay.default(1440),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([0, 1, 2, 3, 4, 5, 6]),
}));
const wish = lazy(() => ({ selections: selections(), ...when() }));

function checkWish(ctx: Ctx, b: BranchRow, w: { dateFrom: string; dateTo: string; minuteFrom: number; minuteTo: number }): void {
  if (!isLocalDate(w.dateFrom) || !isLocalDate(w.dateTo)) throw invalid('invalid_date');
  if (w.dateFrom > w.dateTo) throw invalid('date_order');
  if (w.dateTo < toLocal(ctx.now, b.time_zone).date) throw invalid('date_past');
  if (w.minuteFrom >= w.minuteTo) throw invalid('hours_order');
}

interface Wish {
  selections: Selection[];
  dateFrom: string;
  dateTo: string;
  minuteFrom: number;
  minuteTo: number;
  weekdays: number[];
}
const days = (w: Wish) => JSON.stringify([...new Set(w.weekdays)].sort());
const firstStaff = (w: Wish) => w.selections.find((s) => s.staffId)?.staffId ?? null;

/**
 * The place this client already has for the same services on overlapping dates. A second one would bring them two
 * offers for one visit. The guard holds while no other place was added meanwhile.
 */
async function sameWish(ctx: Ctx, b: BranchRow, clientId: string, w: Wish, besides = ''): Promise<{ entry: EntryRow | null; guard: Guard }> {
  const rows = await ctx.db.all<EntryRow>(
    sql`SELECT * FROM waitlist WHERE client_id = ${clientId} AND branch_id = ${b.id} AND state IN ('waiting','offered') AND date_from <= ${w.dateTo} AND date_to >= ${w.dateFrom} ORDER BY created_at, id`,
  );
  const services = (list: readonly Selection[]) => list.map((s) => s.serviceId);
  return {
    entry: rows.find((r) => r.id !== besides && sameServices(services(json<Selection[]>(r.selections, [])), services(w.selections))) ?? null,
    guard: guard(
      'stale_version',
      sql`(SELECT COUNT(*) FROM waitlist WHERE client_id = ${clientId} AND branch_id = ${b.id} AND state IN ('waiting','offered') AND date_from <= ${w.dateTo} AND date_to >= ${w.dateFrom}) = ${rows.length}`,
    ),
  };
}

function entryInsert(b: BranchRow, clientId: string, now: number, w: Wish) {
  const entryId = newId('wai');
  return {
    id: entryId,
    write: insert('waitlist', {
      id: entryId,
      branch_id: b.id,
      client_id: clientId,
      selections: JSON.stringify(w.selections),
      preferred_staff_id: firstStaff(w),
      date_from: w.dateFrom,
      date_to: w.dateTo,
      minute_from: w.minuteFrom,
      minute_to: w.minuteTo,
      weekdays: days(w),
      contact_ok: 1,
      created_at: now,
    }),
  };
}

/** New wishes in the place someone already has, so they keep their turn. */
const rewrite = (e: EntryRow, w: Wish): (Statement | Guard)[] => [
  guard('stale_version', sql`(SELECT version FROM waitlist WHERE id = ${e.id} AND state = 'waiting') = ${e.version}`),
  sql`UPDATE waitlist SET selections = ${JSON.stringify(w.selections)}, preferred_staff_id = ${firstStaff(w)}, date_from = ${w.dateFrom}, date_to = ${w.dateTo},
    minute_from = ${w.minuteFrom}, minute_to = ${w.minuteTo}, weekdays = ${days(w)}, version = version + 1 WHERE id = ${e.id}`,
];

async function changeEntry(ctx: Ctx, e: EntryRow, w: Wish, seen: number) {
  // An offer was made for the wishes as they are, so it is answered before they change.
  if (e.state === 'offered') throw conflict('offer_waiting');
  if (e.state !== 'waiting' || e.version !== seen) throw conflict('stale_version');
  const b = await getBranch(ctx, e.branch_id);
  checkWish(ctx, b, w);
  const same = await sameWish(ctx, b, e.client_id, w, e.id);
  if (same.entry) throw conflict('already_waiting');
  return { body: { ok: true }, write: [same.guard, ...rewrite(e, w)], audit: { action: 'waitlist.change', target: e.id, branchId: b.id } };
}

const desk = lazy(() => z.object({ branchId: id }));
const deskOne = lazy(() => z.object({ branchId: id, id }));

export function waitlistRoutes(app: App): void {
  write(app, {
    path: '/v1/waitlist',
    tag: 'waitlist',
    summary:
      'Join the waiting list. A client who already waits for the same services on overlapping dates changes that place and keeps their turn. It asks for permission to be contacted, because an offer needs an answer in time',
    access: 'guest',
    body: () => obj({ branchId: id, ...wish(), contact: contact().nullable().default(null), contactOk: z.literal(true), locale: z.enum(['id', 'en']).default('id') }),
    handler: async (ctx, { body }) => {
      if (ctx.actor.kind === 'staff') throw invalid('use_desk_booking');
      if (!ctx.actor.id) throw new ApiError(401, 'session_required');
      await throttle(ctx, 'waitlist', ctx.ip, 10, 3600);
      const b = await getBranch(ctx, body.branchId);
      if (!(await intakeOpen(ctx, b))) throw conflict('online_booking_off');
      checkWish(ctx, b, body);
      await priceSelections(ctx, b.id, body.selections);
      const signedIn = ctx.actor.kind === 'client' ? ctx.actor.clientId : null;
      if (!signedIn && !body.contact) throw invalid('contact_required');
      if (body.contact && ['inbox', 'none'].includes(body.contact.preference) && !signedIn) throw invalid('waitlist_needs_contact');
      const same = signedIn ? await sameWish(ctx, b, signedIn, body) : null;
      if (same?.entry) {
        const e = same.entry;
        // An offer was made for the wishes as they are, so it is answered before they change.
        if (e.state === 'offered') throw conflict('offer_waiting');
        return {
          body: { id: e.id, updated: true },
          write: [...rewrite(e, body), sql`UPDATE waitlist SET contact_ok = 1 WHERE id = ${e.id}`],
          audit: { action: 'waitlist.change', target: e.id, branchId: b.id },
        };
      }
      const fresh = signedIn || !body.contact ? null : newClient(body.contact, 'waitlist', body.locale);
      const clientId = signedIn ?? fresh?.id ?? '';
      const entry = entryInsert(b, clientId, ctx.now, body);
      return {
        status: 201,
        body: { id: entry.id, updated: false },
        write: [
          ...(fresh ? [fresh.write] : []),
          ...(same ? [same.guard] : []),
          guard(
            'waitlist_full',
            sql`(SELECT COUNT(*) FROM waitlist WHERE client_id = ${clientId} AND state IN ('waiting','offered') AND date_to >= ${toLocal(ctx.now, b.time_zone).date}) < 5`,
          ),
          entry.write,
        ],
        audit: { action: 'waitlist.join', target: entry.id, branchId: b.id },
      };
    },
  });

  const listFor = (now: number, where: string, args: (string | number)[], most = 100): Statement => ({
    sql: `SELECT w.id, w.branch_id AS branchId, w.client_id AS clientId, w.selections, w.date_from AS dateFrom, w.date_to AS dateTo, w.minute_from AS minuteFrom, w.minute_to AS minuteTo, w.weekdays, w.state,
        w.created_at AS at, w.version, c.name AS client, b.name AS branch, b.time_zone AS timeZone, o.id AS offerId, o.starts AS offerStarts, o.expires_at AS offerExpires,
        (SELECT json_group_array(json_object('id', sv.name_id, 'en', sv.name_en)) FROM json_each(w.selections) j JOIN service_versions sv ON sv.id = (SELECT id FROM service_versions WHERE service_id = json_extract(j.value, '$.serviceId') AND state = 'published' ORDER BY number DESC LIMIT 1)) AS services,
        (SELECT name FROM staff WHERE id = w.preferred_staff_id) AS staff
      FROM waitlist w JOIN clients c ON c.id = w.client_id JOIN branches b ON b.id = w.branch_id LEFT JOIN waitlist_offers o ON o.waitlist_id = w.id AND o.state = 'open'
      WHERE ${where} AND w.state IN ('waiting','offered') AND w.date_to >= date(?, 'unixepoch', '-1 day') ORDER BY w.created_at, w.id LIMIT ?`,
    args: [...args, now, most],
  });
  type Listed = Record<string, unknown> & {
    dateTo: string;
    timeZone: string;
    selections: string;
    weekdays: string;
    services: string;
    offerId: string | null;
    offerExpires: number | null;
  };
  const listed = (ctx: Ctx, rows: Listed[]) =>
    // Wishes whose last day is over are no longer waiting for anything.
    rows
      .filter((r) => r.dateTo >= toLocal(ctx.now, r.timeZone).date)
      .map(({ offerId, offerStarts, offerExpires, ...r }) => ({
        ...r,
        selections: json(r.selections, []),
        weekdays: json(r.weekdays, []),
        services: json(r.services, []),
        offer: offerId && (offerExpires ?? 0) > ctx.now ? { id: offerId, starts: offerStarts, expiresAt: offerExpires } : null,
      }));

  read(app, {
    path: '/v1/me/waitlist',
    tag: 'waitlist',
    summary: 'The client’s own places on the waiting list, with any open offer',
    access: 'client',
    handler: async (ctx) => {
      const rows = await ctx.db.all<Listed>(listFor(ctx.now, 'w.client_id = ?', [client(ctx).clientId]));
      return { items: listed(ctx, rows).map(({ client: _c, clientId: _i, ...r }: Record<string, unknown>) => r) };
    },
  });

  write(app, {
    path: '/v1/me/waitlist/:id/leave',
    tag: 'waitlist',
    summary: 'Leave the waiting list',
    access: 'client',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const e = await ctx.db.one<EntryRow>(sql`SELECT * FROM waitlist WHERE id = ${params.id} AND client_id = ${client(ctx).clientId}`);
      if (!e) throw notFound();
      return close(ctx, e);
    },
  });

  write(app, {
    method: 'put',
    path: '/v1/me/waitlist/:id',
    tag: 'waitlist',
    summary: 'Change when I could come. The turn and the services stay',
    access: 'client',
    params: () => z.object({ id }),
    body: () => obj({ ...when(), version }),
    handler: async (ctx, { params, body: { version: seen, ...w } }) => {
      const e = await ctx.db.one<EntryRow>(sql`SELECT * FROM waitlist WHERE id = ${params.id} AND client_id = ${client(ctx).clientId}`);
      if (!e) throw notFound();
      return changeEntry(ctx, e, { ...w, selections: json<Selection[]>(e.selections, []) }, seen);
    },
  });

  /** Taking someone off also lets an open offer pass to the next person. */
  async function close(ctx: Ctx, e: EntryRow) {
    if (!['waiting', 'offered'].includes(e.state)) return { body: { ok: true }, write: [], audit: { action: 'waitlist.leave_repeat', target: e.id, branchId: e.branch_id } };
    const o = await ctx.db.one<OfferRow>(sql`SELECT * FROM waitlist_offers WHERE waitlist_id = ${e.id} AND state = 'open'`);
    return {
      body: { ok: true },
      write: [
        guard('stale_version', sql`(SELECT version FROM waitlist WHERE id = ${e.id}) = ${e.version}`),
        sql`UPDATE waitlist_offers SET state = 'declined', decided_at = ${ctx.now} WHERE waitlist_id = ${e.id} AND state = 'open'`,
        sql`UPDATE waitlist SET state = 'closed', version = version + 1 WHERE id = ${e.id}`,
      ],
      events: o ? [passOn(o)] : [],
      audit: { action: 'waitlist.leave', target: e.id, branchId: e.branch_id },
    };
  }

  // ---- Answering an offer ----
  /** Through the private offer link in X-Visit-Token, or the account of the person it was made to. */
  const findOffer = async (ctx: Ctx, offerId: string | null) => {
    const token = ctx.req.headers.get('X-Visit-Token') ?? '';
    const hash = /^[\w-]{43}$/.test(token) ? await sha256(token) : '';
    const me = ctx.actor.kind === 'client' ? ctx.actor.clientId : null;
    const target = hash
      ? await ctx.db.one<{ target_id: string }>(
          sql`SELECT target_id FROM guest_links WHERE token_hash = ${hash} AND purpose = 'offer' AND revoked_at IS NULL AND expires_at > ${ctx.now}`,
        )
      : null;
    const wantedId = offerId ?? target?.target_id ?? null;
    const o = await ctx.db.one<OfferRow & { client_id: string }>(
      sql`SELECT o.*, w.client_id FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id WHERE o.id = ${wantedId}`,
    );
    if (!o || !(target?.target_id === o.id || (me && o.client_id === me))) throw new ApiError(404, 'link_invalid');
    const e = await ctx.db.one<EntryRow>(sql`SELECT * FROM waitlist WHERE id = ${o.waitlist_id}`);
    if (!e) throw notFound();
    return { o, e };
  };

  const offerView = async (ctx: Ctx, o: OfferRow, e: EntryRow) => {
    const b = await getBranch(ctx, o.branch_id);
    const items = await priceSelections(ctx, b.id, json<Selection[]>(e.selections, []));
    const { policy, deposit } = await termsFor(ctx, b, { clientId: e.client_id, at: o.starts, items: asItems(items) });
    return { b, items, policy, quote: quoteView(items), deposit };
  };

  /**
   * The next visit this person has with exactly the same services and options, if they may still change it. They most
   * likely wait for a better time for it, so taking the offer can move it instead of booking a second one.
   */
  const samePicks = (a: readonly { service: string; options: readonly string[] }[], b: typeof a) =>
    sameServices(
      a.map((x) => JSON.stringify([x.service, [...x.options].sort()])),
      b.map((x) => JSON.stringify([x.service, [...x.options].sort()])),
    );
  const movable = async (ctx: Ctx, e: EntryRow): Promise<VisitRow | null> => {
    const rows = await ctx.db.all<VisitRow>(
      sql`SELECT * FROM visits WHERE client_id = ${e.client_id} AND branch_id = ${e.branch_id} AND state = 'confirmed' AND starts > ${ctx.now} ORDER BY starts, id LIMIT 5`,
    );
    const wanted = json<Selection[]>(e.selections, []).map((s) => ({ service: s.serviceId, options: s.optionIds }));
    for (const v of rows) {
      const items = await getItems(ctx, v.id);
      const same = samePicks(
        items.map((i) => ({ service: i.service_id, options: json<string[]>(i.options, []) })),
        wanted,
      );
      if (same && (await clientView(ctx, v)).canChange) return v;
    }
    return null;
  };

  const viewed = async (ctx: Ctx, offerId: string | null) => {
    const { o, e } = await findOffer(ctx, offerId);
    const d = await offerView(ctx, o, e);
    const open = o.state === 'open' && o.expires_at > ctx.now;
    const mine = open ? await movable(ctx, e) : null;
    return {
      id: o.id,
      state: o.state === 'open' && !open ? 'expired' : o.state,
      /** A visit for the same services that could move to this time. */
      movable: mine && { visitId: mine.id, version: mine.version, starts: mine.starts },
      /** Still in line for other times. */
      waiting: ['waiting', 'offered'].includes(e.state) && e.date_to >= toLocal(ctx.now, d.b.time_zone).date,
      starts: o.starts,
      ends: o.starts + d.quote.minutes * 60,
      expiresAt: o.expires_at,
      branch: { name: d.b.name, address: d.b.address, timeZone: d.b.time_zone, whatsapp: d.b.whatsapp },
      ...d.quote,
      deposit: d.deposit,
      policyId: d.policy?.id ?? null,
      terms: { id: d.policy?.terms_id ?? '', en: d.policy?.terms_en ?? '' },
    };
  };
  read(app, {
    path: '/v1/offer-link',
    tag: 'waitlist',
    summary: 'Open an offer with its private link',
    access: 'guest',
    handler: async (ctx) => {
      await throttle(ctx, 'link', ctx.ip, 120, 900);
      return viewed(ctx, null);
    },
  });
  read(app, {
    path: '/v1/offers/:id',
    tag: 'waitlist',
    summary: 'One offer, for the person it was made to',
    access: 'client',
    params: () => z.object({ id }),
    handler: (ctx, { params }) => viewed(ctx, params.id),
  });

  /** Someone booked it in the meantime. The person keeps their place in line. */
  const offerGone = (ctx: Ctx, o: OfferRow, e: EntryRow, answered: Guard) => ({
    body: { taken: true as const },
    write: [
      answered,
      sql`UPDATE waitlist_offers SET state = 'expired', decided_at = ${ctx.now} WHERE id = ${o.id}`,
      sql`UPDATE waitlist SET state = 'waiting', version = version + 1 WHERE id = ${e.id}`,
    ],
    audit: { action: 'waitlist.offer_gone', target: o.id, branchId: o.branch_id },
  });

  write(app, {
    path: '/v1/offers/:id/accept',
    tag: 'waitlist',
    summary: 'Take an offered time. The time is only reserved now, so it can turn out to be gone',
    access: 'guest',
    params: () => z.object({ id }),
    body: () =>
      obj({ acceptTotal: z.number().int().min(0), acceptMax: z.number().int().min(0).optional(), acceptDeposit: z.number().int().min(0).default(0), policyId: id.nullable() }),
    handler: async (ctx, { params, body }) => {
      const { o, e } = await findOffer(ctx, params.id);
      if (o.state !== 'open' || o.expires_at <= ctx.now) throw conflict('offer_over');
      const d = await offerView(ctx, o, e);
      if (
        d.quote.total !== body.acceptTotal ||
        d.quote.totalMax !== (body.acceptMax ?? d.quote.totalMax) ||
        d.deposit !== body.acceptDeposit ||
        (d.policy?.id ?? null) !== body.policyId
      )
        throw conflict('quote_changed');
      const placed = await placeAt(ctx, d.b, d.items, o.starts, { ignoreLead: true }).catch((error) => {
        if (error instanceof ApiError && error.code === 'slot_unavailable') return null;
        throw error;
      });
      const answered = guard('offer_over', sql`EXISTS (SELECT 1 FROM waitlist_offers WHERE id = ${o.id} AND state = 'open' AND expires_at > unixepoch())`);
      if (!placed) return offerGone(ctx, o, e, answered);
      const hold = holdWrites(ctx, {
        branch: d.b,
        items: d.items,
        placement: placed.placement,
        rev: placed.rev,
        source: 'waitlist',
        holder: ctx.actor.id,
        holdSeconds: d.deposit > 0 ? DEPOSIT_HOLD_SECONDS : 60,
        policyId: d.policy?.id ?? null,
        depositRequired: d.deposit,
        clientId: e.client_id,
      });
      const link = await newLink(ctx, { id: hold.id, ends: placed.placement.end }, false);
      const terms = ctx.locale === 'en' ? d.policy?.terms_en : d.policy?.terms_id;
      return {
        status: 201,
        secret: true,
        body: { taken: false as const, visitId: hold.id, code: hold.code, state: d.deposit > 0 ? 'awaiting_deposit' : 'confirmed', token: link.token },
        write: [
          answered,
          ...hold.write,
          sql`UPDATE waitlist_offers SET state = 'claimed', visit_id = ${hold.id}, decided_at = ${ctx.now} WHERE id = ${o.id}`,
          sql`UPDATE waitlist SET state = 'claimed', version = version + 1 WHERE id = ${e.id}`,
          ...consentWrites(ctx, e.client_id, hold.id, [{ purpose: 'terms', granted: true, document: `policy:${d.policy?.id ?? 'none'}\n${terms ?? ''}` }]),
          ...link.write,
          ...(d.deposit > 0
            ? [insert('deposit_events', { id: newId('dep'), visit_id: hold.id, kind: 'requested', amount: d.deposit, actor: ctx.actor.id })]
            : confirmWrites(ctx, hold.id, 1)),
        ],
        events: [visitEvent(d.deposit > 0 ? 'visit.awaiting_deposit' : 'visit.confirmed', { id: hold.id, branch_id: d.b.id }, d.deposit > 0 ? 1 : 2)],
        replan: true,
        audit: { action: 'waitlist.claim', target: hold.id, branchId: d.b.id, detail: { offerId: o.id } },
      };
    },
  });

  write(app, {
    path: '/v1/offers/:id/move',
    tag: 'waitlist',
    summary: 'Take an offered time by moving a visit for the same services to it. The agreed price, terms and deposit stay',
    access: 'guest',
    params: () => z.object({ id }),
    body: () => obj({ visitId: id, version }),
    handler: async (ctx, { params, body }) => {
      const { o, e } = await findOffer(ctx, params.id);
      if (o.state !== 'open' || o.expires_at <= ctx.now) throw conflict('offer_over');
      const v = await movable(ctx, e);
      if (v?.id !== body.visitId) throw conflict('change_window_closed');
      const answered = guard('offer_over', sql`EXISTS (SELECT 1 FROM waitlist_offers WHERE id = ${o.id} AND state = 'open' AND expires_at > unixepoch())`);
      // The time was found for the people they asked for on the list, who may differ from those of the visit.
      const left = json<Selection[]>(e.selections, []);
      const staffIds = (await getItems(ctx, v.id)).map((i) => {
        const at = left.findIndex((s) => s.serviceId === i.service_id);
        return left.splice(at, 1)[0]?.staffId ?? null;
      });
      const move = await moveVisit(ctx, v, { start: o.starts, version: body.version, staffIds, ignoreLead: true, reason: 'client' }).catch((error) => {
        if (error instanceof ApiError && error.code === 'slot_unavailable') return null;
        throw error;
      });
      if (!move) return offerGone(ctx, o, e, answered);
      const link = await newLink(ctx, { id: v.id, ends: move.ends }, true);
      return {
        secret: true,
        body: { taken: false as const, visitId: v.id, token: link.token },
        write: [
          answered,
          ...move.write,
          sql`UPDATE waitlist_offers SET state = 'claimed', visit_id = ${v.id}, decided_at = ${ctx.now} WHERE id = ${o.id}`,
          sql`UPDATE waitlist SET state = 'claimed', version = version + 1 WHERE id = ${e.id}`,
          ...link.write,
        ],
        events: move.events,
        replan: true,
        audit: { action: 'waitlist.claim', target: v.id, branchId: o.branch_id, detail: { offerId: o.id, from: v.starts, to: move.starts } },
      };
    },
  });

  const decline = (ctx: Ctx, o: OfferRow) => ({
    body: { ok: true },
    write: [
      guard('offer_over', sql`EXISTS (SELECT 1 FROM waitlist_offers WHERE id = ${o.id} AND state = 'open')`),
      sql`UPDATE waitlist_offers SET state = 'declined', decided_at = ${ctx.now} WHERE id = ${o.id}`,
      sql`UPDATE waitlist SET state = 'waiting', version = version + 1 WHERE id = ${o.waitlist_id} AND state = 'offered'`,
    ],
    events: [passOn(o)],
    audit: { action: 'waitlist.decline', target: o.id, branchId: o.branch_id },
  });
  write(app, {
    path: '/v1/offers/:id/decline',
    tag: 'waitlist',
    summary: 'Turn an offer down. The place in line stays for other times',
    access: 'guest',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => decline(ctx, (await findOffer(ctx, params.id)).o),
  });

  write(app, {
    path: '/v1/offers/:id/leave',
    tag: 'waitlist',
    summary: 'Leave the waiting list from an offer. For someone without an account, the offer is the only way in',
    access: 'guest',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => close(ctx, (await findOffer(ctx, params.id)).e),
  });

  // ---- Reception ----
  read(app, {
    path: '/v1/branches/:branchId/waitlist',
    tag: 'waitlist',
    summary: 'The waiting list in the order people joined',
    access: 'staff',
    params: desk,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'visits.read', params.branchId);
      const { rows, more } = cut(await ctx.db.all<Listed>(listFor(ctx.now, 'w.branch_id = ?', [params.branchId], query.shown + 1)), query.shown);
      return { items: listed(ctx, rows), more };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/waitlist',
    tag: 'waitlist',
    summary: 'Put a client on the waiting list after they agree to be contacted',
    access: 'staff',
    params: desk,
    body: () =>
      obj({ ...wish(), clientId: id.nullable().default(null), contact: contact().nullable().default(null), contactOk: z.literal(true), locale: z.enum(['id', 'en']).optional() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      checkWish(ctx, b, body);
      if (!body.clientId && !body.contact) throw invalid('contact_required');
      await Promise.all([priceSelections(ctx, b.id, body.selections), body.clientId ? clientHere(ctx, b.id, body.clientId) : null]);
      const same = body.clientId ? await sameWish(ctx, b, body.clientId, body) : null;
      if (same?.entry) throw conflict('already_waiting');
      const fresh = body.clientId || !body.contact ? null : newClient(body.contact, 'reception', body.locale ?? ctx.locale);
      const clientId = body.clientId ?? fresh?.id ?? '';
      const entry = entryInsert(b, clientId, ctx.now, body);
      return {
        status: 201,
        body: { id: entry.id },
        write: [
          ...(fresh ? [fresh.write] : [guard('client_not_found', sql`EXISTS (SELECT 1 FROM clients WHERE id = ${clientId} AND merged_into IS NULL AND anonymized_at IS NULL)`)]),
          ...(same ? [same.guard] : []),
          entry.write,
        ],
        audit: { action: 'waitlist.add', target: entry.id, branchId: b.id },
      };
    },
  });

  const entryAt = async (ctx: Ctx, branchId: string, entryId: string) => {
    need(ctx, 'visits.write', branchId);
    const e = await ctx.db.one<EntryRow>(sql`SELECT * FROM waitlist WHERE id = ${entryId} AND branch_id = ${branchId}`);
    if (!e) throw notFound();
    return e;
  };

  write(app, {
    method: 'put',
    path: '/v1/branches/:branchId/waitlist/:id',
    tag: 'waitlist',
    summary: 'Change what someone waits for. They keep their turn',
    access: 'staff',
    params: deskOne,
    body: () => obj({ ...wish(), version }),
    handler: async (ctx, { params, body: { version: seen, ...w } }) => {
      const e = await entryAt(ctx, params.branchId, params.id);
      await clientHere(ctx, e.branch_id, e.client_id);
      await priceSelections(ctx, e.branch_id, w.selections);
      return changeEntry(ctx, e, w, seen);
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/waitlist/:id/close',
    tag: 'waitlist',
    summary: 'Take someone off the waiting list',
    access: 'staff',
    params: deskOne,
    handler: async (ctx, { params }) => close(ctx, await entryAt(ctx, params.branchId, params.id)),
  });

  read(app, {
    path: '/v1/branches/:branchId/waitlist/:id/times',
    tag: 'waitlist',
    summary: 'Free times that match what this person asked for',
    access: 'staff',
    params: deskOne,
    query: () => z.object({ date: localDate }),
    handler: async (ctx, { params, query }) => {
      const e = await entryAt(ctx, params.branchId, params.id);
      const b = await getBranch(ctx, e.branch_id);
      if (!isLocalDate(query.date)) throw invalid('invalid_date');
      const items = await priceSelections(ctx, b.id, json<Selection[]>(e.selections, []));
      const snap = await loadSnapshot(ctx, b, query.date, query.date);
      return {
        timeZone: b.time_zone,
        slots: startsOn(ctx, b, items, query.date, snap, {})
          .filter((p) => wants(e, p.start, b.time_zone))
          .map((p) => ({ start: p.start, end: p.end })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/waitlist/:id/offer',
    tag: 'waitlist',
    summary: 'Offer a free time by hand. Choosing someone out of order needs a reason',
    access: 'staff',
    params: deskOne,
    body: () => obj({ start: instant, version, skipReason: z.enum(['', 'unreachable', 'does_not_fit', 'agreed_by_phone']).default('') }),
    handler: async (ctx, { params, body }) => {
      const e = await entryAt(ctx, params.branchId, params.id);
      if (e.version !== body.version) throw conflict('stale_version');
      if (e.state !== 'waiting') throw conflict('offer_open');
      await clientHere(ctx, e.branch_id, e.client_id);
      const b = await getBranch(ctx, e.branch_id);
      const items = await priceSelections(ctx, b.id, json<Selection[]>(e.selections, []));
      const { placement } = await placeAt(ctx, b, items, body.start);
      if (!body.skipReason) {
        const local = toLocal(body.start, b.time_zone);
        const day = dayBounds(local.date, b.time_zone);
        const earlier = await ctx.db.all<EntryRow>(sql`
          SELECT w.* FROM waitlist w WHERE w.branch_id = ${b.id} AND w.state = 'waiting' AND (w.created_at < ${e.created_at} OR (w.created_at = ${e.created_at} AND w.id < ${e.id}))
            AND w.date_from <= ${local.date} AND w.date_to >= ${local.date}
            AND NOT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.waitlist_id = w.id AND o.starts >= ${day.start} AND o.starts = ${body.start}) ORDER BY w.created_at LIMIT 50`);
        if (earlier.some((x) => wants(x, body.start, b.time_zone))) throw conflict('earlier_in_line');
      }
      return {
        status: 201,
        body: { ok: true },
        write: await offerWrites(ctx, b, e, body.start, placement.end, `offer:${ctx.requestId}`, openAt(ctx, b, body.start)),
        audit: { action: 'waitlist.offer', target: e.id, branchId: b.id, detail: { starts: body.start, skipped: body.skipReason } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/offers/:id/decline',
    tag: 'waitlist',
    summary: 'Record that the client turned the offer down by phone or message',
    access: 'staff',
    params: deskOne,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.write', params.branchId);
      const o = await ctx.db.one<OfferRow>(sql`SELECT * FROM waitlist_offers WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!o) throw notFound();
      return decline(ctx, o);
    },
  });
}
