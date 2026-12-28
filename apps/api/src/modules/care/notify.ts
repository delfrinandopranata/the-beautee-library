import type { Ctx } from '../../core/context.ts';
import { type SqlValue, type Statement, sql } from '../../core/db.ts';
import { notice } from '../notices.ts';

/** Tell the people who run the desk of an outlet. The same key never leaves a second notice. */
export async function deskNotices(ctx: Ctx, branchId: string, n: { kind: string; key: string; visitId?: string | null; params?: Record<string, SqlValue> }): Promise<Statement[]> {
  const people = await ctx.db.all<{ id: string }>(
    sql`SELECT DISTINCT u.id FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active' WHERE g.branch_id = ${branchId} AND g.role IN ('reception','manager') ORDER BY u.id LIMIT 12`,
  );
  return people
    .filter((p) => ctx.actor.kind !== 'staff' || ctx.actor.userId !== p.id)
    .map((p) => {
      const s = notice(ctx, { audience: 'staff', userId: p.id }, { ...n, key: `${n.key}:${p.id}`, branchId });
      return { sql: s.sql.replace('INSERT INTO', 'INSERT OR IGNORE INTO'), args: s.args };
    });
}
