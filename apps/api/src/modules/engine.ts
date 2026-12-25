import {
  addDays,
  dayBounds,
  daysBetween,
  findStarts,
  type Interval,
  type ItemPlan,
  isLocalDate,
  mergeIntervals,
  type Placement,
  place,
  type ResourceState,
  type StagePlan,
  subtractIntervals,
  toInstant,
  toLocal,
  weekday,
} from '@tbl/domain';
import * as z from 'zod';
import type { Ctx } from '../core/context.ts';
import { newId, randomCode } from '../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type SqlValue, type Statement, sql } from '../core/db.ts';
import { conflict, invalid } from '../core/errors.ts';
import { id, lazy, obj } from '../core/router.ts';
import type { BranchRow } from './branches.ts';
import { publishedServices, type VersionRow } from './catalog.ts';

/** One requested service with its options and, optionally, a chosen professional. */
export const selection = lazy(() =>
  obj({
    serviceId: id,
    optionIds: z.array(id).max(12).default([]),
    staffId: id.nullable().default(null),
  }),
);
export const selections = lazy(() => z.array(selection()).min(1).max(5));
export type Selection = z.output<ReturnType<typeof selection>>;

/** The price that was on the screen. When it changed in the meantime, whoever books sees the new one before anything is saved. */
export const shownPrice = lazy(() => ({ acceptTotal: z.number().int().min(0).optional(), acceptMax: z.number().int().min(0).optional() }));
export function assertShown(items: readonly PricedItem[], shown: { acceptTotal?: number | undefined; acceptMax?: number | undefined }): void {
  const sum = (key: 'price' | 'priceMax') => items.reduce((a, i) => a + i[key], 0);
  if ((shown.acceptTotal ?? sum('price')) !== sum('price') || (shown.acceptMax ?? sum('priceMax')) !== sum('priceMax')) throw conflict('quote_changed');
}

export interface PricedItem {
  selection: Selection;
  version: VersionRow;
  price: number;
  priceMax: number;
  minutes: number;
  /** Stages with chosen options folded in. */
  stages: (VersionRow['stages'][number] & { offset: number })[];
}

/** Check options and work out price and time. Compatibility is always decided here, never in the browser. */
export function priceItem(version: VersionRow, sel: Selection): PricedItem {
  const chosen = [...new Set(sel.optionIds)].map((o) => {
    const found = version.options.find((x) => x.id === o);
    if (!found) throw invalid('option_unavailable', { optionId: o });
    return found;
  });
  for (const o of chosen) {
    if (o.excludes.some((x) => chosen.some((c) => c.id === x))) throw invalid('options_incompatible');
    if (o.groupKey && chosen.some((c) => c !== o && c.groupKey === o.groupKey)) throw invalid('options_incompatible');
  }
  for (const group of new Set(version.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey))) {
    if (!chosen.some((c) => c.groupKey === group)) throw invalid('option_required', { group });
  }
  const delta = chosen.reduce((a, o) => a + o.priceDelta, 0);
  const extra = new Map<string, number>();
  for (const o of chosen) extra.set(o.stageKind, (extra.get(o.stageKind) ?? 0) + o.minutesDelta);
  let offset = 0;
  const stages = version.stages.map((s) => {
    const minutes = s.minutes + (extra.get(s.kind) ?? 0);
    // Added time goes to the first stage of its kind only.
    extra.delete(s.kind);
    const out = { ...s, minutes, offset };
    offset += minutes;
    return out;
  });
  return {
    selection: sel,
    version,
    price: Math.max(0, version.price_min + delta),
    priceMax: Math.max(0, version.price_max + delta),
    minutes: stages.filter((s) => s.kind !== 'cleanup').reduce((a, s) => a + s.minutes, 0),
    stages,
  };
}

export async function priceSelections(ctx: Ctx, branchId: string, list: readonly Selection[]): Promise<PricedItem[]> {
  const versions = await publishedServices(ctx, branchId, [...new Set(list.map((s) => s.serviceId))]);
  return list.map((sel) => {
    const v = versions.find((x) => x.service_id === sel.serviceId);
    if (!v) throw invalid('service_unavailable', { serviceId: sel.serviceId });
    return priceItem(v, sel);
  });
}

export interface Snapshot {
  rev: number;
  resources: ResourceState[];
  /** serviceId -> staff ids qualified on every date of the snapshot. */
  skills: Map<string, string[]>;
  /** The same for one of its dates, because a skill can start or end within a run of days. */
  skillsOn(date: string): Map<string, string[]>;
}

interface PersonRule {
  staff_id: string;
  weekday: number;
  kind: string;
  starts: number;
  ends: number;
  valid_from: string;
  valid_to: string | null;
}

/** Everything the engine needs for a run of days in one outlet, in a fixed number of indexed queries. */
export async function loadSnapshot(ctx: Ctx, b: BranchRow, from: string, to: string, opts: { ignoreVisits?: readonly string[] } = {}): Promise<Snapshot> {
  const zone = b.time_zone;
  const lo = dayBounds(from, zone).start;
  const hi = dayBounds(to, zone).end;
  // Travel time reaches across midnight. A claim lasts less than a day.
  const ignore = JSON.stringify(opts.ignoreVisits ?? []);
  const [orgRows, hours, closures, units, rules, exceptions, skills, claims, blocks] = (await ctx.db.many([
    sql`SELECT scheduling_rev AS rev, travel_minutes AS travel FROM org`,
    sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id}`,
    sql`SELECT date_from, date_to FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= ${from} AND date_from <= ${to}`,
    sql`SELECT r.id, r.kind, r.capabilities,
          (SELECT MIN(created_at) FROM resets x WHERE x.resource_id = r.id AND x.state = 'open' AND x.mandatory = 1) AS reset
        FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE a.branch_id = ${b.id} AND a.active = 1 AND r.condition NOT IN ('fault','retired') ORDER BY r.sort, r.id`,
    sql`SELECT staff_id, weekday, kind, starts, ends, valid_from, valid_to FROM roster_rules WHERE branch_id = ${b.id} AND valid_from <= ${to} AND (valid_to IS NULL OR valid_to >= ${from})`,
    sql`SELECT staff_id, date, kind, starts, ends FROM roster_exceptions WHERE branch_id = ${b.id} AND date BETWEEN ${from} AND ${to}`,
    sql`SELECT k.staff_id, k.service_id, k.valid_from, k.valid_to FROM staff_skills k JOIN staff s ON s.id = k.staff_id WHERE k.branch_id = ${b.id} AND s.status = 'active' ORDER BY k.staff_id`,
    sql`SELECT c.resource_id, c.branch_id, c.starts, c.ends, CASE v.state WHEN 'in_service' THEN v.started_at END AS began, v.starts AS visit_starts, v.ends AS visit_ends FROM assignments a JOIN claims c ON c.resource_id = a.resource_id AND c.ends > ${lo} - (SELECT travel_minutes * 60 FROM org)
          AND c.ends < ${hi + 86_400} + (SELECT travel_minutes * 60 FROM org)
        JOIN visits v ON v.id = c.visit_id
        WHERE a.branch_id = ${b.id} AND c.starts < ${hi} + (SELECT travel_minutes * 60 FROM org) AND (v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > ${ctx.now}))
          AND v.id NOT IN (SELECT value FROM json_each(${ignore}))`,
    sql`SELECT k.resource_id, k.starts, k.ends FROM assignments a JOIN blocks k ON k.resource_id = a.resource_id WHERE a.branch_id = ${b.id} AND k.released_at IS NULL AND k.ends > ${lo} AND k.starts < ${hi}`,
  ])) as [
    { rev: number; travel: number }[],
    { weekday: number; opens: number; closes: number }[],
    { date_from: string; date_to: string }[],
    { id: string; kind: ResourceState['kind']; capabilities: string; reset: number | null }[],
    PersonRule[],
    { staff_id: string; date: string; kind: string; starts: number; ends: number }[],
    { staff_id: string; service_id: string; valid_from: string; valid_to: string | null }[],
    { resource_id: string; branch_id: string; starts: number; ends: number; began: number | null; visit_starts: number; visit_ends: number }[],
    { resource_id: string; starts: number; ends: number }[],
  ];

  const open: Interval[] = [];
  const work = new Map<string, Interval[]>();
  const off = new Map<string, Interval[]>();
  const push = (m: Map<string, Interval[]>, k: string, v: Interval) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (let i = 0; i <= daysBetween(from, to); i++) {
    const date = addDays(from, i);
    const day = weekday(date);
    const at = (minute: number) => toInstant(date, minute, zone);
    if (!closures.some((c) => c.date_from <= date && date <= c.date_to)) {
      for (const h of hours) if (h.weekday === day) open.push({ start: at(h.opens), end: at(h.closes) });
    }
    const replaced = new Set(exceptions.filter((e) => e.date === date).map((e) => e.staff_id));
    const rows = [
      ...rules.filter((r) => r.weekday === day && r.valid_from <= date && (!r.valid_to || r.valid_to >= date) && !replaced.has(r.staff_id)),
      ...exceptions.filter((e) => e.date === date),
    ];
    for (const r of rows) push(r.kind === 'work' ? work : off, r.staff_id, { start: at(r.starts), end: at(r.ends) });
  }
  const openHours = mergeIntervals(open);
  const travel = (orgRows[0]?.travel ?? 0) * 60;
  const busy = new Map<string, Interval[]>();
  for (const c of claims) {
    const reach = c.branch_id === b.id ? 0 : travel;
    // Work under way holds its first units from the real start, and its last ones until it is really done.
    const start = c.began !== null && c.starts <= c.visit_starts ? Math.min(c.began, c.starts) : c.starts;
    const end = c.began !== null && c.ends >= c.visit_ends && c.ends <= ctx.now ? ctx.now + 900 : c.ends;
    push(busy, c.resource_id, { start: start - reach, end: end + reach });
  }
  for (const k of blocks) push(busy, k.resource_id, { start: k.starts, end: k.ends });
  const resources = units.map((u): ResourceState => {
    const own = busy.get(u.id) ?? [];
    // An unfinished mandatory reset keeps the unit occupied for now, whatever the plan said.
    if (u.reset !== null) own.push({ start: u.reset - 1, end: ctx.now + 900 });
    return {
      id: u.id,
      kind: u.kind,
      capabilities: json<string[]>(u.capabilities, []),
      windows: u.kind === 'person' ? clip(subtractIntervals(work.get(u.id) ?? [], off.get(u.id) ?? []), openHours) : openHours,
      busy: own,
    };
  });
  const qualified = (first: string, last: string) => {
    const map = new Map<string, string[]>();
    for (const s of skills) {
      if (s.valid_from > first || (s.valid_to && s.valid_to < last)) continue;
      const list = map.get(s.service_id);
      if (list) list.push(s.staff_id);
      else map.set(s.service_id, [s.staff_id]);
    }
    return map;
  };
  return { rev: orgRows[0]?.rev ?? 0, resources, skills: qualified(from, to), skillsOn: (date) => qualified(date, date) };
}

function clip(list: readonly Interval[], bounds: readonly Interval[]): Interval[] {
  return list.flatMap((a) =>
    bounds.flatMap((b) => {
      const start = Math.max(a.start, b.start);
      const end = Math.min(a.end, b.end);
      return start < end ? [{ start, end }] : [];
    }),
  );
}

export function plans(items: readonly PricedItem[], snap: Snapshot): ItemPlan[] {
  return items.map((it, i) => {
    const qualified = snap.skills.get(it.version.service_id) ?? [];
    const wanted = it.selection.staffId;
    return {
      key: String(i),
      clientMinutes: it.minutes,
      people: wanted ? qualified.filter((q) => q === wanted) : qualified,
      stages: it.stages.map((s): StagePlan => ({ offset: s.offset, minutes: s.minutes, needs: s.needs })),
    };
  });
}

export interface SearchOptions {
  /** Staff may book sooner than the public lead time. */
  ignoreLead?: boolean;
  ignoreVisits?: readonly string[];
  limit?: number;
  /** Insist on these units, for example the lane a receptionist dropped a visit into. */
  pins?: readonly string[];
}

function pinned(snap: Snapshot, pins: readonly string[] | undefined): Snapshot {
  if (!pins?.length) return snap;
  const kinds = new Set(snap.resources.filter((r) => pins.includes(r.id)).map((r) => r.kind));
  return { ...snap, resources: snap.resources.filter((r) => r.kind === 'person' || !kinds.has(r.kind) || pins.includes(r.id)) };
}

/** Feasible starts on one local date. */
export async function searchDay(
  ctx: Ctx,
  b: BranchRow,
  items: readonly PricedItem[],
  date: string,
  opts: SearchOptions = {},
): Promise<{ placements: Placement[]; snap: Snapshot }> {
  assertDate(ctx, b, date);
  const snap = pinned(await loadSnapshot(ctx, b, date, date, opts), opts.pins);
  return { placements: startsOn(ctx, b, items, date, snap, opts), snap };
}

export function assertDate(ctx: Ctx, b: BranchRow, date: string): void {
  if (!isLocalDate(date)) throw invalid('invalid_date');
  const today = toLocal(ctx.now, b.time_zone).date;
  if (date < today) throw invalid('date_past');
  if (daysBetween(today, date) > b.horizon_days) throw invalid('date_too_far', { horizonDays: b.horizon_days });
}

/** Clients choose from the times on offer. Only the desk may book in between them. */
export function assertOffered(b: BranchRow, start: number): void {
  const { date, minute } = toLocal(start, b.time_zone);
  if (minute % b.slot_minutes !== 0 || toInstant(date, minute, b.time_zone) !== start) throw invalid('start_not_offered');
}

export function startsOn(ctx: Ctx, b: BranchRow, items: readonly PricedItem[], date: string, snap: Snapshot, opts: SearchOptions): Placement[] {
  const earliest = ctx.now + (opts.ignoreLead ? 0 : b.lead_minutes * 60);
  const candidates: number[] = [];
  for (let m = 0; m < 1440; m += b.slot_minutes) {
    const t = toInstant(date, m, b.time_zone);
    if (t >= earliest) candidates.push(t);
  }
  const unit = snap.resources.find((r) => r.kind !== 'person') ?? snap.resources[0];
  const inOpen = candidates.filter((t) => unit?.windows.some((w) => w.start <= t && t < w.end));
  return findStarts(plans(items, snap), snap.resources, inOpen, { transitionMinutes: b.transition_minutes, ...(opts.limit ? { limit: opts.limit } : {}) });
}

/** First dates after `date` with room, so a full day always comes with somewhere to go next. */
export async function nextDates(ctx: Ctx, b: BranchRow, items: readonly PricedItem[], date: string, days: number, opts: SearchOptions = {}): Promise<string[]> {
  const today = toLocal(ctx.now, b.time_zone).date;
  const last = Math.min(daysBetween(today, date) + days, b.horizon_days);
  const from = addDays(date, 1);
  const to = addDays(today, last);
  if (from > to) return [];
  const snap = await loadSnapshot(ctx, b, from, to, opts);
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 3; d = addDays(d, 1)) {
    if (startsOn(ctx, b, items, d, { ...snap, skills: snap.skillsOn(d) }, { ...opts, limit: 1 }).length) out.push(d);
  }
  return out;
}

/** Place items at one exact start. */
export async function placeAt(ctx: Ctx, b: BranchRow, items: readonly PricedItem[], start: number, opts: SearchOptions = {}): Promise<{ placement: Placement; rev: number }> {
  const date = toLocal(start, b.time_zone).date;
  assertDate(ctx, b, date);
  if (start < ctx.now + (opts.ignoreLead ? -300 : b.lead_minutes * 60)) throw conflict('slot_unavailable');
  const snap = pinned(await loadSnapshot(ctx, b, date, date, opts), opts.pins);
  const placement = place(plans(items, snap), snap.resources, start, b.transition_minutes);
  if (!placement) throw conflict('slot_unavailable');
  return { placement, rev: snap.rev };
}

export interface VisitDraft {
  branch: BranchRow;
  items: readonly PricedItem[];
  placement: Placement;
  rev: number;
  source: 'online' | 'reception' | 'walk_in' | 'waitlist' | 'corrective';
  holder: string;
  holdSeconds: number;
  policyId: string | null;
  depositRequired: number;
  channel?: string;
  locale?: string;
  clientId?: string | null;
  extra?: Record<string, SqlValue>;
}

export interface VisitWrites {
  id: string;
  code: string;
  total: number;
  max: number;
  priceState: 'agreed' | 'estimate';
  itemIds: string[];
  expires: number;
  write: (Statement | Guard)[];
}

export function revisionGuard(rev: number): Guard {
  return guard('slot_unavailable', sql`(SELECT scheduling_rev FROM org) = ${rev}`);
}

/**
 * Insert a held visit with every claim. The claim trigger aborts the whole batch when any unit is
 * already taken, so two requests for the last chair can never both succeed.
 */
export function holdWrites(ctx: Ctx, d: VisitDraft): VisitWrites {
  const visitId = newId('vis');
  const code = randomCode(6);
  const itemIds = d.items.map(() => newId('itm'));
  const total = d.items.reduce((a, i) => a + i.price, 0);
  const max = d.items.reduce((a, i) => a + i.priceMax, 0);
  const priceState = d.items.every((i) => i.version.price_type === 'fixed') ? 'agreed' : 'estimate';
  const expires = ctx.now + d.holdSeconds;
  return {
    id: visitId,
    code,
    total,
    max,
    priceState,
    itemIds,
    expires,
    write: [
      revisionGuard(d.rev),
      insert('visits', {
        id: visitId,
        branch_id: d.branch.id,
        code,
        client_id: d.clientId ?? null,
        source: d.source,
        channel: d.channel ?? 'direct',
        state: 'held',
        starts: d.placement.start,
        ends: d.placement.end,
        hold_expires: expires,
        holder: d.holder,
        quote_total: total,
        quote_max: max,
        price_state: priceState,
        policy_id: d.policyId,
        deposit_required: d.depositRequired,
        locale: d.locale ?? ctx.locale,
        created_by: ctx.actor.id,
        ...d.extra,
      }),
      ...itemWrites(d.branch.id, visitId, itemIds, d.items, d.placement),
      ...claimWrites(d.branch.id, visitId, itemIds, d.placement),
      history(ctx, visitId, 'held', { starts: d.placement.start }),
    ],
  };
}

export function itemWrites(branchId: string, visitId: string, itemIds: readonly string[], items: readonly PricedItem[], placement: Placement): Statement[] {
  return insertMany(
    'visit_items',
    [
      'id',
      'visit_id',
      'branch_id',
      'seq',
      'service_id',
      'service_version_id',
      'options',
      'staff_id',
      'preferred_staff_id',
      'starts',
      'ends',
      'price',
      'price_max',
      'price_type',
      'title_id',
      'title_en',
    ],
    items.map((it, i) => {
      const p = placement.items[i];
      return [
        itemIds[i] ?? '',
        visitId,
        branchId,
        i,
        it.version.service_id,
        it.version.id,
        JSON.stringify(it.selection.optionIds),
        p?.person ?? null,
        it.selection.staffId,
        p?.start ?? placement.start,
        p?.end ?? placement.end,
        it.price,
        it.priceMax,
        it.version.price_type,
        it.version.name_id,
        it.version.name_en,
      ];
    }),
  );
}

export function claimWrites(branchId: string, visitId: string, itemIds: readonly string[], placement: Placement): Statement[] {
  return insertMany(
    'claims',
    ['id', 'branch_id', 'visit_id', 'item_id', 'stage', 'resource_id', 'starts', 'ends'],
    placement.claims.map((c) => [newId('clm'), branchId, visitId, itemIds[Number(c.item)] ?? '', c.stage, c.resource, c.start, c.end]),
  );
}

export function history(ctx: Ctx, visitId: string, kind: string, detail: Record<string, SqlValue> = {}): Statement {
  return insert('visit_events', { visit_id: visitId, at: ctx.now, actor: ctx.actor.id, kind, detail: JSON.stringify(detail) });
}

/** Confirm a live hold. The state trigger refuses expired holds and holds without claims. */
export function confirmWrites(ctx: Ctx, visitId: string, version: number): (Statement | Guard)[] {
  return [
    guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${visitId}) = ${version}`),
    guard('hold_expired', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${visitId} AND state = 'held' AND hold_expires > unixepoch())`),
    sql`UPDATE visits SET state = 'confirmed', confirmed_at = ${ctx.now}, version = version + 1 WHERE id = ${visitId}`,
    history(ctx, visitId, 'confirmed'),
  ];
}

/** Reserve a planned visit in memory, so the next one planned from the same snapshot works around it. */
export function occupy(snap: Snapshot, placement: Placement): void {
  snap.resources = snap.resources.map((r) => {
    const own = placement.claims.filter((c) => c.resource === r.id);
    return own.length ? { ...r, busy: [...r.busy, ...own.map((c) => ({ start: c.start, end: c.end }))] } : r;
  });
}

/** Place items at one start in a snapshot that is already loaded. */
export function placeIn(b: BranchRow, items: readonly PricedItem[], start: number, snap: Snapshot): Placement | null {
  return place(plans(items, snap), snap.resources, start, b.transition_minutes);
}

export interface PlannedVisit {
  items: readonly PricedItem[];
  placement: Placement;
  clientId: string;
  note?: string;
  seriesId?: string | null;
  seriesIndex?: number | null;
  partyId?: string | null;
}

/**
 * Confirm several visits together, as one group or one series. The claims go in as single statements,
 * so any clash rolls every visit back.
 */
export function manyVisits(
  ctx: Ctx,
  b: BranchRow,
  rev: number,
  policyId: string | null,
  list: readonly PlannedVisit[],
): { visits: { id: string; code: string; starts: number; ends: number }[]; write: (Statement | Guard)[] } {
  const rows = list.map((p) => ({ ...p, id: newId('vis'), code: randomCode(6), itemIds: p.items.map(() => newId('itm')) }));
  const merge = (all: Statement[]): Statement[] => {
    const first = all[0];
    if (!first) return [];
    return [{ sql: first.sql, args: [JSON.stringify(all.flatMap((s) => JSON.parse(String(s.args[0])) as unknown[]))] }];
  };
  const events = (kind: string) =>
    insertMany(
      'visit_events',
      ['visit_id', 'at', 'actor', 'kind', 'detail'],
      rows.map((r) => [r.id, ctx.now, ctx.actor.id, kind, '{}']),
    );
  const ids = JSON.stringify(rows.map((r) => r.id));
  return {
    visits: rows.map((r) => ({ id: r.id, code: r.code, starts: r.placement.start, ends: r.placement.end })),
    write: [
      revisionGuard(rev),
      ...insertMany(
        'visits',
        [
          'id',
          'branch_id',
          'code',
          'client_id',
          'party_id',
          'series_id',
          'series_index',
          'source',
          'state',
          'starts',
          'ends',
          'hold_expires',
          'holder',
          'quote_total',
          'quote_max',
          'price_state',
          'policy_id',
          'locale',
          'request_note',
          'created_by',
        ],
        rows.map((r) => [
          r.id,
          b.id,
          r.code,
          r.clientId,
          r.partyId ?? null,
          r.seriesId ?? null,
          r.seriesIndex ?? null,
          'reception',
          'held',
          r.placement.start,
          r.placement.end,
          ctx.now + 60,
          ctx.actor.id,
          r.items.reduce((a, i) => a + i.price, 0),
          r.items.reduce((a, i) => a + i.priceMax, 0),
          r.items.every((i) => i.version.price_type === 'fixed') ? 'agreed' : 'estimate',
          policyId,
          ctx.locale,
          r.note ?? '',
          ctx.actor.id,
        ]),
      ),
      ...merge(rows.flatMap((r) => itemWrites(b.id, r.id, r.itemIds, r.items, r.placement))),
      ...merge(rows.flatMap((r) => claimWrites(b.id, r.id, r.itemIds, r.placement))),
      sql`UPDATE visits SET state = 'confirmed', confirmed_at = ${ctx.now}, version = version + 1 WHERE id IN (SELECT value FROM json_each(${ids}))`,
      ...events('confirmed'),
    ],
  };
}
