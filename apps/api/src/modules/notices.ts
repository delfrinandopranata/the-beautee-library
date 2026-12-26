import type { Ctx } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { insert, type SqlValue, type Statement } from '../core/db.ts';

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
