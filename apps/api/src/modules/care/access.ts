import { auditStatements } from '../../core/command.ts';
import { type Ctx, can, need, type StaffActor, staff } from '../../core/context.ts';
import { type Guard, guard, sql } from '../../core/db.ts';
import { forbidden, notFound } from '../../core/errors.ts';
import type { Role } from '../../core/permissions.ts';
import { getVisit, type VisitRow } from '../visits.ts';

/** Private care data opens shortly before a visit and closes shortly after it. */
export const OPENS_BEFORE = 7 * 86_400;
export const CLOSES_AFTER = 7 * 86_400;

/**
 * True while this person is the practitioner of at least one service in the visit. A handoff changes
 * the assignment itself, so the previous practitioner loses access with the next request.
 */
const assignedTo = (visitId: string, staffId: string) => sql`EXISTS (SELECT 1 FROM visit_items WHERE visit_id = ${visitId} AND staff_id = ${staffId})`;

export async function isAssigned(ctx: Ctx, visitId: string): Promise<boolean> {
  const { staffId } = staff(ctx);
  if (!staffId) return false;
  const row = await ctx.db.one<{ ok: number }>({ sql: `SELECT ${assignedTo(visitId, staffId).sql} AS ok`, args: assignedTo(visitId, staffId).args });
  return row?.ok === 1;
}

/** Holds inside the same batch as the change, so an assignment that just moved away cannot be used. */
export function stillAssigned(ctx: Ctx, visitId: string): Guard {
  return guard('not_assigned', assignedTo(visitId, staff(ctx).staffId ?? ''));
}

export interface Worker {
  actor: StaffActor;
  visit: VisitRow;
  /** Assigned practitioner, as opposed to a supervisor. */
  mine: boolean;
}

/** The practitioner of this visit, or a supervisor of the outlet. Everyone else learns nothing about it. */
export async function workVisit(ctx: Ctx, branchId: string, visitId: string): Promise<Worker> {
  const actor = staff(ctx);
  const supervisor = can(ctx, 'stages.supervise', branchId);
  if (!supervisor) need(ctx, 'stages.work', branchId);
  const [visit, mine] = await Promise.all([getVisit(ctx, visitId, branchId), isAssigned(ctx, visitId)]);
  if (!mine && !supervisor) throw notFound();
  return { actor, visit, mine: mine && can(ctx, 'stages.work', branchId) };
}

export const careOpen = (v: VisitRow, now: number) =>
  (['confirmed', 'arrived', 'in_service'].includes(v.state) && v.starts < now + OPENS_BEFORE && v.ends > now - CLOSES_AFTER) ||
  (v.state === 'completed' && (v.completed_at ?? 0) > now - CLOSES_AFTER);

/** Only the assigned practitioner may add to or review private care data. */
export async function careVisit(ctx: Ctx, branchId: string, visitId: string): Promise<Worker> {
  need(ctx, 'care.write', branchId);
  const w = await workVisit(ctx, branchId, visitId);
  if (!w.mine || !careOpen(w.visit, ctx.now)) throw notFound();
  // Nothing new is written about someone who was taken out of the records.
  if (await ctx.db.one(sql`SELECT 1 FROM clients WHERE id = ${w.visit.client_id} AND anonymized_at IS NOT NULL`)) throw notFound();
  return w;
}

/** Roles that may hold temporary access. Reception, stock and finance never see private care records, also not after a change of role. */
export const GRANTEES: readonly Role[] = ['owner', 'manager', 'practitioner'];

export type CareScope = { via: 'visit'; visitId: string } | { via: 'grant'; grantId: string };

/**
 * May this person read a client's private care data here? Either through a visit assigned to them, or
 * through a live grant with a stated purpose. An id copied from somewhere else answers "not found".
 */
export async function careScope(ctx: Ctx, branchId: string, clientId: string): Promise<CareScope> {
  const actor = staff(ctx);
  const works = can(ctx, 'care.read', branchId) && actor.staffId !== null;
  const row = await ctx.db.one<{ visit_id: string | null; grant_id: string | null }>(sql`
    SELECT
      (SELECT v.id FROM visits v JOIN visit_items i ON i.visit_id = v.id AND i.staff_id = ${works ? actor.staffId : ''} JOIN clients c ON c.id = v.client_id AND c.anonymized_at IS NULL
        WHERE v.client_id = ${clientId} AND v.branch_id = ${branchId}
          AND ((v.state IN ('confirmed','arrived','in_service') AND v.starts < ${ctx.now + OPENS_BEFORE} AND v.ends > ${ctx.now - CLOSES_AFTER}) OR (v.state = 'completed' AND v.completed_at > ${ctx.now - CLOSES_AFTER}))
        ORDER BY v.starts DESC LIMIT 1) AS visit_id,
      (SELECT id FROM care_grants WHERE user_id = ${actor.userId} AND client_id = ${clientId} AND branch_id = ${branchId} AND revoked_at IS NULL AND expires_at > ${ctx.now} LIMIT 1) AS grant_id`);
  if (row?.visit_id) return { via: 'visit', visitId: row.visit_id };
  // A grant adds to an outlet role. It never replaces one that was taken away.
  if (row?.grant_id && actor.grants.some((g) => GRANTEES.includes(g.role) && (g.branchId === null || g.branchId === branchId))) return { via: 'grant', grantId: row.grant_id };
  throw works ? notFound() : forbidden();
}

/** Written before the data leaves the server. If the record cannot be kept, nothing is shown. */
export async function auditRead(ctx: Ctx, action: string, target: string, branchId: string, detail: Record<string, unknown> = {}): Promise<void> {
  await ctx.db.write(auditStatements(ctx, [{ action, target, branchId, detail }]));
}
