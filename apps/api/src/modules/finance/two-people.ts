import type { Ctx } from '../../core/context.ts';
import { type Guard, guard, type Statement, sql } from '../../core/db.ts';
import { conflict } from '../../core/errors.ts';
import { PERMISSIONS, type Permission } from '../../core/permissions.ts';

/** Whether another active person holds the permission in this outlet. */
export function colleague(ctx: Ctx, permission: Permission, branchId: string): Statement {
  const me = ctx.actor.kind === 'staff' ? ctx.actor.userId : '';
  return sql`EXISTS (SELECT 1 FROM grants g CROSS JOIN users u ON u.id = g.user_id WHERE u.kind = 'staff' AND u.status = 'active' AND u.id <> ${me}
    AND (g.branch_id IS NULL OR g.branch_id = ${branchId}) AND g.role IN (SELECT value FROM json_each(${JSON.stringify(PERMISSIONS[permission])})))`;
}

/** True when nobody else could approve, so that a salon of one person can still work. */
export async function isAlone(ctx: Ctx, permission: Permission, branchId: string): Promise<boolean> {
  const other = colleague(ctx, permission, branchId);
  return (await ctx.db.one({ sql: `SELECT 1 WHERE ${other.sql}`, args: other.args })) === null;
}

/** Holds only while that is still true, so a colleague who joins meanwhile is not passed over. */
export function stillAlone(ctx: Ctx, permission: Permission, branchId: string): Guard {
  const other = colleague(ctx, permission, branchId);
  return guard('second_person_required', { sql: `NOT ${other.sql}`, args: other.args });
}

/**
 * The person who approves is not the one who asked. Someone who has no colleague with the permission may do
 * both. The record and the change history then say so.
 */
export async function approval(ctx: Ctx, permission: Permission, branchId: string, askedBy: string | null): Promise<{ alone: 0 | 1; guard: Guard[]; detail: { alone?: true } }> {
  if (askedBy !== ctx.actor.id) return { alone: 0, guard: [], detail: {} };
  if (!(await isAlone(ctx, permission, branchId))) throw conflict('second_person_required');
  return { alone: 1, guard: [stillAlone(ctx, permission, branchId)], detail: { alone: true } };
}
