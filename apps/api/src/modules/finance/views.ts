import { type Ctx, can } from '../../core/context.ts';
import { json, sql } from '../../core/db.ts';
import type { BranchRow } from '../branches.ts';
import type { Cart, Quoted } from './cart.ts';
import { depositPlan, type InvoiceRow, type LineRow, linesOf } from './collect.ts';
import { isAlone } from './two-people.ts';

interface Title {
  id: string;
  en: string;
}

/** Frozen when the invoice is issued. A reprint shows exactly this. It holds no notes, answers or photos. */
export interface Snapshot {
  salon: string;
  branch: { name: string; address: string; city: string; phone: string; timeZone: string; footer: Title };
  visitCode: string | null;
  cashier: string;
  people: Record<string, string>;
  promo: { code: string; amount: number } | null;
  membership: { title: Title; bps: number; amount: number } | null;
}

const clientName = (ctx: Ctx, clientId: string | null) => (clientId ? ctx.db.one<{ id: string; name: string }>(sql`SELECT id, name FROM clients WHERE id = ${clientId}`) : null);

/**
 * Who pays for everyone, chosen when a group was booked. A bill keeps its group, whose payer never changes.
 * Bills from before that was kept are found through their visit. Only the name is shown.
 */
const groupPayer = (ctx: Ctx, inv: Pick<InvoiceRow, 'party_id' | 'visit_id'>) =>
  inv.party_id || inv.visit_id
    ? ctx.db.one<{ id: string; name: string }>(sql`SELECT c.id, c.name FROM parties p JOIN clients c ON c.id = p.payer_client_id
        WHERE p.id = COALESCE(${inv.party_id}, (SELECT party_id FROM visits WHERE id = ${inv.visit_id}))`)
    : null;

export async function draftView(
  ctx: Ctx,
  b: BranchRow,
  serviceBps: number,
  inv: Pick<InvoiceRow, 'id' | 'version' | 'client_id' | 'party_id' | 'visit_id'>,
  cart: Cart,
  q: Quoted,
) {
  const total = q.sale.total + q.tip;
  const [client, payer, deposit] = await Promise.all([clientName(ctx, inv.client_id), groupPayer(ctx, inv), q.visit ? depositPlan(ctx, q.visit.id, total - q.sale.prepaid) : null]);
  return {
    id: inv.id,
    state: 'draft' as const,
    version: inv.version,
    timeZone: b.time_zone,
    visit: q.visit && { id: q.visit.id, code: q.visit.code, starts: q.visit.starts, state: q.visit.state },
    client,
    payer,
    cart,
    lines: q.lines.map((l, i) => {
      const p = q.sale.lines[i];
      return {
        key: l.id,
        kind: l.kind,
        prepaid: l.mode === 'prepaid',
        fromVisit: q.visit !== null && !cart.lines.some((c) => c.key === l.id),
        title: l.title,
        qty: l.qty,
        unitPrice: l.unitPrice,
        amount: l.amount,
        discount: p?.discount ?? 0,
        net: p?.net ?? l.amount,
        staff: l.staff,
      };
    }),
    totals: {
      subtotal: q.sale.subtotal,
      discount: q.sale.discount,
      serviceCharge: q.sale.serviceCharge,
      serviceBps,
      tax: q.sale.tax,
      taxBps: b.tax_bps,
      taxInclusive: b.tax_inclusive === 1,
      tip: q.tip,
      total,
      prepaid: q.sale.prepaid,
      deposit: deposit?.applied ?? 0,
      due: total - q.sale.prepaid - (deposit?.applied ?? 0),
    },
    discounts: Object.fromEntries(q.sale.applied.map((a) => [a.id.replace(/^manual:/, ''), a.amount])),
    promo: q.promo,
    membership: q.membership,
    blockers: q.blockers,
    pendingDiscounts: q.pendingDiscounts,
  };
}

export const lineView = (l: LineRow) => ({
  id: l.id,
  kind: l.kind,
  title: { id: l.title_id, en: l.title_en },
  qty: l.qty,
  unitPrice: l.unit_price,
  amount: l.amount,
  discount: l.discount,
  net: l.amount - l.discount,
  prepaid: l.package_use_id !== null,
  /** What this line adds to the bill, with tax and service charge. */
  gross: l.earned + l.tax + l.service_charge,
});

export interface PaymentView {
  id: string;
  channel: string;
  state: string;
  /** What it settles. Cash that was kept is this plus the rounding. */
  amount: number;
  rounding: number;
  reference: string | null;
  given: number | null;
  change: number | null;
  at: number;
  deposit: boolean;
  /** Still possible to give back through this payment. */
  refundable: number;
}

/** Payments of an invoice, including deposits that were applied to it. */
export function paymentsOf(ctx: Ctx, invoiceId: string): Promise<PaymentView[]> {
  return ctx.db.all<PaymentView>(sql`
    SELECT id, channel, state, amount, rounding, reference, cash_given AS given, change_given AS change, COALESCE(verified_at, created_at) AS at, 0 AS deposit,
      CASE WHEN state IN ('verified','disputed') THEN amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed') ELSE 0 END AS refundable
    FROM tenders t WHERE invoice_id = ${invoiceId}
    UNION ALL
    SELECT t.id, t.channel, t.state, e.amount, 0, t.reference, NULL, NULL, t.verified_at, 1,
      e.amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.invoice_id = e.invoice_id AND r.state <> 'failed')
    FROM deposit_events e JOIN tenders t ON t.id = e.tender_id WHERE e.invoice_id = ${invoiceId} AND e.kind = 'applied'
    ORDER BY at, id`);
}

/** An issued invoice as the receipt shows it, in one place for the till, the printer and the client. */
export async function receiptView(ctx: Ctx, inv: InvoiceRow) {
  const [lines, payments, refunds] = await Promise.all([
    linesOf(ctx, inv.id),
    paymentsOf(ctx, inv.id),
    ctx.db.all<{ id: string; number: string; amount: number; rounding: number; at: number }>(
      sql`SELECT id, number, amount, rounding, settled_at AS at FROM refunds WHERE invoice_id = ${inv.id} AND state = 'succeeded' ORDER BY settled_at, id`,
    ),
  ]);
  const paid = payments.filter((p) => p.state === 'verified' || p.state === 'disputed').reduce((a, p) => a + p.amount, 0);
  return {
    id: inv.id,
    number: inv.number,
    state: inv.state,
    version: inv.version,
    date: inv.business_date,
    issuedAt: inv.issued_at,
    snapshot: json<Snapshot | null>(inv.snapshot, null),
    lines: lines.map(lineView),
    totals: {
      subtotal: inv.subtotal,
      discount: inv.discount,
      serviceCharge: inv.service_charge,
      serviceBps: inv.service_bps,
      tax: inv.tax,
      taxBps: inv.tax_bps,
      taxInclusive: inv.tax_inclusive === 1,
      tip: inv.tip,
      total: inv.total,
      prepaid: inv.prepaid,
      paid,
      due: inv.state === 'void' ? 0 : inv.total - inv.prepaid - paid - inv.written_off,
      writtenOff: inv.written_off,
      refunded: refunds.reduce((a, r) => a + r.amount, 0),
    },
    payments: payments
      .filter((p) => p.state === 'verified' || p.state === 'disputed')
      .map(({ id, channel, amount, rounding, reference, given, change, at, deposit }) => ({
        id,
        channel,
        amount,
        rounding,
        reference,
        given,
        change,
        at,
        deposit: Boolean(deposit),
      })),
    refunds,
  };
}
export type Receipt = Awaited<ReturnType<typeof receiptView>>;

/** The same invoice for the desk, with what can still be done to it. */
export async function issuedView(ctx: Ctx, inv: InvoiceRow) {
  const asked = inv.void_by !== null && (inv.state === 'issued' || inv.state === 'partially_paid');
  const [receipt, client, payer, payments, open, alone] = await Promise.all([
    receiptView(ctx, inv),
    clientName(ctx, inv.client_id),
    groupPayer(ctx, inv),
    paymentsOf(ctx, inv.id),
    ctx.db.all(sql`SELECT r.id, r.number, r.amount, r.reason, r.state, r.approved_by <> '' AS approved, r.created_by = ${ctx.actor.id} AS mine, r.created_at AS at, u.name AS requestedBy
      FROM refunds r LEFT JOIN users u ON u.id = substr(r.created_by, 7) AND r.created_by = 'staff:' || u.id WHERE r.invoice_id = ${inv.id} ORDER BY r.created_at, r.id`),
    asked && can(ctx, 'refunds.approve', inv.branch_id) ? isAlone(ctx, 'refunds.approve', inv.branch_id) : false,
  ]);
  return {
    ...receipt,
    client,
    payer,
    visitId: inv.visit_id,
    voidRequest: asked ? { kind: inv.close_as, reason: inv.void_reason, mine: inv.void_by === ctx.actor.id, alone } : null,
    /** How it ended without being paid in full, and whether one person did both halves. */
    closed: inv.voided_by ? { kind: inv.close_as, reason: inv.void_reason, alone: inv.alone === 1 } : null,
    allPayments: payments.map((p) => ({ ...p, deposit: Boolean(p.deposit) })),
    refundRequests: (open as { approved: number; mine: number }[]).map((r) => ({ ...r, approved: r.approved === 1, mine: r.mine === 1 })),
  };
}
