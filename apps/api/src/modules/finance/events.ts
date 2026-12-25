import { addDays, toInstant, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Guard, guard, json, type Statement, sql } from '../../core/db.ts';
import { type Delivery, every, onEvent } from '../../core/jobs.ts';
import { notice } from '../notices.ts';
import { getItems, type VisitRow } from '../visits.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { reserveWrites, usablePackages } from './prepaid.ts';
import { membershipEarned, refundWaits } from './prepaid-rules.ts';

const visitOf = (ctx: Ctx, visitId: unknown) => ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${String(visitId)}`);

/** A client with a fitting package gets one visit set aside when the booking is confirmed. The desk can release it. */
async function reserveForVisit(ctx: Ctx, visitId: unknown): Promise<Delivery> {
  const v = await visitOf(ctx, visitId);
  if (!v?.client_id || v.state !== 'confirmed') return { suppress: 'not_applicable' };
  const [items, taken] = await Promise.all([getItems(ctx, v.id), ctx.db.all<{ item_id: string }>(sql`SELECT item_id FROM package_uses WHERE visit_id = ${v.id}`)]);
  for (const i of items) {
    if (taken.some((t) => t.item_id === i.id)) continue;
    const [first] = await usablePackages(ctx, v, i.service_id);
    // One service for each event keeps the balance check exact. The rest can be added at the desk.
    if (first) return { write: [guard('invalid_transition', sql`(SELECT state FROM visits WHERE id = ${v.id}) = 'confirmed'`), ...reserveWrites(ctx, v.id, i.id, first.id)] };
  }
  return { suppress: 'no_package' };
}

interface MembershipRow {
  id: string;
  client_id: string;
  state: string;
  starts_at: number;
  ends_at: number;
  frozen_at: number | null;
  price: number;
  recognised: number;
  terms: string;
  version: number;
  branch_id: string;
  time_zone: string;
}

/** Move earned membership value to revenue at each month end, at the end of the term and after a cancellation. */
async function recogniseMemberships(ctx: Ctx): Promise<void> {
  // Value that is being refunded waits, or the second payment of a refund would find nothing left to give back.
  const rows = await ctx.db.all<MembershipRow>({
    sql: `SELECT m.*, b.id AS branch_id, b.time_zone FROM memberships m JOIN branches b ON b.id = json_extract(m.terms, '$.branchId')
      WHERE m.recognised < m.price AND (m.state = 'cancelled' OR (m.state = 'active' AND m.ends_at <= ?)
        OR NOT EXISTS (SELECT 1 FROM journals j WHERE j.source_type = 'membership' AND j.source_id = m.id || ':' || strftime('%Y-%m', ?, 'unixepoch')))
        AND NOT ${refundWaits('m.invoice_line_id')}
      ORDER BY m.ends_at LIMIT 200`,
    args: [ctx.now, ctx.now],
  });
  // Many rows can have nothing to earn yet, such as paused ones. Only the ones that do count towards a run.
  let done = 0;
  for (const m of rows) {
    if (done === 10) return;
    const today = toLocal(ctx.now, m.time_zone).date;
    const over = m.state === 'cancelled' || (m.state === 'active' && m.ends_at <= ctx.now);
    const monthStart = toInstant(`${today.slice(0, 7)}-01`, 0, m.time_zone);
    const earned = over ? m.price : membershipEarned(m, json<{ periodDays?: number; pausedSeconds?: number }>(m.terms, {}), monthStart);
    const amount = earned - m.recognised;
    const ends = m.state === 'active' && m.ends_at <= ctx.now;
    if (amount <= 0 && !ends) continue;
    done++;
    // A finished month belongs in its own books unless they are closed already.
    const monthEnd = addDays(`${today.slice(0, 7)}-01`, -1);
    const closed = await ctx.db.one(sql`SELECT 1 FROM periods WHERE branch_id = ${m.branch_id} AND month = ${monthEnd.slice(0, 7)} AND state = 'closed'`);
    const write: (Statement | Guard)[] = [
      guard('stale_version', sql`(SELECT version FROM memberships WHERE id = ${m.id}) = ${m.version}`),
      sql`UPDATE memberships SET recognised = ${Math.max(earned, m.recognised)}, state = ${ends ? 'ended' : m.state}, version = version + 1 WHERE id = ${m.id}`,
      ...journalWrites(ctx, {
        branchId: m.branch_id,
        date: over || closed ? today : monthEnd,
        source: { type: 'membership', id: `${m.id}:${over ? 'end' : today.slice(0, 7)}` },
        entries: [
          [ACCOUNT.membership, amount],
          [ACCOUNT.membershipRevenue, -amount],
        ],
      }),
    ];
    await ctx.db.write(write);
  }
}

export function financeEvents(): void {
  onEvent('visit.confirmed', (ctx, e) => reserveForVisit(ctx, e.payload.visitId));
  onEvent('visit.completed', async (ctx, e) => ({
    write: [sql`UPDATE package_uses SET state = 'used', decided_at = ${ctx.now} WHERE visit_id = ${String(e.payload.visitId)} AND state = 'reserved'`],
  }));
  const tell =
    (kind: 'receipt_ready' | 'refund_sent') =>
    async (ctx: Ctx, e: { id: string; branchId: string | null; payload: Record<string, unknown> }): Promise<Delivery> => {
      const row = await ctx.db.one<{ client_id: string; user_id: string | null; visit_id: string | null; number: string }>(
        sql`SELECT i.client_id, c.user_id, i.visit_id, i.number FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = ${String(e.payload.invoiceId)} AND c.anonymized_at IS NULL`,
      );
      if (!row?.visit_id) return { suppress: 'no_client' };
      return {
        write: [
          notice(
            ctx,
            { audience: 'client', clientId: row.client_id, userId: row.user_id },
            { kind, key: `${kind}:${e.id}`, branchId: e.branchId, visitId: row.visit_id, params: { number: row.number } },
          ),
        ],
      };
    };
  onEvent('invoice.paid', tell('receipt_ready'));
  onEvent('refund.settled', tell('refund_sent'));
  every('membership_revenue', false, recogniseMemberships);
}
