import type { Ctx } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { insert, type SqlValue, type Statement, sql } from '../core/db.ts';
import { PERMISSIONS, type Permission } from '../core/permissions.ts';

export type Recipient =
  | { audience: 'client'; clientId: string; userId?: string | null }
  | { audience: 'staff'; userId: string }
  /** Shown to everyone who works at the desk of an outlet, for example to pass a message on by hand. */
  | { audience: 'desk'; clientId?: string | null };

/**
 * Leave a notice in the app. `kind` names the text `notice.<kind>` and `params` fill it: numbers,
 * codes and ids only, because names and contact details are read again when the notice is shown.
 * `key` identifies the delivery, so repeating an event cannot leave a second notice.
 */
export function notice(ctx: Ctx, to: Recipient, n: { kind: string; key: string; branchId: string | null; visitId?: string | null; params?: Record<string, SqlValue> }): Statement {
  return insert('notifications', {
    id: newId('ntc'),
    event_id: n.key,
    audience: to.audience,
    user_id: 'userId' in to ? (to.userId ?? null) : null,
    client_id: 'clientId' in to ? (to.clientId ?? null) : null,
    branch_id: n.branchId,
    visit_id: n.visitId ?? null,
    kind: n.kind,
    params: JSON.stringify(n.params ?? {}),
    created_at: ctx.now,
  });
}

/**
 * Tell the member of the team who asked for something how it was decided. `askedBy` is who asked, as the record
 * keeps it ("staff:…"). Nobody is told of their own decision.
 */
export function answer(ctx: Ctx, askedBy: string | null, n: { kind: string; key: string; branchId: string; visitId?: string; params?: Record<string, SqlValue> }): Statement[] {
  if (!askedBy?.startsWith('staff:') || askedBy === ctx.actor.id) return [];
  return [notice(ctx, { audience: 'staff', userId: askedBy.slice('staff:'.length) }, { ...n, key: `answer:${n.key}` })];
}

/** Tell the managers of an outlet and the owner. `except` is someone the news is about, who cannot act on it. */
export async function tellManagers(
  ctx: Ctx,
  n: { kind: string; key: string; branchId: string; visitId?: string; params?: Record<string, SqlValue> },
  except: string | null = null,
): Promise<Statement[]> {
  const people = await ctx.db.all<{ id: string }>(
    sql`SELECT DISTINCT u.id FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active'
      WHERE ((g.branch_id = ${n.branchId} AND g.role = 'manager') OR g.role = 'owner') AND u.id IS NOT ${except} ORDER BY u.id LIMIT 8`,
  );
  return people.map((p) => notice(ctx, { audience: 'staff', userId: p.id }, { ...n, key: `${n.key}:${p.id}` }));
}

/** Tell who keeps the stock of an outlet, or the owner where nobody there does. Whoever caused the news is left out. */
export async function tellStockKeepers(ctx: Ctx, n: { kind: string; key: string; branchId: string; params?: Record<string, SqlValue> }): Promise<Statement[]> {
  const people = await ctx.db.all<{ id: string; owner: number }>(
    sql`SELECT u.id, MIN(g.role = 'owner') AS owner FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active'
      WHERE (g.branch_id = ${n.branchId} AND g.role IN ('stock','manager')) OR g.role = 'owner' GROUP BY u.id ORDER BY owner, u.id LIMIT 8`,
  );
  const there = people.filter((p) => !p.owner);
  return (there.length ? there : people)
    .filter((p) => `staff:${p.id}` !== ctx.actor.id)
    .map((p) => notice(ctx, { audience: 'staff', userId: p.id }, { ...n, key: `${n.key}:${p.id}` }));
}

/**
 * Tell everyone else who may decide on something that it waits for them, until `settled` says that it no longer does.
 * Without a colleague who may decide, nobody is told: whoever asked then decides alone.
 */
export async function tellApprovers(
  ctx: Ctx,
  permission: Permission,
  n: { kind: string; key: string; branchId: string; visitId?: string; params?: Record<string, SqlValue> },
): Promise<Statement[]> {
  const me = ctx.actor.kind === 'staff' ? ctx.actor.userId : '';
  const people = await ctx.db.all<{ id: string }>(
    sql`SELECT DISTINCT u.id FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.kind = 'staff' AND u.status = 'active'
      WHERE (g.branch_id IS NULL OR g.branch_id = ${n.branchId}) AND g.role IN (SELECT value FROM json_each(${JSON.stringify(PERMISSIONS[permission])})) AND u.id <> ${me} ORDER BY u.id LIMIT 8`,
  );
  return people.map((p) => notice(ctx, { audience: 'staff', userId: p.id }, { ...n, key: `${n.key}:${p.id}` }));
}

/** News that asked for something nobody has to do any more no longer counts as unread. `key` is the one given to `tellManagers` or `tellApprovers`. */
export const settled = (ctx: Ctx, key: string): Statement =>
  sql`UPDATE notifications SET read_at = ${ctx.now} WHERE event_id > ${`${key}:`} AND event_id < ${`${key};`} AND read_at IS NULL`;
