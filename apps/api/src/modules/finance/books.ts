import { addDays, toCsv, toDecimal } from '@tbl/domain';
import * as z from 'zod';
import { auditStatements } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { guard, sql } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { type App, id, lazy, localDate, money, obj, read, required, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { payments } from './bills.ts';
import { branchParams, itemParams, outlet } from './common.ts';
import { reverseWrites } from './ledger.ts';
import { ask, pendingRequests } from './requests.ts';

const month = lazy(() => z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/));
const range = lazy(() => z.object({ from: localDate, to: localDate }));
const nextMonth = (m: string) => addDays(`${m}-28`, 4).slice(0, 7);

/** A file for download. Every export is written to the audit trail. */
export async function csvFile(ctx: Ctx, branchId: string, name: string, header: readonly string[], rows: readonly (readonly (string | number | null)[])[]): Promise<Response> {
  await ctx.db.write(auditStatements(ctx, [{ action: 'export.csv', target: name, branchId, detail: { rows: rows.length } }]));
  return new Response(toCsv(header, rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': ctx.requestId,
    },
  });
}

interface Balance {
  code: string;
  nameId: string;
  nameEn: string;
  type: string;
  opening: number;
  debit: number;
  credit: number;
}

/** Balances up to a date: the stored totals of the last closed month plus what was posted since. */
export async function trialBalance(ctx: Ctx, branchId: string, from: string, to: string): Promise<Balance[]> {
  const before = from.slice(0, 7);
  return ctx.db.all<Balance>(sql`
    WITH snap AS (SELECT MAX(month) AS month FROM periods WHERE branch_id = ${branchId} AND state = 'closed' AND month < ${before}),
    start AS (SELECT COALESCE((SELECT month || '-32' FROM snap), '') AS after),
    rows AS (
      SELECT account, debit - credit AS opening, 0 AS debit, 0 AS credit FROM period_balances WHERE branch_id = ${branchId} AND month = (SELECT month FROM snap)
      UNION ALL
      SELECT e.account, CASE WHEN j.date < ${from} THEN e.debit - e.credit ELSE 0 END, CASE WHEN j.date >= ${from} THEN e.debit ELSE 0 END, CASE WHEN j.date >= ${from} THEN e.credit ELSE 0 END
      FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.branch_id = ${branchId} AND j.date > (SELECT after FROM start) AND j.date <= ${to} AND j.posted = 1
    )
    SELECT a.code, a.name_id AS nameId, a.name_en AS nameEn, a.type, COALESCE(SUM(r.opening), 0) AS opening, COALESCE(SUM(r.debit), 0) AS debit, COALESCE(SUM(r.credit), 0) AS credit
    FROM rows r JOIN accounts a ON a.code = r.account GROUP BY a.code ORDER BY a.code`);
}

interface Posted {
  sourceType: string;
  sourceId: string;
  /** What a reversal undoes. */
  undoneType: string | null;
  undoneId: string | null;
}
export interface PostedFor {
  invoiceId: string | null;
  visitId: string | null;
  /** The number of the bill, or the code of the visit. */
  ref: string;
}

/** The id of the bill, payment, refund or visit a journal was posted for. Other sources have no page of their own. */
function recordOf(j: Posted): string | null {
  const type = j.undoneType ?? j.sourceType;
  const source = j.undoneId ?? j.sourceId;
  // The cost of goods is filed under "sale:invoice:…", "sale_return:refund:…" or "sale_return:void:…".
  if (type === 'goods') return source.split(':')[2] ?? null;
  return ['invoice', 'tender', 'refund', 'sale_cancel', 'write_off', 'deposit_attach', 'deposit_kept'].includes(type) ? source : null;
}

/** The bill or visit behind each record. Ids carry their kind, so one look at every table finds the right one. */
async function postedFor(ctx: Ctx, branchId: string, ids: readonly string[]): Promise<Map<string, PostedFor>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db.all<PostedFor & { id: string }>(sql`
    SELECT k.value AS id, i.id AS invoiceId, v.id AS visitId, COALESCE(i.number, v.code) AS ref FROM json_each(${JSON.stringify([...new Set(ids)])}) k
      LEFT JOIN refunds f ON f.id = k.value LEFT JOIN tenders t ON t.id = COALESCE(f.tender_id, k.value)
      LEFT JOIN invoices i ON i.id = COALESCE(f.invoice_id, t.invoice_id, k.value) AND i.branch_id = ${branchId}
      LEFT JOIN visits v ON v.id = COALESCE(i.visit_id, t.visit_id, k.value) AND v.branch_id = ${branchId}
    WHERE i.number IS NOT NULL OR v.id IS NOT NULL`);
  return new Map(rows.map(({ id, ...r }) => [id, r]));
}

function checkRange(q: { from: string; to: string }): void {
  if (q.from > q.to) throw invalid('date_order');
  if (addDays(q.from, 366) < q.to) throw invalid('range_too_long');
}

export function bookRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/ledger',
    tag: 'ledger',
    summary: 'Trial balance and journals of a period',
    access: 'staff',
    params: branchParams,
    query: () => range().extend({ account: z.string().max(8).optional(), before: id.optional() }),
    handler: async (ctx, { params, query: q }) => {
      need(ctx, 'ledger.read', params.branchId);
      checkRange(q);
      const [balances, journals, accounts, periods, waiting] = await Promise.all([
        q.before ? null : trialBalance(ctx, params.branchId, q.from, q.to),
        // Ids start with the time they were made, so they also give a stable order for paging.
        ctx.db.all<Posted & { id: string; entries: string; alone: number }>(sql`
          SELECT j.id, j.date, j.source_type AS sourceType, j.source_id AS sourceId, j.memo, j.reverses, o.source_type AS undoneType, o.source_id AS undoneId, j.created_at AS at, u.name AS actor, w.name AS requestedBy, COALESCE(b.alone, 0) AS alone,
            EXISTS (SELECT 1 FROM journals r WHERE r.source_type = 'reversal' AND r.source_id = j.id) AS reversed,
            (SELECT json_group_array(json_array(account, debit, credit)) FROM entries e WHERE e.journal_id = j.id) AS entries
          FROM journals j LEFT JOIN journals o ON o.id = j.reverses LEFT JOIN users u ON u.id = substr(j.created_by, 7) AND j.created_by = 'staff:' || u.id LEFT JOIN book_requests b ON j.source_type IN ('manual','earning_adjustment') AND b.id = j.source_id LEFT JOIN users w ON w.id = substr(b.created_by, 7) AND b.created_by = 'staff:' || w.id
          WHERE j.branch_id = ${params.branchId} AND j.date BETWEEN ${q.from} AND ${q.to} AND (${q.before ?? null} IS NULL OR j.id < ${q.before ?? null})
            AND (${q.account ?? null} IS NULL OR EXISTS (SELECT 1 FROM entries e WHERE e.journal_id = j.id AND e.account = ${q.account ?? null}))
          ORDER BY j.id DESC LIMIT 50`),
        ctx.db.all(sql`SELECT code, name_id AS nameId, name_en AS nameEn, type FROM accounts ORDER BY code`),
        ctx.db.all(sql`SELECT month, closed_at AS closedAt FROM periods WHERE branch_id = ${params.branchId} AND state = 'closed' ORDER BY month DESC LIMIT 24`),
        q.before ? { alone: false, requests: [] } : pendingRequests(ctx, params.branchId, 'journal'),
      ]);
      const records = await postedFor(
        ctx,
        params.branchId,
        journals.flatMap((j) => recordOf(j) ?? []),
      );
      return {
        balances,
        journals: journals.map(({ undoneType, undoneId, ...j }) => ({
          ...j,
          postedFor: records.get(recordOf({ ...j, undoneType, undoneId }) ?? '') ?? null,
          alone: j.alone === 1,
          entries: (JSON.parse(j.entries) as [string, number, number][]).map(([account, debit, credit]) => ({ account, debit, credit })),
        })),
        next: journals.length === 50 ? (journals.at(-1)?.id ?? null) : null,
        accounts,
        closed: periods,
        ...waiting,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/ledger.csv',
    tag: 'ledger',
    summary: 'Journal lines of a period as a spreadsheet file, at most 20,000 rows',
    access: 'staff',
    params: branchParams,
    query: range,
    handler: async (ctx, { params, query: q }) => {
      need(ctx, 'ledger.read', params.branchId);
      checkRange(q);
      const rows = await ctx.db.all<Record<string, string | number>>(sql`
        SELECT j.date, j.id, j.source_type, j.source_id, e.account, a.name_id, a.name_en, e.debit, e.credit, j.memo FROM journals j JOIN entries e ON e.journal_id = j.id JOIN accounts a ON a.code = e.account
        WHERE j.branch_id = ${params.branchId} AND j.date BETWEEN ${q.from} AND ${q.to} AND j.posted = 1 ORDER BY j.date, j.id, e.seq LIMIT 20001`);
      const { currency } = await getBranch(ctx, params.branchId);
      const amount = (v: unknown) => toDecimal(Number(v), currency);
      if (rows.length > 20_000) throw invalid('range_too_long');
      const names = ctx.locale === 'en' ? 'name_en' : 'name_id';
      return csvFile(
        ctx,
        params.branchId,
        `ledger-${q.from}-${q.to}`,
        ['date', 'journal', 'source', 'source_id', 'account', 'account_name', 'debit', 'credit', 'currency', 'memo'],
        rows.map((r) => [r.date, r.id, r.source_type, r.source_id, r.account, r[names], amount(r.debit), amount(r.credit), currency, r.memo].map((v) => v ?? null)),
      );
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/journals',
    tag: 'ledger',
    summary: 'Enter a manual journal, for example an opening balance. The payment of a bill has its own form. A second person approves it before it is posted',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({
        date: localDate,
        memo: required(300),
        entries: z
          .array(obj({ account: z.string().regex(/^\d{4}$/), debit: money, credit: money }))
          .min(2)
          .max(40),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'ledger.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (body.date > date) throw invalid('date_future');
      if (body.entries.some((e) => (e.debit === 0) === (e.credit === 0))) throw invalid('entry_one_side');
      const debit = body.entries.reduce((a, e) => a + e.debit, 0);
      if (debit !== body.entries.reduce((a, e) => a + e.credit, 0)) throw invalid('journal_unbalanced');
      // The same account on both sides would leave nothing to post.
      const net = new Map<string, number>();
      for (const e of body.entries) net.set(e.account, (net.get(e.account) ?? 0) + e.debit - e.credit);
      if (![...net.values()].some((n) => n !== 0)) throw invalid('journal_unbalanced');
      const known = await ctx.db.one<{ n: number }>(sql`SELECT COUNT(*) AS n FROM accounts WHERE code IN (SELECT value FROM json_each(${JSON.stringify([...net.keys()])}))`);
      if (known?.n !== net.size) throw invalid('invalid_value');
      return ask(ctx, {
        branchId: params.branchId,
        kind: 'journal',
        date: body.date,
        amount: debit,
        note: body.memo,
        entries: body.entries.map((e) => [e.account, e.debit, e.credit] as [string, number, number]),
      });
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/journals/:id/reverse',
    tag: 'ledger',
    summary: 'Undo a manual journal, an approved expense or the payment of a bill with an equal and opposite one. Sales and refunds are corrected where they were made',
    access: 'staff',
    params: itemParams,
    body: () => obj({ reason: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'ledger.manage', params.branchId);
      const j = await ctx.db.one<{ source_type: string; source_id: string }>(
        sql`SELECT source_type, source_id FROM journals WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!j || !['manual', 'expense', 'bill_payment'].includes(j.source_type)) throw conflict('reverse_at_source');
      const { date } = await outlet(ctx, params.branchId);
      return {
        status: 201,
        body: { ok: true },
        write: [
          guard('already_reversed', sql`NOT EXISTS (SELECT 1 FROM journals WHERE source_type = 'reversal' AND source_id = ${params.id})`),
          // What is owed cannot go away while a payment for it stands.
          ...(j.source_type === 'expense' ? [guard('bill_paid', { sql: `NOT EXISTS (SELECT 1 ${payments('?')})`, args: [j.source_id] })] : []),
          ...(await reverseWrites(ctx, { type: j.source_type, id: j.source_id }, date, body.reason)),
        ],
        audit: { action: 'ledger.reverse', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/periods/close',
    tag: 'ledger',
    summary: 'Lock a finished month. Nothing can be posted into it afterwards',
    access: 'staff',
    params: branchParams,
    body: () => obj({ month: month() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'ledger.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (body.month >= date.slice(0, 7)) throw conflict('month_not_over');
      const last = await ctx.db.one<{ month: string | null }>(sql`SELECT MAX(month) AS month FROM periods WHERE branch_id = ${params.branchId} AND state = 'closed'`);
      const previous = last?.month ?? null;
      if (previous && body.month <= previous) throw conflict('period_closed');
      const b = params.branchId;
      return {
        body: { month: body.month, next: nextMonth(body.month) },
        write: [
          guard('stale_version', sql`(SELECT MAX(month) FROM periods WHERE branch_id = ${b} AND state = 'closed') IS ${previous}`),
          guard(
            'earlier_month_open',
            sql`NOT EXISTS (SELECT 1 FROM journals WHERE branch_id = ${b} AND date < ${`${body.month}-01`} AND (${previous} IS NULL OR date > ${`${previous ?? ''}-32`}))`,
          ),
          sql`INSERT INTO period_balances (branch_id, month, account, debit, credit)
            SELECT ${b}, ${body.month}, account, SUM(debit), SUM(credit) FROM (
              SELECT account, debit, credit FROM period_balances WHERE branch_id = ${b} AND month = ${previous}
              UNION ALL SELECT e.account, e.debit, e.credit FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.branch_id = ${b} AND j.date BETWEEN ${`${body.month}-01`} AND ${`${body.month}-31`} AND j.posted = 1
            ) GROUP BY account`,
          sql`INSERT INTO periods (branch_id, month, state, closed_by, closed_at) VALUES (${b}, ${body.month}, 'closed', ${actor.id}, ${ctx.now})
            ON CONFLICT (branch_id, month) DO UPDATE SET state = 'closed', closed_by = excluded.closed_by, closed_at = excluded.closed_at`,
        ],
        audit: { action: 'ledger.close', target: body.month, branchId: b },
      };
    },
  });
}
