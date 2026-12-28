import { addDays, type BookingPolicy, cancelOutcome, daysBetween, isLocalDate, toInstant, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { conflict, invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, lazy, localDate, obj, read, text, write } from '../core/router.ts';
import { clientHere } from './accounts.ts';
import { consentWrites, contact, newClient, quoteView } from './booking.ts';
import { type BranchRow, currentPolicy, getBranch } from './branches.ts';
import { versionsById } from './catalog.ts';
import { SUGGESTED_POLICY } from './defaults.ts';
import {
  assertShown,
  claimWrites,
  loadSnapshot,
  manyVisits,
  type PlannedVisit,
  type PricedItem,
  placeIn,
  priceItem,
  priceSelections,
  revisionGuard,
  type Snapshot,
  selections,
  shownPrice,
  startsOn,
} from './engine.ts';
import { forgone, heldGuard, type ItemRow, lateMove, lostFee, movedFee, newLink, type VisitRow, visitEvent } from './visits.ts';

/** One day is read for each occurrence, so what is ahead of a series stays within what a single request may do. */
export const MAX_OCCURRENCES = 12;
/** Dates are numbered on when a series goes on, which it can do for years. */
const MAX_INDEX = 499;
const MAX_AHEAD = 366;

type Problem = 'closed' | 'full' | 'past' | 'too_far';

interface Planned {
  index: number;
  date: string;
  start: number;
  end: number | null;
  problem: Problem | null;
  /** The closure behind a "closed" day, in the outlet's own words. */
  reason: { id: string; en: string } | null;
  /** Other times on the same day. */
  others: number[];
}

/** Check a list of local starts, one day at a time, and suggest the closest times where one does not fit. */
async function plan(
  ctx: Ctx,
  b: BranchRow,
  items: readonly PricedItem[] | ((index: number) => readonly PricedItem[]),
  wanted: readonly { index: number; start: number }[],
  ignoreVisits: readonly string[] = [],
): Promise<{ rows: Planned[]; snaps: Map<number, Snapshot> }> {
  const today = toLocal(ctx.now, b.time_zone).date;
  const dates = wanted.map((w) => toLocal(w.start, b.time_zone).date);
  const closures = await ctx.db.all<{ date_from: string; date_to: string; reason_id: string; reason_en: string }>(sql`
    SELECT date_from, date_to, reason_id, reason_en FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= ${today} ORDER BY date_from LIMIT 200`);
  const loaded = await Promise.all(dates.map((d) => (d < today || daysBetween(today, d) > MAX_AHEAD ? null : loadSnapshot(ctx, b, d, d, { ignoreVisits }))));
  const snaps = new Map<number, Snapshot>();
  const rows = wanted.map((w, n): Planned => {
    const date = dates[n] ?? today;
    const snap = loaded[n];
    const base = { index: w.index, date, start: w.start, end: null, reason: null, others: [] };
    if (w.start < ctx.now - 300) return { ...base, problem: 'past' };
    if (!snap) return { ...base, problem: 'too_far' };
    snaps.set(w.index, snap);
    const closed = closures.find((c) => c.date_from <= date && date <= c.date_to);
    if (closed) return { ...base, problem: 'closed', reason: { id: closed.reason_id, en: closed.reason_en } };
    const list = typeof items === 'function' ? items(w.index) : items;
    const p = placeIn(b, list, w.start, snap);
    if (p) return { ...base, end: p.end, problem: null };
    const free = startsOn(ctx, b, list, date, snap, { ignoreLead: true }).map((x) => x.start);
    const others = free.sort((x, y) => Math.abs(x - w.start) - Math.abs(y - w.start)).slice(0, 4);
    return {
      ...base,
      problem: free.length ? 'full' : snap.resources.some((r) => r.kind === 'person' && r.windows.length) ? 'full' : 'closed',
      others: others.sort((x, y) => x - y),
    };
  });
  return { rows, snaps };
}

const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const occurrence = lazy(() =>
  obj({
    index: z.number().int().min(0).max(MAX_INDEX),
    start: instant,
  }),
);
const occurrences = lazy(() =>
  z
    .array(occurrence())
    .min(1)
    .max(MAX_OCCURRENCES)
    .refine((l) => new Set(l.map((x) => x.index)).size === l.length),
);

export interface SeriesVisit extends VisitRow {
  rules: string | null;
  deposit: number;
  /** The fee that a late move left open. */
  moved: number;
}

/** The visits of a series or a group, with what is needed to move or end them together. */
export async function visitsTogether(ctx: Ctx, branchId: string, by: 'series_id' | 'party_id', target: string): Promise<SeriesVisit[]> {
  const rows = await ctx.db.all<SeriesVisit>({
    sql: `SELECT v.*, p.rules, ${movedFee('v.id')} AS moved, (SELECT COALESCE(SUM(CASE WHEN kind = 'verified' THEN amount WHEN kind IN ('applied','released','withheld','disputed') THEN -amount ELSE 0 END), 0) FROM deposit_events WHERE visit_id = v.id) AS deposit
    FROM visits v LEFT JOIN policies p ON p.id = v.policy_id WHERE v.${by} = ? AND v.branch_id = ? ORDER BY v.series_index, v.starts, v.rowid`,
    args: [target, branchId],
  });
  if (!rows.length) throw notFound();
  return rows;
}

const outcomeOf = (ctx: Ctx, v: SeriesVisit, reason: 'client' | 'salon') =>
  cancelOutcome({ policy: json<BookingPolicy>(v.rules, SUGGESTED_POLICY), startsAt: v.starts, now: ctx.now, quoteTotal: v.quote_total, depositVerified: v.deposit, reason });

/** Can this visit still be ended with the others, and what would that cost now? */
export const endingOf = (ctx: Ctx, v: SeriesVisit) => ({
  changeable: v.state === 'confirmed' && v.starts > ctx.now,
  fee: { client: outcomeOf(ctx, v, 'client').fee, salon: 0 },
  lost: { client: lostFee('client', outcomeOf(ctx, v, 'client').fee, v.moved), salon: lostFee('salon', outcomeOf(ctx, v, 'client').fee, v.moved) },
});

const sameVersions = (list: readonly SeriesVisit[]): Guard =>
  guard(
    'stale_version',
    sql`(SELECT COUNT(*) FROM visits v JOIN json_each(${JSON.stringify(list.map((v) => [v.id, v.version]))}) j ON v.id = json_extract(j.value, '$[0]') AND v.version = json_extract(j.value, '$[1]') AND v.state = 'confirmed') = ${list.length}`,
  );

/** Cancel several visits in one go, each under the terms it was booked with. */
export async function cancelTogether(
  ctx: Ctx,
  list: readonly SeriesVisit[],
  body: { reason: 'client' | 'salon'; acceptFee: number },
  audit: { action: string; target: string; branchId: string; detail: Record<string, unknown> },
) {
  const outcomes = await Promise.all(
    list.map(async (v) => {
      const lost = lostFee(body.reason, outcomeOf(ctx, v, 'client').fee, v.moved);
      const waiver = await forgone(ctx, v, lost);
      const o = outcomeOf(ctx, v, body.reason);
      return { v, o: waiver.waits ? { ...o, refundable: 0 } : o, lost, waiver };
    }),
  );
  const waiting = JSON.stringify(outcomes.filter((x) => x.waiver.waits).map((x) => x.v.id));
  const fee = outcomes.reduce((a, x) => a + x.o.fee, 0);
  if (fee !== body.acceptFee) throw conflict('fee_changed', { fee });
  const ids = JSON.stringify(list.map((v) => v.id));
  const withFee = JSON.stringify(outcomes.filter((x) => x.o.fee > 0).map((x) => x.v.id));
  const deposits = outcomes.flatMap(({ v, o }) =>
    (
      [
        ['released', o.refundable],
        ['withheld', o.withheld],
      ] as const
    )
      .filter(([, amount]) => amount > 0)
      .map(([kind, amount]) => [newId('dep'), v.id, kind, amount, ctx.actor.id]),
  );
  const writes: (Statement | Guard)[] = [
    sameVersions(list),
    ...list.map((v) => heldGuard(v.id, v.deposit)),
    sql`UPDATE visits SET state = 'cancelled', closed_at = ${ctx.now}, close_reason = ${body.reason}, version = version + 1 WHERE id IN (SELECT value FROM json_each(${ids}))`,
    ...insertMany('deposit_events', ['id', 'visit_id', 'kind', 'amount', 'actor'], deposits),
    ...outcomes.flatMap((x) => x.waiver.write),
    sql`UPDATE package_uses SET state = CASE WHEN visit_id IN (SELECT value FROM json_each(${withFee})) THEN 'used' ELSE 'released' END, decided_at = ${ctx.now} WHERE visit_id IN (SELECT value FROM json_each(${ids})) AND visit_id NOT IN (SELECT value FROM json_each(${waiting})) AND state = 'reserved'`,
    sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'cancelled' WHERE visit_id IN (SELECT value FROM json_each(${ids})) AND state = 'open'`,
    ...insertMany(
      'visit_events',
      ['visit_id', 'at', 'actor', 'kind', 'detail'],
      outcomes.map(({ v, o, lost }) => [
        v.id,
        ctx.now,
        ctx.actor.id,
        'cancelled',
        JSON.stringify({ reason: body.reason, fee: o.fee, exempt: 0, note: '', ...(lost ? { forgone: lost } : {}) }),
      ]),
    ),
  ];
  return {
    body: { cancelled: list.length, fee, waits: outcomes.filter((x) => x.waiver.waits).length },
    write: writes,
    events: list.map((v) => visitEvent('visit.cancelled', v, v.version + 1, { by: body.reason, starts: v.starts })),
    audit: { ...audit, detail: { ...audit.detail, visits: list.length, fee, forgone: outcomes.reduce((a, x) => a + x.lost, 0) } },
  };
}

/** Place every agreed date. If one of them is gone, nothing is booked. */
async function bookDates(
  ctx: Ctx,
  b: BranchRow,
  items: readonly PricedItem[],
  dates: readonly { index: number; start: number }[],
  each: { policyId: string | null; clientId: string; seriesId: string; note: string },
) {
  const { rows, snaps } = await plan(ctx, b, items, dates);
  const bad = rows.filter((r) => r.problem);
  if (bad.length) throw conflict('series_conflict', { occurrences: bad });
  const planned = rows.map((r): PlannedVisit => {
    const placement = placeIn(b, items, r.start, snaps.get(r.index) as Snapshot);
    if (!placement) throw conflict('slot_unavailable');
    return { items, placement, clientId: each.clientId, note: each.note, seriesId: each.seriesId, seriesIndex: r.index };
  });
  return manyVisits(ctx, b, Math.min(...[...snaps.values()].map((s) => s.rev)), each.policyId, planned);
}

const termsOf = (ctx: Ctx, policy: { id: string } | null | undefined, clientId: string, visitId: string | null) =>
  policy ? consentWrites(ctx, clientId, visitId, [{ purpose: 'terms', granted: true, document: `policy:${policy.id}\nexplained at the desk for the series` }]) : [];

export function seriesRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/series/preview',
    post: true,
    tag: 'series',
    summary: 'Every date of a repeating visit at the same local time, with holidays and clashes shown before anything is saved',
    access: 'staff',
    params: branch,
    body: () =>
      obj({
        selections: selections(),
        date: localDate,
        minute: z.number().int().min(0).max(1439),
        everyDays: z.number().int().min(1).max(180),
        occurrences: z.number().int().min(1).max(MAX_OCCURRENCES),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      if (!isLocalDate(body.date)) throw invalid('invalid_date');
      const b = await getBranch(ctx, params.branchId);
      const items = await priceSelections(ctx, b.id, body.selections);
      const wanted = Array.from({ length: body.occurrences }, (_, index) => ({ index, start: toInstant(addDays(body.date, index * body.everyDays), body.minute, b.time_zone) }));
      const { rows } = await plan(ctx, b, items, wanted);
      return { timeZone: b.time_zone, each: quoteView(items), occurrences: rows };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/series',
    tag: 'series',
    summary: 'Book the agreed dates of a repeating visit. Dates left out are skipped. If one of the agreed dates is gone, nothing is booked',
    access: 'staff',
    params: branch,
    body: () =>
      obj({
        selections: selections(),
        everyDays: z.number().int().min(1).max(180),
        occurrences: occurrences(),
        ...shownPrice(),
        clientId: id.nullable().default(null),
        contact: contact().nullable().default(null),
        note: text(500).default(''),
        termsExplained: z.literal(true),
        locale: z.enum(['id', 'en']).optional(),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      if (body.occurrences.length < 2) throw invalid('series_too_short');
      if (!body.clientId && !body.contact) throw invalid('contact_required');
      const b = await getBranch(ctx, params.branchId);
      const [items, policy] = await Promise.all([priceSelections(ctx, b.id, body.selections), currentPolicy(ctx, b.id)]);
      assertShown(items, body);
      if (body.clientId) await clientHere(ctx, b.id, body.clientId);
      const fresh = body.clientId || !body.contact ? null : newClient(body.contact, 'reception', body.locale ?? ctx.locale);
      const clientId = body.clientId ?? fresh?.id ?? '';
      const seriesId = newId('ser');
      const many = await bookDates(ctx, b, items, body.occurrences, { policyId: policy?.id ?? null, clientId, seriesId, note: body.note });
      const last = many.visits.at(-1);
      const link = await newLink(ctx, { id: many.visits[0]?.id ?? '', ends: last?.ends ?? ctx.now }, false);
      return {
        status: 201,
        secret: true,
        body: { seriesId, visits: many.visits, token: link.token },
        write: [
          ...(fresh ? [fresh.write] : []),
          insert('series', {
            id: seriesId,
            branch_id: b.id,
            client_id: clientId,
            every_days: body.everyDays,
            occurrences: many.visits.length,
            created_by: ctx.actor.id,
            created_at: ctx.now,
          }),
          ...many.write,
          ...termsOf(ctx, policy, clientId, many.visits[0]?.id ?? null),
          ...link.write,
        ],
        events: many.visits.map((v) => visitEvent('visit.confirmed', { id: v.id, branch_id: b.id }, 2)),
        replan: true,
        audit: { action: 'series.create', target: seriesId, branchId: b.id, detail: { visits: many.visits.length, everyDays: body.everyDays } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/series/:id/more',
    tag: 'series',
    summary: 'Let a repeating visit go on: book more dates after the last one, at the price of today',
    access: 'staff',
    params: one,
    body: () =>
      obj({
        /** The last date on screen, so that two people cannot both add the same ones. */
        after: z.number().int().min(0).max(MAX_INDEX),
        selections: selections(),
        occurrences: occurrences(),
        ...shownPrice(),
        termsExplained: z.literal(true),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const [items, policy, visits] = await Promise.all([priceSelections(ctx, b.id, body.selections), currentPolicy(ctx, b.id), visitsTogether(ctx, b.id, 'series_id', params.id)]);
      assertShown(items, body);
      const last = visits.at(-1);
      if (!last?.client_id || last.series_index !== body.after) throw conflict('stale_version');
      const ahead = visits.filter((v) => v.state === 'confirmed' && v.starts > ctx.now).length;
      if (ahead + body.occurrences.length > MAX_OCCURRENCES) throw conflict('series_too_long', { limit: MAX_OCCURRENCES });
      if (body.occurrences.some((o) => o.index <= body.after)) throw invalid('invalid_reference');
      await clientHere(ctx, b.id, last.client_id);
      const many = await bookDates(ctx, b, items, body.occurrences, { policyId: policy?.id ?? null, clientId: last.client_id, seriesId: params.id, note: '' });
      return {
        status: 201,
        body: { visits: many.visits },
        write: [
          guard('stale_version', sql`(SELECT MAX(series_index) FROM visits WHERE series_id = ${params.id}) = ${body.after}`),
          ...many.write,
          ...termsOf(ctx, policy, last.client_id, many.visits[0]?.id ?? null),
        ],
        events: many.visits.map((v) => visitEvent('visit.confirmed', { id: v.id, branch_id: b.id }, 2)),
        replan: true,
        audit: { action: 'series.extend', target: params.id, branchId: b.id, detail: { visits: many.visits.length } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/series/:id',
    tag: 'series',
    summary: 'All visits of a series with the fee each would carry if cancelled now',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      const [b, visits, series] = await Promise.all([
        getBranch(ctx, params.branchId),
        visitsTogether(ctx, params.branchId, 'series_id', params.id),
        ctx.db.one<{ every_days: number }>(sql`SELECT every_days FROM series WHERE id = ${params.id}`),
      ]);
      const ahead = visits.filter((v) => v.state === 'confirmed' && v.starts > ctx.now).length;
      return {
        timeZone: b.time_zone,
        everyDays: series?.every_days ?? 28,
        /** How many dates can still be added. */
        room: Math.max(0, MAX_OCCURRENCES - ahead),
        visits: visits.map((v) => ({
          id: v.id,
          index: v.series_index,
          code: v.code,
          state: v.state,
          starts: v.starts,
          ends: v.ends,
          version: v.version,
          ...endingOf(ctx, v),
        })),
        salonWaits: !can(ctx, 'visits.override', params.branchId),
      };
    },
  });

  /** This visit and the ones after it that have not started. Earlier and finished visits are never touched. */
  const following = async (ctx: Ctx, branchId: string, seriesId: string, from: number) => {
    const all = await visitsTogether(ctx, branchId, 'series_id', seriesId);
    const list = all.filter((v) => (v.series_index ?? 0) >= from && v.state === 'confirmed' && v.starts > ctx.now);
    if (!list.length) throw conflict('nothing_to_change');
    return list;
  };

  const agreed = async (ctx: Ctx, visits: readonly SeriesVisit[]) => {
    const rows = await ctx.db.all<ItemRow & { visit_id: string }>(sql`
      SELECT i.*, NULL AS staff_name FROM visit_items i WHERE i.visit_id IN (SELECT value FROM json_each(${JSON.stringify(visits.map((v) => v.id))})) ORDER BY i.visit_id, i.seq`);
    const versions = await versionsById(ctx, [...new Set(rows.map((r) => r.service_version_id))]);
    return new Map(
      visits.map((v) => {
        const own = rows.filter((r) => r.visit_id === v.id);
        const items = own.map((i) => {
          const found = versions.find((x) => x.id === i.service_version_id);
          if (!found) throw notFound();
          return priceItem(found, { serviceId: i.service_id, optionIds: json<string[]>(i.options, []), staffId: i.preferred_staff_id });
        });
        return [v.series_index ?? 0, { visit: v, own, items }] as const;
      }),
    );
  };

  read(app, {
    path: '/v1/branches/:branchId/series/:id/move-preview',
    post: true,
    tag: 'series',
    summary: 'What happens when this and the following visits move to another time or a number of days',
    access: 'staff',
    params: one,
    body: () => obj({ from: z.number().int().min(0), minute: z.number().int().min(0).max(1439), days: z.number().int().min(-60).max(60) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const list = await following(ctx, b.id, params.id, body.from);
      const detail = await agreed(ctx, list);
      const wanted = list.map((v) => ({ index: v.series_index ?? 0, start: toInstant(addDays(toLocal(v.starts, b.time_zone).date, body.days), body.minute, b.time_zone) }));
      const { rows } = await plan(
        ctx,
        b,
        (i) => detail.get(i)?.items ?? [],
        wanted,
        list.map((v) => v.id),
      );
      return { timeZone: b.time_zone, occurrences: rows.map((r) => ({ ...r, was: list.find((v) => v.series_index === r.index)?.starts ?? null })) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/series/:id/move',
    tag: 'series',
    summary: 'Move the agreed visits of a series together. Visits left out keep their time',
    access: 'staff',
    params: one,
    body: () => obj({ from: z.number().int().min(0), occurrences: occurrences(), reason: z.string().trim().min(1).max(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const chosen = new Map(body.occurrences.map((o) => [o.index, o.start]));
      const list = (await following(ctx, b.id, params.id, body.from)).filter((v) => chosen.has(v.series_index ?? 0));
      if (list.length !== chosen.size) throw conflict('stale_version');
      const detail = await agreed(ctx, list);
      const ids = list.map((v) => v.id);
      const { rows, snaps } = await plan(ctx, b, (i) => detail.get(i)?.items ?? [], body.occurrences, ids);
      const bad = rows.filter((r) => r.problem);
      if (bad.length) throw conflict('series_conflict', { occurrences: bad });
      const moves = rows.map((r) => {
        const d = detail.get(r.index);
        const placement = d && placeIn(b, d.items, r.start, snaps.get(r.index) as Snapshot);
        if (!d || !placement) throw conflict('slot_unavailable');
        return { ...d, placement };
      });
      const inIds = JSON.stringify(ids);
      const claims = moves.flatMap((m) =>
        claimWrites(
          b.id,
          m.visit.id,
          m.own.map((i) => i.id),
          m.placement,
        ),
      );
      const first = claims[0];
      return {
        body: { moved: moves.length },
        write: [
          revisionGuard(Math.min(...[...snaps.values()].map((s) => s.rev))),
          sameVersions(list),
          sql`DELETE FROM claims WHERE visit_id IN (SELECT value FROM json_each(${inIds}))`,
          sql`UPDATE visits SET starts = json_extract(j.value, '$[1]'), ends = json_extract(j.value, '$[2]'), version = version + 1
            FROM json_each(${JSON.stringify(moves.map((m) => [m.visit.id, m.placement.start, m.placement.end]))}) j WHERE visits.id = json_extract(j.value, '$[0]')`,
          sql`UPDATE visit_items SET staff_id = json_extract(j.value, '$[1]'), starts = json_extract(j.value, '$[2]'), ends = json_extract(j.value, '$[3]')
            FROM json_each(${JSON.stringify(moves.flatMap((m) => m.own.map((i, n) => [i.id, m.placement.items[n]?.person ?? null, m.placement.items[n]?.start ?? m.placement.start, m.placement.items[n]?.end ?? m.placement.end])))}) j WHERE visit_items.id = json_extract(j.value, '$[0]')`,
          // One statement for all claims keeps the batch short.
          ...(first ? [{ sql: first.sql, args: [JSON.stringify(claims.flatMap((c) => JSON.parse(String(c.args[0])) as unknown[]))] }] : []),
          ...insertMany(
            'visit_events',
            ['visit_id', 'at', 'actor', 'kind', 'detail'],
            moves.map((m) => [
              m.visit.id,
              ctx.now,
              ctx.actor.id,
              'moved',
              JSON.stringify({
                fromStarts: m.visit.starts,
                toStarts: m.placement.start,
                reason: body.reason,
                ...lateMove(ctx, m.visit, json<BookingPolicy>(m.visit.rules, SUGGESTED_POLICY), m.placement.start),
              }),
            ]),
          ),
          sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'moved' WHERE visit_id IN (SELECT value FROM json_each(${inIds})) AND state = 'open'`,
        ],
        events: moves.map((m) => visitEvent('visit.moved', m.visit, m.visit.version + 1, { from: m.visit.starts, to: m.placement.start, by: 'staff' })),
        replan: true,
        audit: { action: 'series.move', target: params.id, branchId: b.id, detail: { from: body.from, visits: moves.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/series/:id/cancel',
    tag: 'series',
    summary: 'Cancel this and the following visits of a series under the terms each was booked with',
    access: 'staff',
    params: one,
    body: () => obj({ from: z.number().int().min(0), reason: z.enum(['client', 'salon']), acceptFee: z.number().int().min(0) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const list = await following(ctx, params.branchId, params.id, body.from);
      return cancelTogether(ctx, list, body, { action: 'series.cancel', target: params.id, branchId: params.branchId, detail: { from: body.from } });
    },
  });
}
