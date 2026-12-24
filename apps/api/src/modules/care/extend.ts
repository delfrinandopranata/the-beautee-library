import type { Ctx } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insertMany, type Statement, sql } from '../../core/db.ts';
import { history } from '../engine.ts';
import type { ItemRow, VisitRow } from '../visits.ts';

export interface ClaimRow {
  id: string;
  visit_id: string;
  item_id: string;
  stage: number;
  resource_id: string;
  kind: string;
  starts: number;
  ends: number;
}
export interface Clash {
  visitId: string;
  code: string;
  state: string;
  version: number;
  starts: number;
  resourceId: string;
  resource: string;
  kind: string;
  neededUntil: number;
}
export interface Stretch {
  ends: number;
  /** Claims whose time changes, with their new time. */
  changed: ClaimRow[];
  clashes: Clash[];
  write: (Statement | Guard)[];
}

export const claimsOf = (ctx: Ctx, visitId: string) =>
  ctx.db.all<ClaimRow>(
    sql`SELECT c.id, c.visit_id, c.item_id, c.stage, c.resource_id, r.kind, c.starts, c.ends FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ${visitId} ORDER BY c.starts`,
  );

/** What the units of a visit would have to cover when a service ends later. Whatever follows moves along. */
export function stretched(claims: readonly ClaimRow[], pivot: number, seconds: number): ClaimRow[] {
  return claims.filter((c) => c.ends >= pivot).map((c) => ({ ...c, starts: c.starts >= pivot ? c.starts + seconds : c.starts, ends: c.ends + seconds }));
}

/** Other people's reservations in the way of these claims. */
export async function clashesFor(ctx: Ctx, changed: readonly ClaimRow[]): Promise<(Clash & { forVisit: string })[]> {
  if (!changed.length) return [];
  const spans = JSON.stringify(changed.map((c) => [c.resource_id, c.starts, c.ends, c.visit_id]));
  return ctx.db.all<Clash & { forVisit: string }>(sql`
    SELECT v.id AS visitId, v.code, v.state, v.version, v.starts, o.resource_id AS resourceId, r.name AS resource, r.kind,
      MAX(json_extract(j.value,'$[2]')) AS neededUntil, json_extract(j.value,'$[3]') AS forVisit
    FROM json_each(${spans}) j JOIN claims o ON o.resource_id = json_extract(j.value,'$[0]') AND o.ends > json_extract(j.value,'$[1]') AND o.starts < json_extract(j.value,'$[2]')
      JOIN visits v ON v.id = o.visit_id JOIN resources r ON r.id = o.resource_id
    WHERE o.visit_id <> json_extract(j.value,'$[3]') AND (v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > ${ctx.now}))
    GROUP BY v.id, o.resource_id, forVisit ORDER BY v.starts LIMIT 100`);
}

/**
 * Give a running service more time. The claim trigger refuses the whole change when any unit is taken,
 * so a later guest is never pushed aside. `clashes` says who is in the way.
 */
export async function stretch(ctx: Ctx, v: VisitRow, items: readonly ItemRow[], item: ItemRow, seconds: number): Promise<Stretch> {
  const claims = await claimsOf(ctx, v.id);
  // Someone who handed over after the planned end keeps the time they worked. The added time belongs to whoever took over.
  const gone = (c: ClaimRow) => c.kind === 'person' && c.item_id === item.id && c.ends === item.ends && item.staff_id !== null && c.resource_id !== item.staff_id;
  const changed = stretched(claims, item.ends, seconds).filter((c) => !claims.some((o) => o.id === c.id && gone(o)));
  const left = claims.find(gone);
  if (left && !changed.some((c) => c.resource_id === item.staff_id && c.item_id === item.id))
    changed.push({ ...left, id: '', resource_id: item.staff_id ?? '', starts: item.ends, ends: item.ends + seconds });
  const clashes = await clashesFor(ctx, changed);
  const later = items.filter((i) => i.starts >= item.ends && i.id !== item.id).map((i) => i.id);
  return {
    ends: v.ends + seconds,
    changed,
    clashes,
    write: [
      ...(changed.length ? [sql`DELETE FROM claims WHERE id IN (SELECT value FROM json_each(${JSON.stringify(changed.map((c) => c.id))}))`] : []),
      ...insertClaims(v.branch_id, changed),
      sql`UPDATE visit_items SET ends = ends + ${seconds} WHERE id = ${item.id}`,
      ...(later.length
        ? [sql`UPDATE visit_items SET starts = starts + ${seconds}, ends = ends + ${seconds} WHERE id IN (SELECT value FROM json_each(${JSON.stringify(later)}))`]
        : []),
      sql`UPDATE visits SET ends = ends + ${seconds} WHERE id = ${v.id}`,
    ],
  };
}

export function insertClaims(branchId: string, rows: readonly ClaimRow[]): Statement[] {
  return insertMany(
    'claims',
    ['id', 'branch_id', 'visit_id', 'item_id', 'stage', 'resource_id', 'starts', 'ends'],
    rows.map((c) => [newId('clm'), branchId, c.visit_id, c.item_id, c.stage, c.resource_id, c.starts, c.ends]),
  );
}

export const extendWrites = (ctx: Ctx, v: VisitRow, s: Stretch, minutes: number): (Statement | Guard)[] => [
  guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = 'in_service') = ${v.version}`),
  ...s.write,
  bumpVisit(v.id),
  carryOffers(v.id),
  history(ctx, v.id, 'extended', { minutes }),
];

/** Extra work offered to the client stays valid when the visit changes in a way that does not touch the offer. */
export const bumpVisit = (visitId: string): Statement => sql`UPDATE visits SET version = version + 1 WHERE id = ${visitId}`;
export const carryOffers = (visitId: string): Statement =>
  sql`UPDATE visit_changes SET visit_version = (SELECT version FROM visits WHERE id = ${visitId}) WHERE visit_id = ${visitId} AND state = 'proposed'`;
