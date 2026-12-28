import type { Ctx } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { onEvent } from '../../core/jobs.ts';
import { notice } from '../notices.ts';
import type { VisitRow } from '../visits.ts';
import { readiness } from './readiness.ts';

/** People who may accept a gap with a reason. An outlet without a manager falls back to the owners. */
const supervisors = (ctx: Ctx, branchId: string) =>
  ctx.db.all<{ id: string }>(sql`
    SELECT DISTINCT u.id FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active'
    WHERE (g.role = 'manager' AND g.branch_id = ${branchId})
      OR (g.role = 'owner' AND NOT EXISTS (SELECT 1 FROM grants m CROSS JOIN users x ON x.id = m.user_id AND x.status = 'active' WHERE m.role = 'manager' AND m.branch_id = ${branchId}))
    ORDER BY u.id LIMIT 12`);

/**
 * The client is here and work may not start yet: tell the people who can act on it, once per visit.
 * A review is up to the assigned practitioner. Anything else that is missing also reaches a supervisor.
 * The notice only says that something is open. A deferral was already reported when it was made.
 */
onEvent('visit.arrived', async (ctx, event) => {
  const v = await ctx.db.one<VisitRow & { code: string }>(sql`SELECT * FROM visits WHERE id = ${event.payload.visitId ?? null} AND state = 'arrived'`);
  if (!v) return { suppress: 'already_started' };
  const open = (await readiness(ctx, v)).checks.filter((c) => c.status !== 'ok' && c.status !== 'deferred' && !c.overridden);
  if (!open.length) return { suppress: 'nothing_missing' };
  const [assigned, leads] = await Promise.all([
    ctx.db.all<{ id: string }>(
      sql`SELECT DISTINCT u.id FROM visit_items i JOIN staff s ON s.id = i.staff_id AND s.status = 'active' JOIN users u ON u.id = s.user_id AND u.status = 'active' WHERE i.visit_id = ${v.id}`,
    ),
    open.some((c) => c.status !== 'pending') ? supervisors(ctx, v.branch_id) : [],
  ]);
  return {
    write: [...new Set([...assigned, ...leads].map((p) => p.id))].map((userId) => {
      const s = notice(
        ctx,
        { audience: 'staff', userId },
        { kind: 'prerequisite_open', key: `prerequisite:${v.id}:${userId}`, branchId: v.branch_id, visitId: v.id, params: { code: v.code } },
      );
      return { sql: s.sql.replace('INSERT INTO', 'INSERT OR IGNORE INTO'), args: s.args };
    }),
  };
});
