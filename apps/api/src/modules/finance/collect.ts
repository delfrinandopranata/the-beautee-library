import type { EventSpec } from '../../core/command.ts';
import type { Ctx } from '../../core/context.ts';
import { newId, randomCode, sha256 } from '../../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';

export interface InvoiceRow {
  id: string;
  branch_id: string;
  number: string | null;
  visit_id: string | null;
  client_id: string | null;
  /** The group of the visit. Its payer pays this bill. */
  party_id: string | null;
  state: 'draft' | 'issued' | 'partially_paid' | 'settled' | 'void';
  business_date: string;
  subtotal: number;
  discount: number;
  tax: number;
  earned: number;
  tip: number;
  total: number;
  tax_bps: number;
  tax_inclusive: number;
  service_charge: number;
  service_bps: number;
  prepaid: number;
  snapshot: string | null;
  cart: string | null;
  void_reason: string | null;
  void_by: string | null;
  voided_by: string | null;
  close_as: 'void' | 'write_off';
  written_off: number;
  alone: number;
  created_by: string;
  created_at: number;
  issued_at: number | null;
  settled_at: number | null;
  version: number;
}

export interface LineRow {
  id: string;
  seq: number;
  kind: 'service' | 'product' | 'package' | 'membership' | 'gift';
  ref_id: string;
  title_id: string;
  title_en: string;
  qty: number;
  unit_price: number;
  amount: number;
  discount: number;
  tax: number;
  service_charge: number;
  earned: number;
  staff: string;
  package_use_id: string | null;
}

export async function getInvoice(ctx: Ctx, invoiceId: string, branchId: string): Promise<InvoiceRow> {
  const row = await ctx.db.one<InvoiceRow>(sql`SELECT * FROM invoices WHERE id = ${invoiceId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

export const linesOf = (ctx: Ctx, invoiceId: string) => ctx.db.all<LineRow>(sql`SELECT * FROM invoice_lines WHERE invoice_id = ${invoiceId} ORDER BY seq`);

/** Money collected for an invoice: verified tenders plus deposits applied to it. */
export async function collected(ctx: Ctx, invoiceId: string): Promise<number> {
  const row = await ctx.db.one<{ paid: number }>(sql`SELECT
    (SELECT COALESCE(SUM(amount), 0) FROM tenders WHERE invoice_id = ${invoiceId} AND state IN ('verified','disputed')) +
    (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE invoice_id = ${invoiceId} AND kind = 'applied') AS paid`);
  return row?.paid ?? 0;
}

export function invoicePaid(inv: Pick<InvoiceRow, 'id' | 'branch_id' | 'visit_id' | 'client_id'>, version: number): EventSpec {
  return {
    topic: 'invoice.paid',
    branchId: inv.branch_id,
    payload: { invoiceId: inv.id, visitId: inv.visit_id, clientId: inv.client_id, version },
    dedupe: `invoice.paid:${inv.id}`,
  };
}

export interface GiftCode {
  lineId: string;
  accountId: string;
  code: string;
  amount: number;
}

/** Codes are shown once. Only a hash is stored. */
export async function newGiftCode(): Promise<{ code: string; hash: string; hint: string }> {
  const code = randomCode(12);
  return { code: code.replace(/(.{4})(?=.)/g, '$1-'), hash: await giftHash(code), hint: code.slice(-4) };
}
export const giftHash = (code: string) => sha256(`gift:${code.replace(/[^a-z0-9]/gi, '').toUpperCase()}`);

/**
 * Part payments for a package or membership that went back before the bill was settled. One that was refunded
 * completely is not handed out. Anything else is refused, or the client would get it for less than its price.
 */
async function returnedBefore(ctx: Ctx, invoiceId: string, lines: readonly Pick<LineRow, 'id' | 'kind' | 'earned'>[]) {
  const plans = lines.filter((l) => l.kind === 'package' || l.kind === 'membership');
  if (!plans.length) return { write: [], whole: () => false };
  const rows = await ctx.db.all<{ state: string; lines: string }>(sql`SELECT state, lines FROM refunds WHERE invoice_id = ${invoiceId} AND state <> 'failed'`);
  const of = (lineId: string, state: string) =>
    rows
      .filter((r) => r.state === state)
      .flatMap((r) => json<{ lineId: string; amount: number }[]>(r.lines, []))
      .filter((x) => x.lineId === lineId)
      .reduce((a, x) => a + x.amount, 0);
  for (const l of plans) {
    if (of(l.id, 'pending') > 0) throw conflict('refund_pending');
    const amount = of(l.id, 'succeeded');
    if (amount > 0 && amount < l.earned) throw conflict('prepaid_refunded');
  }
  return {
    write: [guard('refund_pending', sql`(SELECT COUNT(*) FROM refunds WHERE invoice_id = ${invoiceId} AND state <> 'failed') = ${rows.length}`)],
    whole: (l: Pick<LineRow, 'id' | 'kind' | 'earned'>) => plans.includes(l) && l.earned > 0 && of(l.id, 'succeeded') >= l.earned,
  };
}

/** Prepaid value becomes usable only when its invoice is fully paid. */
export async function activateWrites(
  ctx: Ctx,
  inv: Pick<InvoiceRow, 'id' | 'branch_id' | 'client_id'>,
  lines: readonly Pick<LineRow, 'id' | 'kind' | 'ref_id' | 'earned'>[],
): Promise<{ write: (Statement | Guard)[]; gifts: GiftCode[] }> {
  const write: (Statement | Guard)[] = [];
  const gifts: GiftCode[] = [];
  const back = await returnedBefore(ctx, inv.id, lines);
  write.push(...back.write);
  for (const l of lines) {
    if (back.whole(l)) continue;
    if (l.kind === 'package') {
      const plan = await ctx.db.one<{ service_ids: string; branch_ids: string; visits: number; valid_days: number }>(
        sql`SELECT service_ids, branch_ids, visits, valid_days FROM package_plans WHERE id = ${l.ref_id}`,
      );
      if (!plan) throw notFound();
      write.push(
        insert('packages', {
          id: newId('pkg'),
          plan_id: l.ref_id,
          client_id: inv.client_id,
          invoice_line_id: l.id,
          visits: plan.visits,
          price: l.earned,
          terms: JSON.stringify({ serviceIds: json(plan.service_ids, []), branchIds: json(plan.branch_ids, []), validDays: plan.valid_days }),
          expires_at: ctx.now + plan.valid_days * 86_400,
        }),
      );
    } else if (l.kind === 'membership') {
      const [plans, live] = (await ctx.db.many([
        sql`SELECT period_days, service_discount_bps, terms_id, terms_en FROM membership_plans WHERE id = ${l.ref_id}`,
        sql`SELECT id, state, ends_at, price, recognised, version FROM memberships WHERE client_id = ${inv.client_id} AND state IN ('active','frozen')`,
      ])) as [
        { period_days: number; service_discount_bps: number; terms_id: string; terms_en: string }[],
        { id: string; state: string; ends_at: number; price: number; recognised: number; version: number }[],
      ];
      const plan = plans[0];
      if (!plan) throw notFound();
      const old = live[0];
      if (old?.state === 'frozen') throw conflict('membership_frozen');
      // Renewing early adds the new period after the current one and carries its unearned value along.
      const carried = old ? old.price - old.recognised : 0;
      if (old) {
        write.push(
          guard('stale_version', sql`(SELECT version FROM memberships WHERE id = ${old.id}) = ${old.version}`),
          sql`UPDATE memberships SET state = 'ended', recognised = price, version = version + 1 WHERE id = ${old.id}`,
        );
      }
      write.push(
        insert('memberships', {
          id: newId('mem'),
          plan_id: l.ref_id,
          client_id: inv.client_id,
          state: 'active',
          starts_at: ctx.now,
          ends_at: Math.max(ctx.now, old?.ends_at ?? 0) + plan.period_days * 86_400,
          terms: JSON.stringify({ serviceDiscountBps: plan.service_discount_bps, periodDays: plan.period_days, branchId: inv.branch_id, id: plan.terms_id, en: plan.terms_en }),
          invoice_line_id: l.id,
          price: l.earned + carried,
        }),
      );
    } else if (l.kind === 'gift') {
      const { code, hash, hint } = await newGiftCode();
      const accountId = newId('crd');
      // Part payments may have been given back already. The entry below works it out again as it commits.
      const back = sql`(SELECT COALESCE(SUM(json_extract(x.value, '$.amount')), 0) FROM refunds r, json_each(r.lines) x
        WHERE r.invoice_id = ${inv.id} AND r.state = 'succeeded' AND json_extract(x.value, '$.lineId') = ${l.id})`;
      const amount = l.earned - ((await ctx.db.one<{ n: number }>({ sql: `SELECT ${back.sql} AS n`, args: back.args }))?.n ?? 0);
      gifts.push({ lineId: l.id, accountId, code, amount });
      write.push(
        insert('credit_accounts', {
          id: accountId,
          kind: 'gift',
          client_id: null,
          code_hash: hash,
          code_hint: hint,
          branch_id: inv.branch_id,
          created_by: ctx.actor.id,
          invoice_line_id: l.id,
        }),
        {
          sql: `INSERT INTO credit_entries (id, account_id, amount, source, at) SELECT ?, ?, n, ?, ? FROM (SELECT ? - ${back.sql} AS n) WHERE n > 0`,
          args: [newId('cre'), accountId, `issue:${l.id}`, ctx.now, l.earned, ...back.args],
        },
      );
    }
  }
  return { write, gifts };
}

/**
 * Move an issued invoice forward after money arrived. The version guard makes parallel payments line
 * up, so the outstanding balance used here is always the real one.
 */
export async function advance(
  ctx: Ctx,
  inv: InvoiceRow,
  /** The amount, or how to work it out from what is still due. */
  wanted: number | ((due: number) => number),
): Promise<{ amount: number; before: Guard[]; after: (Statement | Guard)[]; events: EventSpec[]; gifts: GiftCode[]; due: number }> {
  if (inv.state !== 'issued' && inv.state !== 'partially_paid') throw conflict('invalid_transition');
  const due = inv.total - inv.prepaid - (await collected(ctx, inv.id));
  const amount = typeof wanted === 'number' ? wanted : wanted(due);
  if (amount > due) throw conflict('tender_exceeds_due', { due });
  const paid = amount === due;
  const activation = paid ? await activateWrites(ctx, inv, await linesOf(ctx, inv.id)) : { write: [], gifts: [] };
  return {
    amount,
    due: due - amount,
    gifts: activation.gifts,
    before: [guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id}) = ${inv.version}`)],
    after: [
      sql`UPDATE invoices SET state = ${paid ? 'settled' : 'partially_paid'}, settled_at = ${paid ? ctx.now : null}, version = version + 1 WHERE id = ${inv.id}`,
      ...activation.write,
    ],
    events: paid ? [invoicePaid(inv, inv.version + 1)] : [],
  };
}

export interface DepositPart {
  tenderId: string;
  amount: number;
}

/** Verified deposits of a visit that can pay for its invoice, oldest first. Anything above the total goes back to the client. */
export async function depositPlan(ctx: Ctx, visitId: string, limit: number): Promise<{ parts: DepositPart[]; applied: number; excess: number; held: number; guard: Guard }> {
  const [events, tenders] = (await ctx.db.many([
    sql`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN kind = 'verified' THEN amount WHEN kind IN ('applied','released','withheld','disputed') THEN -amount ELSE 0 END), 0) AS held FROM deposit_events WHERE visit_id = ${visitId}`,
    sql`SELECT t.id, t.amount - (SELECT COALESCE(SUM(amount), 0) FROM deposit_events e WHERE e.tender_id = t.id AND e.kind = 'applied')
          - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed') AS free
        FROM tenders t WHERE t.visit_id = ${visitId} AND t.purpose = 'deposit' AND t.state = 'verified' ORDER BY t.verified_at, t.id`,
  ])) as [{ n: number; held: number }[], { id: string; free: number }[]];
  const held = Math.max(0, events[0]?.held ?? 0);
  let left = Math.min(held, limit);
  const parts: DepositPart[] = [];
  for (const t of tenders) {
    const amount = Math.min(left, t.free);
    if (amount <= 0) continue;
    parts.push({ tenderId: t.id, amount });
    left -= amount;
  }
  const applied = parts.reduce((a, p) => a + p.amount, 0);
  return {
    parts,
    applied,
    held,
    excess: held - applied,
    guard: guard('stale_version', sql`(SELECT COUNT(*) FROM deposit_events WHERE visit_id = ${visitId}) = ${events[0]?.n ?? 0}`),
  };
}

export function depositEvents(ctx: Ctx, visitId: string, rows: { tenderId: string | null; kind: string; amount: number; invoiceId?: string | null }[]): Statement[] {
  return insertMany(
    'deposit_events',
    ['id', 'visit_id', 'tender_id', 'kind', 'amount', 'invoice_id', 'actor', 'at'],
    rows.map((r) => [newId('dep'), visitId, r.tenderId, r.kind, r.amount, r.invoiceId ?? null, ctx.actor.id, ctx.now]),
  );
}
