import * as z from 'zod';
import { need } from '../../core/context.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, obj, required, write } from '../../core/router.ts';
import { answer, settled } from '../notices.ts';
import { depositHeld, getVisit, heldGuard } from '../visits.ts';
import { depositEvents } from './collect.ts';
import { itemParams } from './common.ts';

/** Late cancellations by the salon that still need someone to agree that no fee is due. */
export const waiverList = (branchId: string, most: number) => sql`
  SELECT v.id, v.code, v.state, v.starts, w.fee AS amount, w.requested_at AS at, c.name AS client, u.name AS requestedBy,
    (SELECT json_extract(e.detail, '$.note') FROM visit_events e WHERE e.visit_id = v.id AND e.kind = 'cancelled' ORDER BY e.id DESC LIMIT 1) AS note
  FROM fee_waivers w JOIN visits v ON v.id = w.visit_id LEFT JOIN clients c ON c.id = v.client_id LEFT JOIN users u ON u.id = substr(w.requested_by, 7) AND w.requested_by = 'staff:' || u.id
  WHERE w.branch_id = ${branchId} AND w.state = 'pending' ORDER BY w.requested_at LIMIT ${most}`;

export function waiverRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/visits/:id/waiver',
    tag: 'deposits',
    summary: 'Decide whether a late cancellation recorded as the salon’s own is free for the client. Deposit and package visit follow the decision',
    access: 'staff',
    params: itemParams,
    body: () => obj({ decision: z.enum(['approve', 'refuse']), reason: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.override', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const w = await ctx.db.one<{ fee: number; state: string; requested_by: string }>(sql`SELECT fee, state, requested_by FROM fee_waivers WHERE visit_id = ${v.id}`);
      if (!w) throw notFound();
      if (w.state !== 'pending') throw conflict('already_decided');
      const free = body.decision === 'approve';
      const held = await depositHeld(ctx, v.id);
      // The fee was worked out when the visit was cancelled. Deciding later does not change it.
      const withheld = free ? 0 : Math.min(w.fee, held);
      const money = (kind: 'released' | 'withheld', amount: number) => (amount > 0 ? depositEvents(ctx, v.id, [{ tenderId: null, kind, amount }]) : []);
      return {
        body: { fee: free ? 0 : w.fee, refundable: held - withheld, withheld },
        write: [
          guard('already_decided', sql`(SELECT state FROM fee_waivers WHERE visit_id = ${v.id}) = 'pending'`),
          heldGuard(v.id, held),
          sql`UPDATE fee_waivers SET state = ${free ? 'approved' : 'refused'}, decided_by = ${ctx.actor.id}, decided_at = ${ctx.now} WHERE visit_id = ${v.id}`,
          ...money('released', held - withheld),
          ...money('withheld', withheld),
          sql`UPDATE package_uses SET state = ${free ? 'released' : 'used'}, decided_at = ${ctx.now} WHERE visit_id = ${v.id} AND state = 'reserved'`,
          insert('visit_events', {
            visit_id: v.id,
            at: ctx.now,
            actor: ctx.actor.id,
            kind: free ? 'fee_waived' : 'fee_kept',
            detail: JSON.stringify({ fee: w.fee, note: body.reason }),
          }),
          settled(ctx, `waiver_waits:${v.id}`),
          ...answer(ctx, w.requested_by, { kind: free ? 'fee_waived' : 'fee_kept', key: `waiver:${v.id}`, branchId: v.branch_id, visitId: v.id }),
        ],
        audit: { action: free ? 'visit.fee_waived' : 'visit.fee_kept', target: v.id, branchId: v.branch_id, detail: { fee: w.fee, withheld } },
      };
    },
  });
}
