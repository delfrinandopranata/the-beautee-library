import { allocate, cashBack, reversal } from '@tbl/domain';
import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId, randomCode } from '../../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type SqlValue, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, lazy, money, obj, read, required, shown, text, write } from '../../core/router.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { returnWrites } from '../operations/stock.ts';
import { getVisit } from '../visits.ts';
import { depositEvents, getInvoice, type InvoiceRow, type LineRow, linesOf } from './collect.ts';
import { branchParams, cleanReference, itemParams, needAny, numberWrites, outlet, reference } from './common.ts';
import { ACCOUNT, CHANNEL_ACCOUNT, type Channel, goodsCostWrites, journalWrites, REVENUE } from './ledger.ts';
import { packageLeft } from './prepaid-rules.ts';
import { getTender, openDrawer, type TenderRow } from './tenders.ts';
import { approval, isAlone } from './two-people.ts';
import { paymentsOf } from './views.ts';

/** Part of a line given back. `amount` is net sales, `gross` is what the client receives. */
export interface RefundLine {
  lineId: string;
  amount: number;
  tax: number;
  service: number;
  gross: number;
}

interface RefundRow {
  id: string;
  branch_id: string;
  tender_id: string;
  invoice_id: string | null;
  number: string;
  amount: number;
  earned: number;
  tax: number;
  tip: number;
  service_charge: number;
  lines: string;
  restock: string;
  reason: string;
  state: 'pending' | 'succeeded' | 'failed';
  approved_by: string;
  alone: number;
  created_by: string;
}

async function getRefund(ctx: Ctx, refundId: string, branchId: string): Promise<RefundRow> {
  const row = await ctx.db.one<RefundRow>(sql`SELECT * FROM refunds WHERE id = ${refundId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

/** What has already been given back or is reserved for each line of an invoice. */
async function earlier(ctx: Ctx, invoiceId: string) {
  const rows = await ctx.db.all<{ lines: string; tip: number; amount: number }>(sql`SELECT lines, tip, amount FROM refunds WHERE invoice_id = ${invoiceId} AND state <> 'failed'`);
  const byLine = new Map<string, RefundLine>();
  for (const l of rows.flatMap((r) => json<RefundLine[]>(r.lines, []))) {
    const sum = byLine.get(l.lineId) ?? { lineId: l.lineId, amount: 0, tax: 0, service: 0, gross: 0 };
    byLine.set(l.lineId, { lineId: l.lineId, amount: sum.amount + l.amount, tax: sum.tax + l.tax, service: sum.service + l.service, gross: sum.gross + l.gross });
  }
  return { byLine, tip: rows.reduce((a, r) => a + r.tip, 0), count: rows.length };
}

const line = lazy(() => obj({ lineId: id, amount: money.min(1) }));

/** Each payment that gives money back is decided on by itself, so each is news of its own. */
const tellWaiting = (ctx: Ctx, branchId: string, r: { id: string; amount: number }) =>
  tellApprovers(ctx, 'refunds.approve', { kind: 'refund_waits', key: `refund_waits:${r.id}`, branchId, params: { amount: r.amount } });

export function refundRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/refunds',
    tag: 'refunds',
    summary: 'Refund requests that wait for approval or payout, and recent credit notes',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      needAny(ctx, ['pos.sell', 'ledger.read'], params.branchId);
      const { branch } = await outlet(ctx, params.branchId);
      const found = await ctx.db.all<{ approved: number; mine: number; alone: number; state: string; channel: string; amount: number; rounding: number; before: number }>(sql`
        SELECT r.id, r.number, r.amount, r.rounding, r.alone, r.reason, r.state, r.reference, r.payout, r.created_at AS at, r.settled_at AS settledAt, r.approved_by <> '' AS approved, r.created_by = ${ctx.actor.id} AS mine,
          COALESCE(r.invoice_id, t.invoice_id) AS invoiceId, i.number AS invoice, r.invoice_id IS NULL AND t.invoice_id IS NOT NULL AS late, t.channel, t.reference AS originalReference, COALESCE(c.name, d.name) AS client,
          CASE WHEN r.state = 'pending' AND t.method = 'cash' THEN (SELECT COALESCE(SUM(x.amount), 0) FROM refunds x WHERE x.tender_id = t.id AND x.state = 'succeeded') ELSE 0 END AS before, u.name AS requestedBy, a.name AS approvedBy, v.code
        FROM refunds r JOIN tenders t ON t.id = r.tender_id LEFT JOIN invoices i ON i.id = COALESCE(r.invoice_id, t.invoice_id) LEFT JOIN clients c ON c.id = i.client_id
          LEFT JOIN visits v ON v.id = t.visit_id LEFT JOIN clients d ON d.id = v.client_id
          LEFT JOIN users u ON u.id = substr(r.created_by, 7) AND r.created_by = 'staff:' || u.id LEFT JOIN users a ON a.id = substr(r.approved_by, 7) AND r.approved_by = 'staff:' || a.id
        WHERE r.branch_id = ${params.branchId} ORDER BY r.state = 'pending' DESC, r.created_at DESC LIMIT ${query.shown + 1}`);
      const { rows, more } = cut(found, query.shown);
      const waits = rows.some((r) => r.mine && !r.approved && r.state === 'pending') && can(ctx, 'refunds.approve', params.branchId);
      return {
        // Nobody else could approve, so this person may decide about their own requests.
        alone: waits && (await isAlone(ctx, 'refunds.approve', params.branchId)),
        more,
        refunds: rows.map(({ before, rounding, ...r }) => ({
          ...r,
          approved: r.approved === 1,
          mine: r.mine === 1,
          alone: r.alone === 1,
          /** What is handed over, which can differ from the amount by a few sen. */
          cash: r.channel !== 'cash' ? null : r.state === 'pending' ? cashBack(r.amount, before, branch.currency) : r.amount + rounding,
        })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/sales/:id/refundable',
    tag: 'refunds',
    summary: 'What can still be given back for an invoice, by line and by payment',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      const [lines, before, payments] = await Promise.all([linesOf(ctx, inv.id), earlier(ctx, inv.id), paymentsOf(ctx, inv.id)]);
      return {
        lines: await Promise.all(
          lines
            .filter((l) => !l.package_use_id)
            .map(async (l) => ({
              id: l.id,
              kind: l.kind,
              title: { id: l.title_id, en: l.title_en },
              qty: l.qty,
              left: await lineLeft(ctx, l, before.byLine.get(l.id)?.gross ?? 0),
              // A package in use is closed by its refund. Before it was paid in full, only part payments go back.
              whole: l.kind === 'package' && inv.state === 'settled',
            })),
        ),
        tip: inv.tip - before.tip,
        payments: payments.filter((p) => p.refundable > 0).map((p) => ({ id: p.id, channel: p.channel, reference: p.reference, refundable: p.refundable })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/refunds',
    tag: 'refunds',
    summary: 'Ask for a full or partial refund. The amount is reserved at once and paid only after another person approves',
    access: 'staff',
    params: itemParams,
    body: () =>
      obj({
        lines: z.array(line()).max(40),
        tip: money.default(0),
        parts: z
          .array(obj({ tenderId: id, amount: money.min(1) }))
          .min(1)
          .max(10),
        restock: z
          .array(obj({ lineId: id, qty: z.number().int().min(1).max(99) }))
          .max(40)
          .default([]),
        reason: required(300),
      }),
    handler: async (ctx, { params, body }): Promise<Command> => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (inv.state !== 'settled' && inv.state !== 'partially_paid') throw conflict('refund_unpaid');
      const [lines, before, payments, { date }] = await Promise.all([linesOf(ctx, inv.id), earlier(ctx, inv.id), paymentsOf(ctx, inv.id), outlet(ctx, params.branchId)]);
      if (new Set(body.lines.map((l) => l.lineId)).size !== body.lines.length || new Set(body.parts.map((p) => p.tenderId)).size !== body.parts.length) throw invalid();
      const wanted = body.lines.reduce((a, l) => a + l.amount, 0) + body.tip;
      if (wanted === 0 || wanted !== body.parts.reduce((a, p) => a + p.amount, 0)) throw invalid('refund_parts_differ');
      if (body.tip > inv.tip - before.tip) throw conflict('refund_exceeds_line');
      const split: RefundLine[] = [];
      for (const r of body.lines) {
        const l = lines.find((x) => x.id === r.lineId);
        if (!l || l.package_use_id) throw invalid('refund_line_unknown');
        const done = before.byLine.get(l.id);
        const left = await lineLeft(ctx, l, done?.gross ?? 0);
        if (r.amount > left) throw conflict('refund_exceeds_line');
        // Refunding a package closes it, so nothing may be left behind in the ledger.
        if (l.kind === 'package' && inv.state === 'settled' && r.amount !== left) throw conflict('package_refund_whole');
        // Shares come from what is left, so several partial refunds end exactly at the original parts.
        const [amount = 0, tax = 0, service = 0] = allocate(r.amount, [l.earned - (done?.amount ?? 0), l.tax - (done?.tax ?? 0), l.service_charge - (done?.service ?? 0)]);
        split.push({ lineId: l.id, amount, tax, service, gross: r.amount });
      }
      for (const r of body.restock) {
        const l = lines.find((x) => x.id === r.lineId);
        if (l?.kind !== 'product' || r.qty > l.qty || !body.lines.some((x) => x.lineId === l.id)) throw invalid('restock_unknown');
      }
      for (const p of body.parts) if (p.amount > (payments.find((x) => x.id === p.tenderId)?.refundable ?? 0)) throw conflict('refund_exceeds_collected');
      const rows = spread(split, body.tip, body.parts).map((part, i) => ({ ...part, id: newId('rfd'), restock: i === 0 ? body.restock : [] }));
      return {
        status: 201,
        body: { ids: rows.map((r) => r.id), amount: wanted },
        write: [
          // The last payment hands out packages and memberships, which then follow other rules.
          guard('stale_version', sql`(SELECT state FROM invoices WHERE id = ${inv.id}) = ${inv.state}`),
          // Another request in the meantime changes this count. The per-payment limit is a trigger.
          guard('stale_version', sql`(SELECT COUNT(*) FROM refunds WHERE invoice_id = ${inv.id} AND state <> 'failed') = ${before.count}`),
          ...rows.map((r) =>
            insert('refunds', {
              id: r.id,
              branch_id: inv.branch_id,
              tender_id: r.tenderId,
              invoice_id: inv.id,
              number: `REQ-${randomCode(10)}`,
              amount: r.amount,
              earned: r.lines.reduce((a, l) => a + l.amount, 0),
              tax: r.lines.reduce((a, l) => a + l.tax, 0),
              service_charge: r.lines.reduce((a, l) => a + l.service, 0),
              tip: r.tip,
              lines: JSON.stringify(r.lines),
              restock: JSON.stringify(r.restock),
              reason: body.reason,
              state: 'pending',
              business_date: date,
              approved_by: '',
              created_by: actor.id,
              created_at: ctx.now,
            }),
          ),
          ...(await Promise.all(rows.map((r) => tellWaiting(ctx, params.branchId, r)))).flat(),
        ],
        audit: { action: 'refund.request', target: inv.id, branchId: inv.branch_id, detail: { amount: wanted, refunds: rows.map((r) => r.id) } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/deposits/:id/refund',
    tag: 'refunds',
    summary: 'Ask to give a released deposit back, or money that arrived without a reservation',
    access: 'staff',
    params: itemParams,
    body: () => obj({ kind: z.enum(['visit', 'payment']), reason: required(300) }),
    handler: async (ctx, { params, body }): Promise<Command> => {
      const actor = need(ctx, 'tenders.verify', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const free = `t.amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed') - (SELECT COALESCE(SUM(amount), 0) FROM deposit_events e WHERE e.tender_id = t.id AND e.kind = 'applied')`;
      let limit = Number.MAX_SAFE_INTEGER;
      let counted = 0;
      const refundsOf = sql`SELECT COUNT(*) AS n, COALESCE(SUM(r.amount), 0) AS amount FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE t.visit_id = ${params.id} AND t.state <> 'unmatched' AND r.invoice_id IS NULL AND r.state <> 'failed'`;
      if (body.kind === 'visit') {
        const v = await getVisit(ctx, params.id, params.branchId);
        const [events, refunds] = (await ctx.db.many([
          sql`SELECT COALESCE(SUM(CASE WHEN kind = 'released' THEN amount WHEN kind = 'withheld' AND EXISTS (SELECT 1 FROM deposit_reviews w WHERE w.visit_id = ${v.id} AND w.decision = 'return') THEN amount ELSE 0 END), 0) AS amount FROM deposit_events WHERE visit_id = ${v.id}`,
          refundsOf,
        ])) as [{ amount: number }[], { n: number; amount: number }[]];
        limit = (events[0]?.amount ?? 0) - (refunds[0]?.amount ?? 0);
        counted = refunds[0]?.n ?? 0;
      }
      const tenders = await ctx.db.all<{ id: string; free: number; version: number }>(
        body.kind === 'visit'
          ? {
              sql: `SELECT t.id, t.version, ${free} AS free FROM tenders t WHERE t.visit_id = ? AND t.branch_id = ? AND t.purpose = 'deposit' AND t.state = 'verified' ORDER BY t.verified_at, t.id`,
              args: [params.id, params.branchId],
            }
          : {
              sql: `SELECT t.id, t.version, ${free} AS free FROM tenders t WHERE t.id = ? AND t.branch_id = ? AND (t.state = 'unmatched' OR (t.purpose = 'deposit' AND t.state = 'disputed'))`,
              args: [params.id, params.branchId],
            },
      );
      const rows: { id: string; tenderId: string; amount: number; version: number }[] = [];
      for (const t of tenders) {
        const amount = Math.min(limit, t.free);
        if (amount <= 0) continue;
        rows.push({ id: newId('rfd'), tenderId: t.id, amount, version: t.version });
        limit -= amount;
      }
      if (!rows.length) throw conflict('nothing_held');
      return {
        status: 201,
        body: { amount: rows.reduce((a, r) => a + r.amount, 0) },
        write: [
          ...(body.kind === 'visit' ? [guard('stale_version', { sql: `(SELECT n FROM (${refundsOf.sql})) = ?`, args: [...refundsOf.args, counted] })] : []),
          // Late money may have been moved to a visit in the meantime.
          ...rows.map((r) => guard('stale_version', sql`(SELECT version FROM tenders WHERE id = ${r.tenderId}) = ${r.version}`)),
          ...rows.map((r) =>
            insert('refunds', {
              id: r.id,
              branch_id: params.branchId,
              tender_id: r.tenderId,
              number: `REQ-${randomCode(10)}`,
              amount: r.amount,
              reason: body.reason,
              state: 'pending',
              business_date: date,
              approved_by: '',
              created_by: actor.id,
              created_at: ctx.now,
            }),
          ),
          ...(await Promise.all(rows.map((r) => tellWaiting(ctx, params.branchId, r)))).flat(),
        ],
        audit: { action: 'refund.request', target: params.id, branchId: params.branchId, detail: { deposit: true } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/refunds/:id/decide',
    tag: 'refunds',
    summary: 'A second person approves or declines a refund. Cash and credit are given back at once, other payments once they were sent',
    access: 'staff',
    params: itemParams,
    body: () => obj({ approve: z.boolean(), note: text(300).default('') }),
    handler: async (ctx, { params, body }): Promise<Command> => {
      const actor = need(ctx, 'refunds.approve', params.branchId);
      const r = await getRefund(ctx, params.id, params.branchId);
      if (r.state !== 'pending' || r.approved_by) throw conflict('already_decided');
      const by = await approval(ctx, 'refunds.approve', params.branchId, r.created_by);
      const open = guard('already_decided', sql`EXISTS (SELECT 1 FROM refunds WHERE id = ${r.id} AND state = 'pending' AND approved_by = '')`);
      const audit = { action: body.approve ? 'refund.approve' : 'refund.decline', target: r.id, branchId: r.branch_id, detail: { amount: r.amount, ...by.detail } };
      const told = [
        settled(ctx, `refund_waits:${r.id}`),
        ...answer(ctx, r.created_by, {
          kind: body.approve ? 'refund_approved' : 'refund_declined',
          key: `refund:${r.id}`,
          branchId: r.branch_id,
          params: { amount: r.amount },
        }),
      ];
      if (!body.approve)
        return {
          body: { state: 'failed' },
          write: [open, ...by.guard, sql`UPDATE refunds SET state = 'failed', settled_at = ${ctx.now} WHERE id = ${r.id}`, ...told],
          audit,
        };
      const t = await getTender(ctx, r.tender_id, r.branch_id);
      if (t.method === 'cash' || t.method === 'credit') {
        const done = await settle(ctx, r, { approver: actor.id, alone: by.alone, reference: null, payout: 'original' });
        return { ...done, write: [...by.guard, ...done.write, ...told], audit };
      }
      return {
        body: { state: 'pending', approved: true },
        write: [open, ...by.guard, sql`UPDATE refunds SET approved_by = ${actor.id}, alone = ${by.alone}, approved_at = ${ctx.now} WHERE id = ${r.id}`, ...told],
        audit,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/refunds/:id/payout',
    tag: 'refunds',
    summary: 'Record that an approved refund was sent, with its reference, or that sending it failed',
    access: 'staff',
    params: itemParams,
    body: () => obj({ sent: z.boolean(), reference: reference().nullable().default(null), via: z.enum(['original', 'bank']).default('original') }),
    handler: async (ctx, { params, body }): Promise<Command> => {
      need(ctx, 'tenders.verify', params.branchId);
      const r = await getRefund(ctx, params.id, params.branchId);
      if (r.state !== 'pending' || !r.approved_by) throw conflict('invalid_transition');
      const audit = { action: body.sent ? 'refund.sent' : 'refund.failed', target: r.id, branchId: r.branch_id, detail: { amount: r.amount } };
      if (!body.sent) {
        return {
          body: { state: 'failed' },
          write: [
            guard('invalid_transition', sql`(SELECT state FROM refunds WHERE id = ${r.id}) = 'pending'`),
            sql`UPDATE refunds SET state = 'failed', settled_at = ${ctx.now} WHERE id = ${r.id}`,
            ...answer(ctx, r.created_by, { kind: 'refund_unsent', key: `refund:${r.id}:unsent`, branchId: r.branch_id, params: { amount: r.amount } }),
          ],
          audit,
        };
      }
      if (!body.reference) throw invalid('reference_required');
      return { ...(await settle(ctx, r, { approver: r.approved_by, alone: r.alone, reference: cleanReference(body.reference), payout: body.via })), audit };
    },
  });
}

/** Still refundable on one line. Unused package visits and unspent gift value set the limit for prepaid lines. */
async function lineLeft(ctx: Ctx, l: LineRow, done: number): Promise<number> {
  const left = l.earned + l.tax + l.service_charge - done;
  if (l.kind === 'package') {
    const p = await ctx.db.one<{ id: string }>(sql`SELECT id FROM packages WHERE invoice_line_id = ${l.id}`);
    return p ? Math.min(left, (await packageLeft(ctx, p.id)).value) : left;
  }
  if (l.kind === 'membership') {
    const m = await ctx.db.one<{ value: number }>(sql`SELECT price - recognised AS value FROM memberships WHERE invoice_line_id = ${l.id}`);
    return Math.min(left, m?.value ?? left);
  }
  if (l.kind === 'gift') {
    const g = await ctx.db.one<{ value: number }>(
      sql`SELECT COALESCE(SUM(e.amount), 0) AS value FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.invoice_line_id = ${l.id} HAVING COUNT(*) > 0`,
    );
    return Math.min(left, g?.value ?? left);
  }
  return left;
}

/** Fill the payments in order with the lines and then the tip. Each payment gets its own credit note. */
function spread(lines: readonly RefundLine[], tip: number, parts: readonly { tenderId: string; amount: number }[]) {
  const queue = lines.map((l) => ({ ...l }));
  let tipLeft = tip;
  return parts.map((p) => {
    let room = p.amount;
    const out: RefundLine[] = [];
    while (room > 0 && queue[0]) {
      const l = queue[0];
      const gross = Math.min(room, l.gross);
      const [amount = 0, tax = 0, service = 0] = allocate(gross, [l.amount, l.tax, l.service]);
      out.push({ lineId: l.lineId, amount, tax, service, gross });
      l.amount -= amount;
      l.tax -= tax;
      l.service -= service;
      l.gross -= gross;
      room -= gross;
      if (l.gross === 0) queue.shift();
    }
    const share = Math.min(room, tipLeft);
    tipLeft -= share;
    return { tenderId: p.tenderId, amount: p.amount, lines: out, tip: share };
  });
}

/** Give the money back and undo what depended on it, once. */
async function settle(ctx: Ctx, r: RefundRow, how: { approver: string; alone: number; reference: string | null; payout: 'original' | 'bank' }): Promise<Omit<Command, 'audit'>> {
  const [t, { date, branch }] = await Promise.all([getTender(ctx, r.tender_id, r.branch_id), outlet(ctx, r.branch_id)]);
  const earlierCash = sql`(SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE tender_id = ${t.id} AND state = 'succeeded')`;
  const before = t.method === 'cash' ? ((await ctx.db.one<{ n: number }>({ sql: `SELECT ${earlierCash.sql} AS n`, args: earlierCash.args }))?.n ?? 0) : 0;
  const cash = t.method === 'cash' ? cashBack(r.amount, before, branch.currency) : r.amount;
  const inv = r.invoice_id ? await getInvoice(ctx, r.invoice_id, r.branch_id) : null;
  const drawer = t.method === 'cash' ? await openDrawer(ctx, r.branch_id) : null;
  const effects = inv ? await saleEffects(ctx, inv, r, date) : await depositEffects(ctx, t, r.amount);
  const from = how.payout === 'bank' ? ACCOUNT.bank : CHANNEL_ACCOUNT[t.channel as Channel];
  return {
    body: { state: 'succeeded', amount: r.amount, cash: t.method === 'cash' ? cash : null },
    write: [
      guard('invalid_transition', sql`(SELECT state FROM refunds WHERE id = ${r.id}) = 'pending'`),
      ...(drawer ? [drawer.guard, guard('stale_version', { sql: `${earlierCash.sql} = ?`, args: [...earlierCash.args, before] })] : []),
      sql`UPDATE refunds SET state = 'succeeded', approved_by = ${how.approver}, alone = ${how.alone}, rounding = ${cash - r.amount}, approved_at = COALESCE(approved_at, ${ctx.now}), reference = ${how.reference}, payout = ${how.payout},
        drawer_id = ${drawer?.id ?? null}, business_date = ${date}, settled_at = ${ctx.now} WHERE id = ${r.id}`,
      ...numberWrites(r.branch_id, 'CN', date, 'refunds', r.id),
      ...(t.credit_account_id ? [insert('credit_entries', { id: newId('cre'), account_id: t.credit_account_id, amount: r.amount, source: `refund:${r.id}`, at: ctx.now })] : []),
      ...(!inv && t.visit_id ? depositEvents(ctx, t.visit_id, [{ tenderId: t.id, kind: 'refunded', amount: r.amount }]) : []),
      ...effects.write,
      ...journalWrites(ctx, {
        branchId: r.branch_id,
        date,
        source: { type: 'refund', id: r.id },
        entries: [...effects.entries, [from, -cash], [ACCOUNT.cashRounding, cash - r.amount]],
      }),
    ],
    events: inv
      ? [{ topic: 'refund.settled', branchId: r.branch_id, payload: { refundId: r.id, invoiceId: inv.id, clientId: inv.client_id }, dedupe: `refund.settled:${r.id}` }]
      : t.visit_id
        ? [{ topic: 'deposit.returned', branchId: r.branch_id, payload: { refundId: r.id, visitId: t.visit_id }, dedupe: `deposit.returned:${r.id}` }]
        : t.invoice_id
          ? [{ topic: 'late.returned', branchId: r.branch_id, payload: { refundId: r.id, invoiceId: t.invoice_id }, dedupe: `late.returned:${r.id}` }]
          : [],
  };
}

/** Where returned deposit money stood in the books. A part that was already kept as a fee comes out of the fees. */
async function depositEffects(ctx: Ctx, t: TenderRow, amount: number): Promise<{ write: (Statement | Guard)[]; entries: (readonly [string, number])[] }> {
  if (t.state === 'unmatched') return { write: [], entries: [[ACCOUNT.unmatched, amount]] };
  const row = await ctx.db.one<{ owed: number }>(sql`SELECT
    (SELECT COALESCE(SUM(amount), 0) FROM tenders WHERE visit_id = ${t.visit_id} AND purpose = 'deposit' AND state IN ('verified','disputed'))
    - (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE visit_id = ${t.visit_id} AND kind = 'applied')
    - (SELECT COALESCE(SUM(amount), 0) FROM deposit_reviews WHERE visit_id = ${t.visit_id} AND decision = 'keep')
    - (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r JOIN tenders x ON x.id = r.tender_id WHERE x.visit_id = ${t.visit_id} AND x.state IN ('verified','disputed') AND r.invoice_id IS NULL AND r.state = 'succeeded') AS owed`);
  const fromDeposits = Math.min(amount, Math.max(0, row?.owed ?? 0));
  return {
    write: [],
    entries: [
      [ACCOUNT.deposits, fromDeposits],
      [ACCOUNT.cancellation, amount - fromDeposits],
    ],
  };
}

async function saleEffects(ctx: Ctx, inv: InvoiceRow, r: RefundRow, date: string): Promise<{ write: (Statement | Guard)[]; entries: (readonly [string, number])[] }> {
  const parts = json<RefundLine[]>(r.lines, []);
  const ids = JSON.stringify(parts.map((p) => p.lineId));
  const [lines, earned, past] = await Promise.all([
    linesOf(ctx, inv.id),
    ctx.db.all<{ staff_id: string; kind: string; amount: number; invoice_line_id: string | null }>(sql`
      SELECT staff_id, kind, SUM(amount) AS amount, invoice_line_id FROM earnings WHERE branch_id = ${inv.branch_id} AND invoice_line_id IN (SELECT value FROM json_each(${ids})) GROUP BY staff_id, kind, invoice_line_id
      UNION ALL SELECT staff_id, kind, SUM(amount), NULL FROM earnings WHERE branch_id = ${inv.branch_id} AND ${r.tip} > 0
        AND (source = ${inv.id} OR source IN (SELECT 'refund:' || id FROM refunds WHERE invoice_id = ${inv.id})) AND kind IN ('tip','tip_reversal') GROUP BY staff_id, kind ORDER BY staff_id`),
    ctx.db.all<{ lines: string }>(sql`SELECT lines FROM refunds WHERE invoice_id = ${inv.id} AND state = 'succeeded'`),
  ]);
  const returned = (lineId: string) =>
    past
      .flatMap((p) => json<RefundLine[]>(p.lines, []))
      .filter((l) => l.lineId === lineId)
      .reduce((a, l) => a + l.amount, 0);
  // Commission and tips are taken back relative to earlier refunds, so two approvals have to line up. This one counts already.
  const write: (Statement | Guard)[] = [guard('stale_version', sql`(SELECT COUNT(*) FROM refunds WHERE invoice_id = ${inv.id} AND state = 'succeeded') = ${past.length + 1}`)];
  const entries: (readonly [string, number])[] = [
    [ACCOUNT.tax, r.tax],
    [ACCOUNT.serviceCharge, r.service_charge],
    [ACCOUNT.tips, r.tip],
  ];
  const back: SqlValue[][] = [];
  const give = (staffId: string, kind: string, amount: number, lineId: string | null, source: string) => {
    if (amount > 0) back.push([newId('ern'), inv.branch_id, staffId, kind, -amount, date, lineId, source, `refund of ${inv.number ?? ''}`, ctx.now]);
  };
  let commission = 0;
  for (const p of parts) {
    const l = lines.find((x) => x.id === p.lineId);
    if (!l) throw notFound();
    entries.push([REVENUE[l.kind], p.amount]);
    for (const e of earned.filter((x) => x.kind === 'commission' && x.invoice_line_id === l.id)) {
      const done = -(earned.find((x) => x.kind === 'commission_reversal' && x.invoice_line_id === l.id && x.staff_id === e.staff_id)?.amount ?? 0);
      const amount = reversal(e.amount, l.earned, returned(l.id) + p.amount, done);
      commission += amount;
      give(e.staff_id, 'commission_reversal', amount, l.id, `refund:${r.id}:${l.id}`);
    }
    // Not paid in full, so nothing was handed out yet.
    const open = inv.state !== 'settled' && (l.kind === 'package' || l.kind === 'membership');
    if (open) write.push(guard('stale_version', sql`(SELECT state FROM invoices WHERE id = ${inv.id}) = ${inv.state}`));
    // All payments of this refund together, or each half alone could look small enough.
    else if (l.kind === 'package') write.push(...(await closePackage(ctx, l, (await earlier(ctx, inv.id)).byLine.get(l.id)?.gross ?? p.amount)));
    else if (l.kind === 'membership') {
      write.push(
        guard('refund_exceeds_line', sql`(SELECT price - recognised FROM memberships WHERE invoice_line_id = ${l.id}) >= ${p.amount}`),
        sql`UPDATE memberships SET state = 'cancelled', price = price - ${p.amount}, version = version + 1 WHERE invoice_line_id = ${l.id}`,
      );
    }
    if (l.kind === 'gift') {
      write.push(
        sql`INSERT INTO credit_entries (id, account_id, amount, source, at) SELECT ${newId('cre')}, id, ${-p.amount}, ${`refund:${r.id}`}, ${ctx.now} FROM credit_accounts WHERE invoice_line_id = ${l.id}`,
      );
    }
  }
  const tips = earned.filter((x) => x.kind === 'tip');
  if (r.tip > 0 && tips.length) {
    const left = tips.map((x) => x.amount + (earned.find((y) => y.kind === 'tip_reversal' && y.staff_id === x.staff_id)?.amount ?? 0));
    allocate(r.tip, left).forEach((amount, i) => {
      give(tips[i]?.staff_id ?? '', 'tip_reversal', amount, null, `refund:${r.id}`);
    });
  }
  entries.push([ACCOUNT.commissionDue, commission], [ACCOUNT.commission, -commission]);
  write.push(...insertMany('earnings', ['id', 'branch_id', 'staff_id', 'kind', 'amount', 'date', 'invoice_line_id', 'source', 'note', 'created_at'], back));
  const restock = json<{ lineId: string; qty: number }[]>(r.restock, []);
  if (restock.length) {
    const products = restock.map((x) => ({ productId: lines.find((l) => l.id === x.lineId)?.ref_id ?? '', quantity: x.qty }));
    write.push(
      ...(await returnWrites(ctx, inv.branch_id, products, { kind: 'refund', id: r.id, sale: { kind: 'invoice', id: inv.id } })),
      ...goodsCostWrites(ctx, inv.branch_id, date, `refund:${r.id}`, 'sale_return'),
    );
  }
  return { write, entries };
}

async function closePackage(ctx: Ctx, l: LineRow, amount: number): Promise<(Statement | Guard)[]> {
  const p = await ctx.db.one<{ id: string; version: number }>(sql`SELECT id, version FROM packages WHERE invoice_line_id = ${l.id}`);
  if (!p) throw notFound();
  const left = await packageLeft(ctx, p.id);
  if (amount > left.value) throw conflict('refund_exceeds_line');
  if (left.waiting > 0) throw conflict('package_reserved');
  return [
    guard('package_reserved', sql`(SELECT COUNT(*) FROM package_uses WHERE package_id = ${p.id} AND state <> 'released') = ${left.taken}`),
    sql`UPDATE packages SET state = 'refunded', version = version + 1 WHERE id = ${p.id}`,
  ];
}
