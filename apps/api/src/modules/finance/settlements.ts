import * as z from 'zod';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, insertMany, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, localDate, money, obj, read, required, shown, write } from '../../core/router.ts';
import { branchParams, cleanReference, itemParams, outlet, periodGuard, reference } from './common.ts';
import { ACCOUNT, CHANNEL_ACCOUNT, journalWrites, reverseWrites } from './ledger.ts';

export function settlementRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/settlements',
    tag: 'settlements',
    summary: 'Imported provider statements, exceptions to resolve and payments no statement covers yet',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'ledger.read', params.branchId);
      const lists = await ctx.db.many([
        sql`SELECT s.id, s.provider, s.method, s.statement_id AS statementId, s.date, s.gross, s.fee, s.net, s.bank_reference AS bankReference, s.bank_matched_at AS bankMatchedAt,
              (SELECT COUNT(*) FROM settlement_lines l WHERE l.settlement_id = s.id) AS lines, (SELECT COUNT(*) FROM settlement_lines l WHERE l.settlement_id = s.id AND l.state = 'exception') AS exceptions
            FROM settlements s WHERE s.branch_id = ${params.branchId} ORDER BY s.date DESC, s.id DESC LIMIT ${query.shown + 1}`,
        sql`SELECT l.id, l.reference, l.gross, l.fee, l.issue, s.provider, s.statement_id AS statementId, s.date, s.method FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
            WHERE s.branch_id = ${params.branchId} AND l.state = 'exception' ORDER BY s.date, l.id LIMIT ${query.shown + 1}`,
        sql`SELECT t.id, t.channel, t.reference, t.amount, t.verified_at AS at, t.invoice_id AS invoiceId, i.number AS invoice FROM tenders t LEFT JOIN invoices i ON i.id = t.invoice_id
            WHERE t.branch_id = ${params.branchId} AND t.state IN ('verified','unmatched','disputed') AND t.channel IN ('qris','card')
              AND NOT EXISTS (SELECT 1 FROM settlement_lines l WHERE l.tender_id = t.id) ORDER BY t.verified_at LIMIT ${query.shown + 1}`,
      ]);
      const [statements, exceptions, open] = lists.map((l) => cut(l, query.shown));
      return {
        statements: statements?.rows ?? [],
        exceptions: exceptions?.rows ?? [],
        open: open?.rows ?? [],
        more: { statements: statements?.more ?? false, exceptions: exceptions?.more ?? false, open: open?.more ?? false },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/settlements',
    tag: 'settlements',
    summary: 'Import one provider statement. The same statement can only be imported once, so fees are never booked twice',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({
        provider: required(60),
        method: z.enum(['qris', 'card']),
        statementId: reference(),
        date: localDate,
        lines: z
          .array(obj({ reference: reference(), gross: money.min(1), fee: money }))
          .min(1)
          .max(500),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'ledger.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (body.date > date) throw invalid('date_future');
      const lines = body.lines.map((l) => ({ ...l, reference: cleanReference(l.reference) }));
      if (new Set(lines.map((l) => l.reference)).size !== lines.length) throw invalid('reference_repeated');
      if (lines.some((l) => l.fee > l.gross)) throw invalid('fee_too_large');
      const provider = body.provider.toUpperCase();
      const statementId = cleanReference(body.statementId);
      const tenders = await ctx.db.all<{ id: string; reference: string; amount: number; taken: number }>(sql`
        SELECT t.id, t.reference, t.amount, EXISTS (SELECT 1 FROM settlement_lines l WHERE l.tender_id = t.id) AS taken FROM tenders t
        WHERE t.branch_id = ${params.branchId} AND t.channel = ${body.method} AND t.state IN ('verified','unmatched','disputed') AND t.reference IN (SELECT value FROM json_each(${JSON.stringify(lines.map((l) => l.reference))}))`);
      // The same payment on another statement was counted there, whatever the statement or provider is called.
      const seen = await ctx.db.all<{ reference: string; gross: number }>(sql`
        SELECT l.reference, l.gross FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
        WHERE s.branch_id = ${params.branchId} AND s.method = ${body.method} AND l.reference IN (SELECT value FROM json_each(${JSON.stringify(lines.map((l) => l.reference))}))`);
      const counted = lines.filter((l) => !seen.some((s) => s.reference === l.reference && s.gross === l.gross));
      const settlementId = newId('stl');
      const rows = lines.map((l) => {
        const t = tenders.find((x) => x.reference === l.reference);
        const issue = !counted.includes(l) ? 'already_settled' : !t ? 'unknown_reference' : t.taken ? 'already_settled' : t.amount !== l.gross ? 'amount_differs' : '';
        return { ...l, tenderId: issue || !t ? null : t.id, issue };
      });
      const gross = counted.reduce((a, l) => a + l.gross, 0);
      const fee = counted.reduce((a, l) => a + l.fee, 0);
      return {
        status: 201,
        body: { id: settlementId, matched: rows.filter((r) => r.tenderId).length, exceptions: rows.filter((r) => r.issue).length, gross, fee, net: gross - fee },
        write: [
          periodGuard(params.branchId, body.date),
          guard('settlement_imported', sql`NOT EXISTS (SELECT 1 FROM settlements WHERE provider = ${provider} AND statement_id = ${statementId})`),
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
              WHERE s.branch_id = ${params.branchId} AND s.method = ${body.method} AND l.reference IN (SELECT value FROM json_each(${JSON.stringify(lines.map((l) => l.reference))}))) = ${seen.length}`,
          ),
          insert('settlements', {
            id: settlementId,
            branch_id: params.branchId,
            provider,
            method: body.method,
            statement_id: statementId,
            date: body.date,
            gross,
            fee,
            net: gross - fee,
            // Nothing new on it, so no money is expected at the bank.
            bank_matched_at: counted.length ? null : ctx.now,
            created_by: actor.id,
            created_at: ctx.now,
          }),
          ...insertMany(
            'settlement_lines',
            ['id', 'settlement_id', 'reference', 'gross', 'fee', 'tender_id', 'state', 'issue'],
            rows.map((r) => [newId('stn'), settlementId, r.reference, r.gross, r.fee, r.tenderId, r.issue ? 'exception' : 'matched', r.issue]),
          ),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date: body.date,
            source: { type: 'settlement', id: settlementId },
            entries: [
              [ACCOUNT.fees, fee],
              [CHANNEL_ACCOUNT[body.method], -fee],
            ],
          }),
        ],
        audit: { action: 'settlement.import', target: settlementId, branchId: params.branchId, detail: { lines: lines.length, gross, fee } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/settlements/:id',
    tag: 'settlements',
    summary: 'The rows of one statement, with the bill each belongs to and what was found about the others',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'ledger.read', params.branchId);
      const s = await ctx.db.one<{ id: string }>(sql`SELECT id FROM settlements WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!s) throw notFound();
      const lines = await ctx.db.all<{ state: string; issue: string }>(sql`
        SELECT l.id, l.reference, l.gross, l.fee, l.state, l.issue, t.invoice_id AS invoiceId, i.number AS invoice, u.name AS resolvedBy
        FROM settlement_lines l LEFT JOIN tenders t ON t.id = l.tender_id LEFT JOIN invoices i ON i.id = t.invoice_id LEFT JOIN users u ON l.resolved_by IN (u.id, 'staff:' || u.id)
        WHERE l.settlement_id = ${s.id} ORDER BY l.state = 'matched', l.rowid`);
      // The reason a row was set aside is a fixed word. What someone found out follows it.
      return {
        lines: lines.map((l) => {
          const [issue, ...note] = l.issue.split(': ');
          return { ...l, issue, note: note.join(': ') };
        }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/settlements/:id/withdraw',
    tag: 'settlements',
    summary: 'Take back a statement that was imported wrongly, before its money is matched with the bank. Its fees are reversed and its payments wait again',
    access: 'staff',
    params: itemParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'ledger.manage', params.branchId);
      const s = await ctx.db.one<{ gross: number; fee: number; lines: number }>(
        sql`SELECT gross, fee, (SELECT COUNT(*) FROM settlement_lines WHERE settlement_id = settlements.id) AS lines FROM settlements WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!s) throw notFound();
      const { date } = await outlet(ctx, params.branchId);
      return {
        body: { ok: true },
        write: [
          periodGuard(params.branchId, date),
          // A statement with nothing new on it is closed from the start, without money at the bank.
          guard('already_matched', sql`EXISTS (SELECT 1 FROM settlements WHERE id = ${params.id} AND bank_reference IS NULL)`),
          // A later statement left out the rows that this one had counted. Without this one they would be counted nowhere.
          guard(
            'statement_needed',
            sql`NOT EXISTS (SELECT 1 FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id JOIN settlement_lines o ON o.reference = l.reference AND o.gross = l.gross AND o.settlement_id <> s.id
              JOIN settlements p ON p.id = o.settlement_id AND p.branch_id = s.branch_id AND p.method = s.method
              WHERE s.id = ${params.id} AND l.issue NOT LIKE 'already_settled%' AND o.issue LIKE 'already_settled%')`,
          ),
          ...(await reverseWrites(ctx, { type: 'settlement', id: params.id }, date, '')),
          sql`DELETE FROM settlement_lines WHERE settlement_id = ${params.id}`,
          sql`DELETE FROM settlements WHERE id = ${params.id}`,
        ],
        audit: { action: 'settlement.withdraw', target: params.id, branchId: params.branchId, detail: { lines: s.lines, gross: s.gross, fee: s.fee } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/settlements/:id/bank',
    tag: 'settlements',
    summary: 'Confirm that the net amount of a statement reached the bank',
    access: 'staff',
    params: itemParams,
    body: () => obj({ bankReference: reference(), amount: money, date: localDate }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'ledger.manage', params.branchId);
      const s = await ctx.db.one<{ net: number; method: 'qris' | 'card' }>(sql`SELECT net, method FROM settlements WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!s) throw notFound();
      if (s.net !== body.amount) throw conflict('bank_amount_differs', { net: s.net });
      const { date } = await outlet(ctx, params.branchId);
      if (body.date > date) throw invalid('date_future');
      const ref = cleanReference(body.bankReference);
      return {
        body: { ok: true },
        write: [
          periodGuard(params.branchId, body.date),
          guard('already_matched', sql`EXISTS (SELECT 1 FROM settlements WHERE id = ${params.id} AND bank_matched_at IS NULL)`),
          guard('reference_used', sql`NOT EXISTS (SELECT 1 FROM settlements WHERE bank_reference = ${ref} AND branch_id = ${params.branchId})`),
          sql`UPDATE settlements SET bank_reference = ${ref}, bank_matched_at = ${ctx.now} WHERE id = ${params.id}`,
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date: body.date,
            source: { type: 'bank_receipt', id: params.id },
            entries: [
              [ACCOUNT.bank, s.net],
              [CHANNEL_ACCOUNT[s.method], -s.net],
            ],
          }),
        ],
        audit: { action: 'settlement.bank', target: params.id, branchId: params.branchId, detail: { net: s.net } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/settlement-lines/:id/resolve',
    tag: 'settlements',
    summary: 'Clear an exception by linking the right payment or explaining it',
    access: 'staff',
    params: itemParams,
    body: () => obj({ tenderId: id.nullable(), note: required(300) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'ledger.manage', params.branchId);
      const l = await ctx.db.one<{ method: string }>(
        sql`SELECT s.method FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id WHERE l.id = ${params.id} AND s.branch_id = ${params.branchId} AND l.state = 'exception'`,
      );
      if (!l) throw notFound();
      return {
        body: { ok: true },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM settlement_lines WHERE id = ${params.id}) = 'exception'`),
          ...(body.tenderId
            ? [
                guard(
                  'payment_not_open',
                  sql`EXISTS (SELECT 1 FROM tenders t WHERE t.id = ${body.tenderId} AND t.branch_id = ${params.branchId} AND t.channel = ${l.method} AND t.state IN ('verified','unmatched','disputed') AND NOT EXISTS (SELECT 1 FROM settlement_lines x WHERE x.tender_id = t.id))`,
                ),
              ]
            : []),
          sql`UPDATE settlement_lines SET state = 'resolved', tender_id = ${body.tenderId}, issue = issue || ': ' || ${body.note}, resolved_by = ${actor.id} WHERE id = ${params.id}`,
        ],
        audit: { action: 'settlement.resolve', target: params.id, branchId: params.branchId },
      };
    },
  });
}
