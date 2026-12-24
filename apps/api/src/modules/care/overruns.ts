import { place, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { every } from '../../core/jobs.ts';
import { type App, id, lazy, obj, read, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { history, loadSnapshot, plans, type Snapshot, startsOn } from '../engine.ts';
import { flag } from '../scheduling-writes.ts';
import { agreedItems, getItems, getVisit, type VisitRow } from '../visits.ts';
import { workVisit } from './access.ts';
import { type ClaimRow, type Clash, clashesFor, extendWrites, stretch, stretched } from './extend.ts';
import { deskNotices } from './notify.ts';
import { elapsed, type StageRow } from './stages.ts';

const TOLERANCE = 300;
const STEP = 300;
/** Work past its planned time is not over this very moment, so times offered to the next guest leave some room. */
const MARGIN = 600;
const LOOK_BACK = 86_400;

export interface Delay {
  visitId: string;
  branchId: string;
  code: string;
  client: string | null;
  staff: string;
  state: string;
  starts: number;
  ends: number;
  /** Seconds beyond the reserved end, from the work that is left. */
  late: number;
  expectedEnd: number;
  clashes: Clash[];
}
interface Running {
  id: string;
  branch_id: string;
  code: string;
  state: string;
  starts: number;
  ends: number;
  client: string | null;
  staff: string | null;
}

/** Work still to do in one service, in seconds. Paused time does not count as work. */
export function remaining(stages: readonly StageRow[], now: number): number {
  return stages.reduce((a, s) => a + (s.state === 'complete' ? 0 : Math.max(0, s.planned_minutes * 60 - elapsed(s, now))), 0);
}

/** Compare the work that is left in running visits with the time reserved for them, and with whoever comes next. */
export async function findDelays(ctx: Ctx, branchId: string | null): Promise<Delay[]> {
  const visits = await ctx.db.all<Running>({
    sql: `SELECT v.id, v.branch_id, v.code, v.state, v.starts, v.ends, c.name AS client, (SELECT group_concat(DISTINCT s.name) FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id) AS staff
      FROM visits v LEFT JOIN clients c ON c.id = v.client_id
      WHERE ${branchId ? 'v.branch_id = ? AND' : ''} v.starts > ? AND v.starts < ? AND (v.state = 'in_service' OR (v.state = 'arrived' AND v.starts < ?)) ORDER BY v.starts LIMIT 100`,
    args: [...(branchId ? [branchId] : []), ctx.now - LOOK_BACK, ctx.now + 86_400, ctx.now - TOLERANCE],
  });
  if (!visits.length) return [];
  const ids = JSON.stringify(visits.map((v) => v.id));
  const [items, stages, claims, asked] = (await ctx.db.many([
    sql`SELECT id, visit_id, ends FROM visit_items WHERE visit_id IN (SELECT value FROM json_each(${ids})) ORDER BY seq`,
    sql`SELECT * FROM visit_stages WHERE visit_id IN (SELECT value FROM json_each(${ids})) ORDER BY seq`,
    sql`SELECT c.id, c.visit_id, c.item_id, c.stage, c.resource_id, r.kind, c.starts, c.ends FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id IN (SELECT value FROM json_each(${ids}))`,
    sql`SELECT visit_id, MAX(CAST(json_extract(detail,'$.until') AS INTEGER)) AS until, json_extract(detail,'$.item') AS item FROM visit_events
        WHERE kind = 'extend_asked' AND visit_id IN (SELECT value FROM json_each(${ids})) GROUP BY visit_id, item`,
  ])) as [{ id: string; visit_id: string; ends: number }[], StageRow[], ClaimRow[], { visit_id: string; until: number; item: string }[]];
  const late: { v: Running; seconds: number }[] = [];
  const changed: ClaimRow[] = [];
  for (const v of visits) {
    const own = items.filter((i) => i.visit_id === v.id);
    const open = own.find((i) => stages.some((s) => s.item_id === i.id && s.state !== 'complete'));
    const at = v.state === 'arrived' ? own[0] : (open ?? own.at(-1));
    if (!at) continue;
    const left = remaining(
      stages.filter((x) => x.item_id === at.id),
      ctx.now,
    );
    const raw = v.state === 'arrived' ? ctx.now - v.starts : ctx.now + left - at.ends;
    // Time a practitioner asked for and could not get is a known delay, long before the clock shows it.
    const wanted = open ? (asked.find((a) => a.item === open.id)?.until ?? 0) - open.ends : 0;
    if (Math.max(raw, wanted) < TOLERANCE) continue;
    const seconds = Math.ceil(Math.max(raw + (v.state === 'in_service' && left === 0 ? MARGIN : 0), wanted) / STEP) * STEP;
    late.push({ v, seconds });
    changed.push(
      ...stretched(
        claims.filter((c) => c.visit_id === v.id),
        at.ends,
        seconds,
      ),
    );
  }
  const clashes = await clashesFor(ctx, changed);
  return late.map(({ v, seconds }) => ({
    visitId: v.id,
    branchId: v.branch_id,
    code: v.code,
    client: v.client,
    staff: v.staff ?? '',
    state: v.state,
    starts: v.starts,
    ends: v.ends,
    late: seconds,
    expectedEnd: v.ends + seconds,
    clashes: clashes.filter((c) => c.forVisit === v.id).map(({ forVisit: _, ...c }) => c),
  }));
}

/** Put the later visits on the decision list and tell the desk once. Their reservations stay as they are. */
export async function flagClashes(ctx: Ctx, v: { id: string; branch_id: string; code: string }, clashes: readonly Clash[]): Promise<Statement[]> {
  const later = clashes.filter((c) => c.state === 'confirmed' || c.state === 'arrived');
  if (!later.length) return [];
  return [
    ...flag(
      v.branch_id,
      [...new Map(later.map((c) => [c.visitId, c])).values()].map((c) => ({ id: c.visitId, code: c.code, starts: c.starts, resourceId: c.resourceId })),
      'overrun',
      `overrun:${v.id}`,
    ),
    ...(await deskNotices(ctx, v.branch_id, { kind: 'visit_running_late', key: `overrun:${v.id}`, visitId: v.id, params: { code: v.code } })),
  ];
}

every('overruns', true, async (ctx) => {
  const delays = await findDelays(ctx, null);
  const flags = await Promise.all(delays.map((d) => flagClashes(ctx, { id: d.visitId, branch_id: d.branchId, code: d.code }, d.clashes)));
  await ctx.db.write(flags.flat());
});

const params = lazy(() => z.object({ branchId: id, id }));

/** The day as the engine sees it while the delayed visit keeps its units until it is really done. */
async function dayWith(ctx: Ctx, later: VisitRow, delay: Delay): Promise<Snapshot> {
  const b = await getBranch(ctx, later.branch_id);
  const date = toLocal(later.starts, b.time_zone).date;
  const snap = await loadSnapshot(ctx, b, date, date, { ignoreVisits: [later.id] });
  const until = new Map(delay.clashes.map((c) => [c.resourceId, c.neededUntil]));
  return { ...snap, resources: snap.resources.map((r) => (until.has(r.id) ? { ...r, busy: [...r.busy, { start: ctx.now - 1, end: until.get(r.id) ?? 0 }] } : r)) };
}

export function overrunRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/delays',
    tag: 'desk',
    summary: 'Visits running late and the reservations they are about to reach',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params: p }) => {
      need(ctx, 'visits.read', p.branchId);
      return { asOf: ctx.now, delays: await findDelays(ctx, p.branchId) };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/delays/:id/options',
    tag: 'desk',
    summary: 'Ways to look after a later guest: the same time with someone or somewhere else, a new time, or a message',
    access: 'staff',
    params,
    query: () => z.object({ later: id }),
    handler: async (ctx, { params: p, query }) => {
      need(ctx, 'visits.write', p.branchId);
      const delay = (await findDelays(ctx, p.branchId)).find((d) => d.visitId === p.id);
      if (!delay?.clashes.some((c) => c.visitId === query.later)) throw conflict('no_longer_late');
      const later = await getVisit(ctx, query.later, p.branchId);
      const client = await ctx.db.one<{ name: string; phone: string; contact: string; locale: string }>(
        sql`SELECT name, phone, contact, locale FROM clients WHERE id = ${later.client_id}`,
      );
      const base = { visitId: later.id, code: later.code, version: later.version, starts: later.starts, state: later.state, client };
      // Someone already in the salon is looked after in person.
      if (later.state !== 'confirmed') return { ...base, sameTime: null, times: [] };
      const [b, items, snap] = await Promise.all([getBranch(ctx, later.branch_id), getItems(ctx, later.id), dayWith(ctx, later, delay)]);
      const names = async (ids: string[]) =>
        new Map(
          (await ctx.db.all<{ id: string; name: string }>(sql`SELECT id, name FROM resources WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`)).map((r) => [
            r.id,
            r.name,
          ]),
        );
      const priced = await agreedItems(ctx, items);
      const free = priced.map((x) => ({ ...x, selection: { ...x.selection, staffId: null } }));
      const spot =
        later.starts > ctx.now
          ? place(plans(priced, snap), snap.resources, later.starts, b.transition_minutes) || place(plans(free, snap), snap.resources, later.starts, b.transition_minutes)
          : null;
      const date = toLocal(later.starts, b.time_zone).date;
      const times = startsOn(ctx, b, priced, date, snap, { ignoreLead: true })
        .filter((x) => x.start > later.starts)
        .slice(0, 4);
      const describe = async (x: NonNullable<typeof spot>) => {
        const units = [...new Set(x.claims.filter((c) => c.kind !== 'person').map((c) => c.resource))];
        const people = x.items.map((i) => i.person);
        const label = await names([...units, ...people.flatMap((n) => n ?? [])]);
        return {
          start: x.start,
          end: x.end,
          staffIds: people,
          pins: units,
          people: [...new Set(people.map((n) => label.get(n ?? '') ?? ''))].join(', '),
          units: units.map((u) => label.get(u) ?? '').join(', '),
          otherPerson: people.some((n, i) => n !== items[i]?.staff_id),
        };
      };
      return { ...base, sameTime: spot ? await describe(spot) : null, times: await Promise.all(times.map(describe)) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/extend',
    tag: 'care',
    summary: 'Reserve more time for a running visit. When a later guest is in the way nothing moves: they are flagged for a decision',
    access: 'staff',
    params,
    body: () => obj({ minutes: z.number().int().min(5).max(240), version }),
    handler: async (ctx, { params: p, body }) => {
      const v = can(ctx, 'visits.write', p.branchId) ? await getVisit(ctx, p.id, p.branchId) : (await workVisit(ctx, p.branchId, p.id)).visit;
      if (v.state !== 'in_service') throw conflict('invalid_transition');
      if (v.version !== body.version) throw conflict('stale_version');
      const [items, open] = await Promise.all([
        getItems(ctx, v.id),
        ctx.db.one<{ item_id: string }>(
          sql`SELECT s.item_id FROM visit_stages s JOIN visit_items i ON i.id = s.item_id WHERE s.visit_id = ${v.id} AND s.state <> 'complete' ORDER BY i.seq, s.seq LIMIT 1`,
        ),
      ]);
      const item = items.find((i) => i.id === open?.item_id) ?? items.at(-1);
      if (!item) throw notFound();
      if (item.ends + body.minutes * 60 <= ctx.now) throw invalid('extension_too_short');
      const s = await stretch(ctx, v, items, item, body.minutes * 60);
      const audit = { target: v.id, branchId: v.branch_id };
      if (s.clashes.length) {
        return {
          body: { extended: false, ends: v.ends, version: v.version, clashes: s.clashes.map((c) => ({ code: c.code, starts: c.starts, resource: c.resource })) },
          write: [...(await flagClashes(ctx, v, s.clashes)), history(ctx, v.id, 'extend_asked', { minutes: body.minutes, item: item.id, until: item.ends + body.minutes * 60 })],
          audit: { action: 'visit.extend_blocked', ...audit, detail: { minutes: body.minutes, later: s.clashes.length } },
        };
      }
      return {
        body: { extended: true, ends: s.ends, version: v.version + 1, clashes: [] },
        write: extendWrites(ctx, v, s, body.minutes),
        audit: { action: 'visit.extend', ...audit, detail: { minutes: body.minutes } },
      };
    },
  });
}
