import { addDays, toInstant, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Guard, guard, json, type Statement, sql } from '../../core/db.ts';
import { type Delivery, every, type OutboxEvent, onEvent } from '../../core/jobs.ts';
import { notice } from '../notices.ts';
import { tellClient } from '../reminders.ts';
import { getItems, type VisitRow } from '../visits.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { reserveWrites } from './prepaid.ts';
import { fittingPackages, membershipEarned, refundWaits } from './prepaid-rules.ts';

const visitOf = (ctx: Ctx, visitId: unknown) => ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${String(visitId)}`);

/** A client with fitting packages gets a visit set aside for each service they cover when the booking is confirmed. The desk can release them. */
async function reserveForVisit(ctx: Ctx, visitId: unknown): Promise<Delivery> {
  const v = await visitOf(ctx, visitId);
  if (!v?.client_id || v.state !== 'confirmed') return { suppress: 'not_applicable' };
  const [items, taken] = await Promise.all([getItems(ctx, v.id), ctx.db.all<{ item_id: string }>(sql`SELECT item_id FROM package_uses WHERE visit_id = ${v.id}`)]);
  const fits = await fittingPackages(
    ctx,
    v,
    items.filter((i) => !taken.some((t) => t.item_id === i.id)),
  );
  if (fits.length) {
    return {
      write: [
        guard('invalid_transition', sql`(SELECT state FROM visits WHERE id = ${v.id}) = 'confirmed'`),
        ...fits.flatMap((f) => reserveWrites(ctx, v.id, f.itemId, f.packageId)),
      ],
    };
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

/**
 * Money went back to a client. Someone without an account hears it from the desk, unless it was cash,
 * which was put in their hand.
 */
async function tellReturned(ctx: Ctx, e: OutboxEvent, kind: 'refund_done' | 'deposit_returned'): Promise<Delivery> {
  const r = await ctx.db.one<{ amount: number; method: string; visit_id: string | null; client_id: string | null; user_id: string | null; number: string | null }>(sql`
    SELECT r.amount, t.method, COALESCE(i.visit_id, v.id) AS visit_id, c.id AS client_id, c.user_id, i.number
    FROM refunds r JOIN tenders t ON t.id = r.tender_id LEFT JOIN invoices i ON i.id = r.invoice_id LEFT JOIN visits v ON v.id = t.visit_id AND r.invoice_id IS NULL
      LEFT JOIN clients c ON c.id = COALESCE(i.client_id, v.client_id) WHERE r.id = ${String(e.payload.refundId ?? '')}`);
  if (!r?.client_id) return { suppress: 'no_client' };
  return {
    write: await tellClient(ctx, r.client_id, {
      kind,
      key: `${kind}:${e.id}`,
      branchId: e.branchId,
      visitId: r.visit_id,
      params: { amount: r.amount, ...(r.number ? { number: r.number } : {}) },
      byHand: !r.user_id && r.method !== 'cash',
    }),
  };
}

const ENDING = 14 * 86_400;
/** Two weeks before a package ends, a client who still has visits to book hears about it. Short packages are left out: they were just bought. */
async function packagesEnding(ctx: Ctx): Promise<void> {
  const rows = await ctx.db.all<{ id: string; expires_at: number; client_id: string; user_id: string | null; branch_id: string; left: number }>({
    sql: `SELECT p.id, p.expires_at, p.client_id, c.user_id, i.branch_id, p.visits - (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state <> 'released') AS left
      FROM packages p JOIN clients c ON c.id = p.client_id JOIN invoice_lines l ON l.id = p.invoice_line_id JOIN invoices i ON i.id = l.invoice_id
      WHERE p.state = 'active' AND p.expires_at > ? AND p.expires_at <= ? AND p.expires_at - p.created_at > ? AND left > 0 AND NOT ${refundWaits('p.invoice_line_id')}
        AND c.anonymized_at IS NULL AND c.merged_into IS NULL AND (c.user_id IS NOT NULL OR c.contact IN ('whatsapp','phone','email'))
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.event_id IN ('package_ending:' || p.id || ':' || p.expires_at || ':inbox', 'package_ending:' || p.id || ':' || p.expires_at || ':desk'))
      ORDER BY p.expires_at LIMIT 10`,
    args: [ctx.now + 86_400, ctx.now + ENDING, 2 * ENDING],
  });
  for (const p of rows) {
    await ctx.db.write(
      await tellClient(ctx, p.client_id, {
        kind: 'package_ending',
        key: `package_ending:${p.id}:${p.expires_at}`,
        branchId: p.branch_id,
        params: { packageId: p.id, left: p.left, expires: p.expires_at },
        byHand: !p.user_id,
      }),
    );
  }
}

export function financeEvents(): void {
  onEvent('visit.confirmed', (ctx, e) => reserveForVisit(ctx, e.payload.visitId));
  onEvent('visit.completed', async (ctx, e) => ({
    write: [sql`UPDATE package_uses SET state = 'used', decided_at = ${ctx.now} WHERE visit_id = ${String(e.payload.visitId)} AND state = 'reserved'`],
  }));
  onEvent('invoice.paid', async (ctx, e): Promise<Delivery> => {
    const row = await ctx.db.one<{ client_id: string; user_id: string | null; visit_id: string | null; number: string }>(
      sql`SELECT i.client_id, c.user_id, i.visit_id, i.number FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = ${String(e.payload.invoiceId)} AND c.anonymized_at IS NULL`,
    );
    if (!row?.visit_id) return { suppress: 'no_client' };
    return {
      write: [
        notice(
          ctx,
          { audience: 'client', clientId: row.client_id, userId: row.user_id },
          { kind: 'receipt_ready', key: `receipt_ready:${e.id}`, branchId: e.branchId, visitId: row.visit_id, params: { number: row.number } },
        ),
      ],
    };
  });
  onEvent('refund.settled', (ctx, e) => tellReturned(ctx, e, 'refund_done'));
  onEvent('deposit.returned', (ctx, e) => tellReturned(ctx, e, 'deposit_returned'));
  every('membership_revenue', false, recogniseMemberships);
  every('packages_ending', false, packagesEnding);
}
