import * as z from 'zod';
import type { EventSpec } from '../../core/command.ts';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { log } from '../../core/log.ts';
import { type App, cut, id, money, obj, read, required, shown, write } from '../../core/router.ts';
import { confirmWrites } from '../engine.ts';
import { closeClaim, depositClaim, depositHeld, getVisit, heldGuard, type VisitRow, visitEvent, waiverOpen } from '../visits.ts';
import { depositEvents } from './collect.ts';
import { branchParams, itemParams, needAny, outlet, reference } from './common.ts';
import { ACCOUNT, CHANNEL_ACCOUNT, journalWrites } from './ledger.ts';
import { getTender, openDrawer, readReference, received, referenceGuard, stored, takeCash } from './tenders.ts';
import { waiverList } from './waivers.ts';

const HELD = `COALESCE(SUM(CASE WHEN e.kind = 'verified' THEN e.amount WHEN e.kind IN ('applied','released','withheld','disputed') THEN -e.amount ELSE 0 END), 0)`;

export function depositRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/deposits',
    tag: 'deposits',
    summary: 'Deposits that need someone: waiting for a transfer, said to be sent, arrived too late, to give back, to review or disputed',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      needAny(ctx, ['tenders.verify', 'ledger.read'], params.branchId);
      const b = params.branchId;
      const since = ctx.now - 180 * 86_400;
      const [waiting, loose, contested, said, ended, asked] = (await ctx.db.many([
        sql`SELECT v.id, v.code, v.starts, v.version, v.deposit_required AS required, v.hold_expires AS holdExpires, c.name AS client,
              (SELECT COALESCE(SUM(amount), 0) FROM deposit_events e WHERE e.visit_id = v.id AND e.kind = 'verified') AS received,
              (SELECT p.at FROM deposit_events p WHERE p.visit_id = v.id AND p.kind = 'pending' AND p.closed_at IS NULL) AS claimedAt
            FROM visits v JOIN clients c ON c.id = v.client_id WHERE v.state = 'held' AND v.hold_expires > ${ctx.now} AND v.branch_id = ${b} AND v.deposit_required > 0
              AND EXISTS (SELECT 1 FROM deposit_events e WHERE e.visit_id = v.id AND e.kind = 'requested') ORDER BY v.hold_expires LIMIT ${query.shown + 1}`,
        sql`SELECT * FROM (SELECT t.id, t.channel, t.reference, t.verified_at AS at, v.id AS visitId, v.code, v.state AS visitState, c.name AS client, t.invoice_id AS invoiceId, i.number AS invoice,
              t.amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed') AS amount
            FROM tenders t LEFT JOIN invoices i ON i.id = t.invoice_id LEFT JOIN visits v ON v.id = t.visit_id LEFT JOIN clients c ON c.id = COALESCE(v.client_id, i.client_id) WHERE t.branch_id = ${b} AND t.state = 'unmatched') WHERE amount > 0 ORDER BY at LIMIT ${query.shown + 1}`,
        sql`SELECT t.id, t.channel, t.reference, t.amount, t.note, t.verified_at AS at, t.invoice_id AS invoiceId, v.id AS visitId, v.code, c.name AS client
            FROM tenders t LEFT JOIN visits v ON v.id = t.visit_id LEFT JOIN clients c ON c.id = v.client_id WHERE t.branch_id = ${b} AND t.state = 'disputed' ORDER BY t.verified_at LIMIT ${query.shown + 1}`,
        // The hold is over, but the client said the money was sent. It may be in the bank record.
        sql`SELECT v.id, v.code, v.starts, v.state, v.deposit_required AS required, v.hold_expires AS holdExpires, c.name AS client, p.at AS claimedAt, v.deposit_required - p.amount AS received
            FROM deposit_events p INDEXED BY deposit_claim_open CROSS JOIN visits v ON v.id = p.visit_id LEFT JOIN clients c ON c.id = v.client_id
            WHERE p.kind = 'pending' AND p.closed_at IS NULL AND v.branch_id = ${b} AND NOT (v.state = 'held' AND v.hold_expires > ${ctx.now}) ORDER BY p.at LIMIT ${query.shown + 1}`,
        {
          sql: `WITH d AS (SELECT DISTINCT visit_id FROM tenders WHERE branch_id = ? AND state IN ('verified','disputed') AND purpose = 'deposit' AND visit_id IS NOT NULL AND created_at > ?)
            SELECT * FROM (SELECT v.id, v.code, v.state, v.starts, v.billed, c.name AS client, ${HELD} AS held,
              COALESCE(SUM(CASE WHEN e.kind = 'withheld' THEN e.amount END), 0) AS withheld, COALESCE(SUM(CASE WHEN e.kind = 'released' THEN e.amount END), 0) AS released,
              (SELECT decision FROM deposit_reviews w WHERE w.visit_id = v.id) AS decision,
              EXISTS (SELECT 1 FROM fee_waivers f WHERE f.visit_id = v.id AND f.state = 'pending') AS undecided,
              (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE t.visit_id = v.id AND t.state <> 'unmatched' AND r.invoice_id IS NULL AND r.state <> 'failed') AS refunded
            FROM d JOIN visits v ON v.id = d.visit_id LEFT JOIN clients c ON c.id = v.client_id JOIN deposit_events e ON e.visit_id = v.id
            WHERE v.state NOT IN ('confirmed','arrived','in_service') AND NOT (v.state = 'held' AND v.hold_expires > ?) GROUP BY v.id)
            WHERE (held > 0 AND (state <> 'completed' OR billed = 1)) OR (withheld > 0 AND decision IS NULL) OR released + IIF(decision = 'return', withheld, 0) > refunded
            ORDER BY starts DESC LIMIT ?`,
          args: [b, since, ctx.now, query.shown + 1],
        },
        waiverList(b, query.shown + 1),
      ])) as [
        unknown[],
        unknown[],
        unknown[],
        unknown[],
        { id: string; state: string; billed: number; held: number; withheld: number; released: number; decision: string | null; undecided: number; refunded: number }[],
        { id: string }[],
      ];
      const some = <T>(rows: readonly T[]) => cut(rows, query.shown).rows;
      const [awaiting, unmatched, disputed, claimed, closed, waivers] = [some(waiting), some(loose), some(contested), some(said), some(ended), some(asked)];
      return {
        asOf: ctx.now,
        more: [waiting, loose, contested, said, ended, asked].some((l) => l.length > query.shown),
        awaiting,
        unmatched,
        disputed,
        claimed,
        toReturn: closed.map((v) => ({ ...v, amount: v.released + (v.decision === 'return' ? v.withheld : 0) - v.refunded })).filter((v) => v.amount > 0),
        toReview: closed.filter((v) => v.withheld > 0 && !v.decision).map((v) => ({ ...v, amount: v.withheld })),
        // Money of a visit that ended without a decision, for example a part payment before the hold ran out,
        // or a deposit whose dispute ended after the bill was paid another way.
        waivers,
        stranded: closed.filter((v) => v.held > 0 && v.undecided === 0 && (v.state !== 'completed' || v.billed === 1)).map((v) => ({ ...v, amount: v.held })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/verify',
    tag: 'deposits',
    summary: 'Record a deposit that was seen in the merchant app or bank account. It confirms a live hold, or waits for review when the hold is gone',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({
        visitId: id,
        channel: z.enum(['cash', 'qris', 'transfer', 'card']),
        amount: money.min(1),
        reference: reference().nullable().default(null),
        seenInMerchantRecord: z.literal(true),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'tenders.verify', params.branchId);
      const [v, { date, branch }] = await Promise.all([getVisit(ctx, body.visitId, params.branchId), outlet(ctx, params.branchId)]);
      const held = await depositHeld(ctx, v.id);
      const target = accepts(v, held, ctx.now);
      // Cash that covers what is still asked for is rounded like at the till. The full deposit then counts as paid.
      const owed = target === 'hold' ? Math.max(0, v.deposit_required - held) : 0;
      const { amount, rounding } = body.channel === 'cash' ? takeCash(body.amount, owed, branch.currency) : { amount: body.amount, rounding: 0 };
      const enough = held + amount >= v.deposit_required;
      const outcome = target === 'none' ? 'review' : target === 'hold' && !enough ? 'partial' : 'confirmed';
      const tenderId = newId('tnd');
      const how: (Statement | Guard)[] = [];
      let fields: Record<string, string | number | null>;
      if (body.channel === 'cash') {
        const drawer = await openDrawer(ctx, params.branchId);
        how.push(drawer.guard);
        fields = { method: 'cash', merchant: '', cash_given: amount + rounding, change_given: 0, rounding, drawer_id: drawer.id };
      } else {
        if (!body.reference) throw invalid('reference_required');
        const m = stored(body.channel, params.branchId);
        const ref = readReference(body.channel, body.reference);
        how.push(referenceGuard(m, ref));
        fields = { ...m, reference: ref };
      }
      const events: EventSpec[] = outcome === 'confirmed' && target === 'hold' ? [visitEvent('visit.confirmed', v, v.version + 1)] : [];
      return {
        status: 201,
        body: { id: tenderId, outcome, received: held + (outcome === 'review' ? 0 : amount), required: v.deposit_required },
        write: [
          ...how,
          // Nothing may change between the check above and the commit: a hold that ran out meanwhile fails here.
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id}) = ${v.version}`),
          heldGuard(v.id, held),
          ...(target === 'hold' ? [guard('hold_ended', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND state = 'held' AND hold_expires > unixepoch())`)] : []),
          insert('tenders', {
            id: tenderId,
            branch_id: params.branchId,
            purpose: 'deposit',
            visit_id: v.id,
            amount,
            state: outcome === 'review' ? 'unmatched' : 'verified',
            created_by: actor.id,
            created_at: ctx.now,
            verified_by: actor.id,
            verified_at: ctx.now,
            ...fields,
          }),
          ...(outcome === 'review' ? [] : depositEvents(ctx, v.id, [{ tenderId, kind: 'verified', amount }])),
          closeClaim(ctx, v.id),
          ...(outcome === 'confirmed' && target === 'hold' ? confirmWrites(ctx, v.id, v.version) : []),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'tender', id: tenderId },
            entries: received(CHANNEL_ACCOUNT[body.channel], amount, outcome === 'review' ? ACCOUNT.unmatched : ACCOUNT.deposits, rounding),
          }),
        ],
        events,
        audit: { action: 'deposit.verify', target: v.id, branchId: params.branchId, detail: { tenderId, amount, outcome } },
        ...(outcome === 'review' ? { after: () => log('warn', 'deposit_late', { requestId: ctx.requestId, tenderId, visitId: v.id }) } : {}),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/:id/claim',
    tag: 'deposits',
    summary: 'Note that the client says the transfer was sent, or that nothing arrived after checking. Neither counts as money received',
    access: 'staff',
    params: itemParams,
    body: () => obj({ open: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'tenders.verify', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      if (body.open) {
        const claim = await depositClaim(ctx, v);
        return {
          body: { open: true, amount: claim.amount },
          write: claim.write,
          audit: { action: 'deposit.claim', target: v.id, branchId: params.branchId, detail: { by: 'staff', amount: claim.amount } },
        };
      }
      return {
        body: { open: false, amount: 0 },
        write: [guard('invalid_transition', sql`EXISTS (SELECT 1 FROM deposit_events WHERE visit_id = ${v.id} AND kind = 'pending' AND closed_at IS NULL)`), closeClaim(ctx, v.id)],
        audit: { action: 'deposit.claim_closed', target: v.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/:id/attach',
    tag: 'deposits',
    summary: 'Use money that arrived too late for another live visit of the same client',
    access: 'staff',
    params: itemParams,
    body: () => obj({ visitCode: z.string().trim().toUpperCase().length(6) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'tenders.verify', params.branchId);
      const t = await getTender(ctx, params.id, params.branchId);
      // Late money for a sale belongs to that sale's client and only goes back.
      if (t.state !== 'unmatched' || t.purpose !== 'deposit') throw conflict('invalid_transition');
      const v = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE branch_id = ${params.branchId} AND code = ${body.visitCode}`);
      if (!v) throw invalid('visit_unknown');
      const [held, { date }] = await Promise.all([depositHeld(ctx, v.id), outlet(ctx, params.branchId)]);
      const target = accepts(v, held, ctx.now);
      if (target === 'none') throw conflict('visit_not_open');
      const confirms = target === 'hold' && held + t.amount >= v.deposit_required;
      return {
        body: { outcome: confirms || target === 'open' ? 'confirmed' : 'partial', visitId: v.id },
        write: [
          guard('stale_version', sql`(SELECT version FROM tenders WHERE id = ${t.id} AND state = 'unmatched') = ${t.version}`),
          guard('refund_pending', sql`NOT EXISTS (SELECT 1 FROM refunds WHERE tender_id = ${t.id} AND state <> 'failed')`),
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id}) = ${v.version}`),
          heldGuard(v.id, held),
          sql`UPDATE tenders SET state = 'verified', visit_id = ${v.id}, version = version + 1 WHERE id = ${t.id}`,
          ...depositEvents(ctx, v.id, [{ tenderId: t.id, kind: 'verified', amount: t.amount }]),
          closeClaim(ctx, v.id),
          ...(confirms ? confirmWrites(ctx, v.id, v.version) : []),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'deposit_attach', id: t.id },
            entries: [
              [ACCOUNT.unmatched, t.amount],
              [ACCOUNT.deposits, -t.amount],
            ],
          }),
        ],
        events: confirms ? [visitEvent('visit.confirmed', v, v.version + 1)] : [],
        audit: { action: 'deposit.attach', target: v.id, branchId: params.branchId, detail: { tenderId: t.id, amount: t.amount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/:id/release',
    tag: 'deposits',
    summary: 'Mark the money of a visit that ended as something to give back',
    access: 'staff',
    params: itemParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'tenders.verify', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const live = v.state === 'held' && v.hold_expires > ctx.now;
      // A finished visit still needs its deposit until its bill is issued.
      const billed = sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND billed = 1)`;
      const ended =
        v.state === 'completed' ? await ctx.db.one({ sql: `SELECT 1 WHERE ${billed.sql}`, args: billed.args }) : ['held', 'expired', 'cancelled', 'no_show'].includes(v.state);
      if (live || !ended) throw conflict('invalid_transition');
      const held = await depositHeld(ctx, v.id);
      const open = waiverOpen(v.id);
      if (held <= 0) throw conflict('nothing_held');
      return {
        body: { amount: held },
        write: [
          heldGuard(v.id, held),
          guard('waiver_open', { sql: `NOT ${open.sql}`, args: open.args }),
          ...(v.state === 'completed' ? [guard('invalid_transition', billed)] : []),
          ...depositEvents(ctx, v.id, [{ tenderId: null, kind: 'released', amount: held }]),
        ],
        audit: { action: 'deposit.release', target: v.id, branchId: params.branchId, detail: { amount: held } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/:id/review',
    tag: 'deposits',
    summary: 'Decide whether a deposit withheld after a late cancellation or no-show is kept or given back',
    access: 'staff',
    params: itemParams,
    body: () => obj({ decision: z.enum(['keep', 'return']), reason: required(300) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'refunds.approve', params.branchId);
      const [v, { date }] = await Promise.all([getVisit(ctx, params.id, params.branchId), outlet(ctx, params.branchId)]);
      const row = await ctx.db.one<{ amount: number }>(sql`SELECT COALESCE(SUM(amount), 0) AS amount FROM deposit_events WHERE visit_id = ${v.id} AND kind = 'withheld'`);
      const amount = row?.amount ?? 0;
      if (amount <= 0) throw conflict('nothing_held');
      return {
        body: { decision: body.decision, amount },
        write: [
          guard('already_decided', sql`NOT EXISTS (SELECT 1 FROM deposit_reviews WHERE visit_id = ${v.id})`),
          // After a lost dispute the money is gone, so there is nothing left to keep.
          ...(body.decision === 'keep'
            ? [
                guard(
                  'nothing_held',
                  sql`(SELECT COALESCE(SUM(t.amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed')), 0)
                    FROM tenders t WHERE t.visit_id = ${v.id} AND t.purpose = 'deposit' AND t.state IN ('verified','disputed')) >= ${amount}`,
                ),
              ]
            : []),
          insert('deposit_reviews', { visit_id: v.id, branch_id: params.branchId, amount, decision: body.decision, reason: body.reason, actor: actor.id, at: ctx.now }),
          ...(body.decision === 'keep'
            ? journalWrites(ctx, {
                branchId: params.branchId,
                date,
                source: { type: 'deposit_kept', id: v.id },
                entries: [
                  [ACCOUNT.deposits, amount],
                  [ACCOUNT.cancellation, -amount],
                ],
              })
            : []),
        ],
        audit: { action: 'deposit.review', target: v.id, branchId: params.branchId, detail: { decision: body.decision, amount } },
      };
    },
  });
}

/** Where a payment for this visit can go. A late or second payment never forces a reservation. */
function accepts(v: VisitRow, held: number, now: number): 'hold' | 'open' | 'none' {
  if (v.state === 'held') return v.hold_expires > now && v.client_id && v.deposit_required > 0 ? 'hold' : 'none';
  return ['confirmed', 'arrived', 'in_service'].includes(v.state) && held === 0 ? 'open' : 'none';
}
