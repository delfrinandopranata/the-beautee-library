import type { Ctx } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { insertMany, type Statement, sql } from '../core/db.ts';

/** Every change to hours, rosters, skills, units or downtime bumps this. Reservations check it when they commit. */
export function bumpSchedule(): Statement {
  return sql`UPDATE org SET scheduling_rev = scheduling_rev + 1`;
}

export type InterventionReason = 'closure' | 'leave' | 'skill' | 'staff_ended' | 'maintenance' | 'overrun' | 'roster';

export interface Affected {
  id: string;
  code: string;
  starts: number;
  resourceId: string | null;
}

/** Future or running visits that touch a time range, optionally only those using one resource. */
export function affectedVisits(ctx: Ctx, q: { branchId: string | null; resourceId?: string | null; from: number; to: number; serviceId?: string | null }): Promise<Affected[]> {
  if (q.resourceId) {
    return ctx.db.all<Affected>(sql`
      SELECT DISTINCT v.id, v.code, v.starts, c.resource_id AS resourceId FROM claims c JOIN visits v ON v.id = c.visit_id
      LEFT JOIN visit_items i ON i.id = c.item_id
      WHERE c.resource_id = ${q.resourceId} AND c.ends > ${Math.max(q.from, ctx.now)} AND c.starts < ${q.to}
        AND v.state IN ('confirmed','arrived','in_service')
        AND (${q.branchId} IS NULL OR v.branch_id = ${q.branchId}) AND (${q.serviceId ?? null} IS NULL OR i.service_id = ${q.serviceId ?? null})
      ORDER BY v.starts LIMIT 200`);
  }
  return ctx.db.all<Affected>(sql`
    SELECT v.id, v.code, v.starts, NULL AS resourceId FROM visits v
    WHERE v.branch_id = ${q.branchId} AND v.starts < ${q.to} AND v.ends > ${Math.max(q.from, ctx.now)} AND v.state IN ('confirmed','arrived','in_service')
    ORDER BY v.starts LIMIT 200`);
}

/** Put visits on the list of things a person must decide. Repeating the same source adds nothing. */
export function flag(branchId: string, visits: readonly Affected[], reason: InterventionReason, source: string): Statement[] {
  return insertMany(
    'interventions',
    ['id', 'branch_id', 'visit_id', 'resource_id', 'reason', 'source'],
    visits.map((v) => [newId('int'), branchId, v.id, v.resourceId, reason, source]),
  ).map((s) => ({ sql: s.sql.replace(' ORDER BY key', ' WHERE true ON CONFLICT (visit_id, reason, source) DO NOTHING'), args: s.args }));
}
