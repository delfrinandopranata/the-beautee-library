import { addDays, toDecimal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { type App, cut, id, localDate, obj, read, required, shown, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice } from '../notices.ts';
import { csvFile } from './books.ts';
import { checkPeople } from './cart.ts';
import { branchParams, itemParams, outlet, outletStaff } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { adjustWrites, ask, pendingRequests } from './requests.ts';
import { approval } from './two-people.ts';

interface Period {
  id: string;
  date_from: string;
  date_to: string;
  state: 'open' | 'locked' | 'paid';
  locked_at: number | null;
}

async function getPeriod(ctx: Ctx, periodId: string, branchId: string): Promise<Period> {
  const row = await ctx.db.one<Period>(sql`SELECT * FROM payout_periods WHERE id = ${periodId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

interface RuleRow {
  id: string;
  branch_id: string;
  applies: 'service' | 'product';
  ref_id: string | null;
  staff_id: string | null;
  rate_bps: number;
  effective_from: string;
  ended: 0 | 1;
}
async function getRule(ctx: Ctx, ruleId: string, branchId: string): Promise<RuleRow> {
  const row = await ctx.db.one<RuleRow>(
    sql`SELECT id, branch_id, applies, ref_id, staff_id, rate_bps, effective_from, ended FROM commission_rules WHERE id = ${ruleId} AND branch_id = ${branchId}`,
  );
  if (!row) throw notFound();
  return row;
}

const totals = `SUM(CASE WHEN kind IN ('commission','commission_reversal') THEN amount ELSE 0 END) AS commission, SUM(CASE WHEN kind = 'adjustment' THEN amount ELSE 0 END) AS adjustments,
  SUM(CASE WHEN kind IN ('tip','tip_reversal') THEN amount ELSE 0 END) AS tips, SUM(amount) AS total`;

/** One earning as a statement shows it: which work, on what basis. Clients are never named. */
const entries = `SELECT e.id, e.kind, e.amount, e.date, e.rate_bps AS rate, e.basis, e.note, l.title_id AS titleId, l.title_en AS titleEn, i.number AS invoice FROM earnings e
  LEFT JOIN invoice_lines l ON l.id = e.invoice_line_id LEFT JOIN invoices i ON i.id = l.invoice_id`;

// Everyone hears about their own statement, and nobody about anyone else's. Amounts are only shown in the app itself.
for (const [topic, kind] of [
  ['payout.locked', 'payslip_ready'],
  ['payout.paid', 'payslip_paid'],
] as const)
  onEvent(topic, async (ctx, event) => {
    const rows = await ctx.db.all<{ id: string; userId: string; from: string; to: string }>(sql`
      SELECT t.id, s.user_id AS userId, p.date_from AS "from", p.date_to AS "to" FROM payout_statements t JOIN payout_periods p ON p.id = t.period_id
      JOIN staff s ON s.id = t.staff_id JOIN users u ON u.id = s.user_id AND u.status = 'active' WHERE p.id = ${event.payload.periodId ?? null}`);
    return {
      write: rows.map((r) =>
        notice(
          ctx,
          { audience: 'staff', userId: r.userId },
          { kind, key: `${event.id}:${r.id}`, branchId: event.branchId, params: { periodId: String(event.payload.periodId), statementId: r.id, from: r.from, to: r.to } },
        ),
      ),
    };
  });

export function payoutRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/commission-rules',
    tag: 'payouts',
    summary: 'Commission rates and the dates they apply from',
    access: 'staff',
    params: branchParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'payouts.manage', params.branchId);
      const [rules, services, products] = await ctx.db.many([
        sql`SELECT r.id, r.applies, r.ref_id AS refId, r.staff_id AS staffId, s.name AS staff, r.rate_bps AS rateBps, r.effective_from AS effectiveFrom, r.ended FROM commission_rules r LEFT JOIN staff s ON s.id = r.staff_id
          WHERE r.branch_id = ${params.branchId} ORDER BY r.effective_from DESC, r.created_at DESC, r.rowid DESC LIMIT 500`,
        sql`SELECT s.id, v.name_id AS nameId, v.name_en AS nameEn FROM services s JOIN service_versions v ON v.id = (SELECT id FROM service_versions x WHERE x.service_id = s.id ORDER BY x.state = 'published' DESC, x.number DESC LIMIT 1)
          WHERE EXISTS (SELECT 1 FROM service_branches b WHERE b.service_id = s.id AND b.branch_id = ${params.branchId}) ORDER BY v.name_id LIMIT 300`,
        sql`SELECT id, name FROM products WHERE kind = 'retail' ORDER BY name LIMIT 500`,
      ]);
      const { date } = await outlet(ctx, params.branchId);
      return {
        today: date,
        rules: (rules as { ended: number }[]).map((r) => ({ ...r, ended: r.ended === 1 })),
        services,
        products,
        staff: await outletStaff(ctx, params.branchId),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/commission-rules',
    tag: 'payouts',
    summary: 'Set a rate from a date on. Earlier rates and finished sales stay as they were',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({ applies: z.enum(['service', 'product']), refId: id.nullable(), staffId: id.nullable(), rateBps: z.number().int().min(0).max(10_000), effectiveFrom: localDate }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      // Sales of earlier days already carry their own rate.
      if (body.effectiveFrom < date) throw invalid('date_past');
      if (body.staffId) await checkPeople(ctx, params.branchId, { lines: [], splits: {}, tips: [{ staffId: body.staffId, amount: 1 }] });
      if (
        body.refId &&
        !(await ctx.db.one(body.applies === 'service' ? sql`SELECT 1 FROM services WHERE id = ${body.refId}` : sql`SELECT 1 FROM products WHERE id = ${body.refId}`))
      )
        throw notFound();
      // Nobody sets their own rate, unless there is no colleague who could.
      const by = await approval(ctx, 'payouts.manage', params.branchId, body.staffId && body.staffId === actor.staffId ? actor.id : null);
      const ruleId = newId('cmr');
      return {
        status: 201,
        body: { id: ruleId },
        write: [
          ...by.guard,
          insert('commission_rules', {
            id: ruleId,
            branch_id: params.branchId,
            applies: body.applies,
            ref_id: body.refId,
            staff_id: body.staffId,
            rate_bps: body.rateBps,
            effective_from: body.effectiveFrom,
            created_by: actor.id,
            created_at: ctx.now,
          }),
        ],
        audit: {
          action: 'commission.rule',
          target: ruleId,
          branchId: params.branchId,
          detail: { applies: body.applies, rateBps: body.rateBps, from: body.effectiveFrom, ...by.detail },
        },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/commission-rules/:id/end',
    tag: 'payouts',
    summary: 'End a rate from a date on, so that the next general rate counts again',
    access: 'staff',
    params: itemParams,
    body: () => obj({ from: localDate }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const r = await getRule(ctx, params.id, params.branchId);
      if (body.from < date) throw invalid('date_past');
      if (r.ended) throw conflict('invalid_transition');
      const by = await approval(ctx, 'payouts.manage', params.branchId, r.staff_id && r.staff_id === actor.staffId ? actor.id : null);
      const { id: _, ...same } = r;
      return {
        body: { ok: true },
        write: [
          ...by.guard,
          insert('commission_rules', { id: newId('cmr'), ...same, rate_bps: 0, ended: 1, effective_from: body.from, created_by: actor.id, created_at: ctx.now }),
        ],
        audit: { action: 'commission.end', target: r.id, branchId: params.branchId, detail: { from: body.from, ...by.detail } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/commission-rules/:id/withdraw',
    tag: 'payouts',
    summary: 'Take back a rate that has not started yet',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const r = await getRule(ctx, params.id, params.branchId);
      // A sale may already carry a rate that has started.
      if (r.effective_from <= date) throw conflict('invalid_transition');
      const by = await approval(ctx, 'payouts.manage', params.branchId, r.staff_id && r.staff_id === actor.staffId ? actor.id : null);
      return {
        body: { ok: true },
        write: [
          ...by.guard,
          // One that was planned earlier for the same day must not come back with it.
          sql`DELETE FROM commission_rules WHERE branch_id = ${r.branch_id} AND applies = ${r.applies} AND ref_id IS ${r.ref_id} AND staff_id IS ${r.staff_id} AND effective_from = ${r.effective_from}`,
        ],
        audit: {
          action: 'commission.withdraw',
          target: r.id,
          branchId: params.branchId,
          detail: { applies: r.applies, rateBps: r.rate_bps, from: r.effective_from, ended: r.ended, ...by.detail },
        },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/payouts',
    tag: 'payouts',
    summary: 'Payout periods and what has been earned since the last locked one',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const [found, open, staff, waiting] = await Promise.all([
        ctx.db.all<{
          date_to: string;
        }>(sql`SELECT p.id, p.date_from AS dateFrom, p.date_to AS dateTo, p.state, (SELECT COALESCE(SUM(total), 0) FROM payout_statements s WHERE s.period_id = p.id) AS total
          FROM payout_periods p WHERE p.branch_id = ${params.branchId} ORDER BY p.date_from DESC LIMIT ${query.shown + 1}`),
        ctx.db.all({
          sql: `SELECT e.staff_id AS staffId, s.name AS staff, ${totals} FROM earnings e JOIN staff s ON s.id = e.staff_id WHERE e.branch_id = ? AND e.period_id IS NULL GROUP BY e.staff_id ORDER BY s.name`,
          args: [params.branchId],
        }),
        outletStaff(ctx, params.branchId),
        pendingRequests(ctx, params.branchId, 'adjustment'),
      ]);
      const { rows: periods, more } = cut(found, query.shown);
      const last = (periods as unknown as { dateTo: string }[])[0]?.dateTo;
      return { today: date, periods, more, open, staff, ...waiting, me: actor.staffId, nextFrom: last ? addDays(last, 1) : null };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/payouts',
    tag: 'payouts',
    summary: 'Open a payout period',
    access: 'staff',
    params: branchParams,
    body: () => obj({ dateFrom: localDate, dateTo: localDate }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'payouts.manage', params.branchId);
      if (body.dateFrom > body.dateTo) throw invalid('date_order');
      const periodId = newId('pay');
      return {
        status: 201,
        body: { id: periodId },
        write: [
          guard(
            'period_overlaps',
            sql`NOT EXISTS (SELECT 1 FROM payout_periods WHERE branch_id = ${params.branchId} AND date_from <= ${body.dateTo} AND date_to >= ${body.dateFrom})`,
          ),
          insert('payout_periods', { id: periodId, branch_id: params.branchId, date_from: body.dateFrom, date_to: body.dateTo }),
        ],
        audit: { action: 'payout.open', target: periodId, branchId: params.branchId, detail: body },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/payouts/:id',
    tag: 'payouts',
    summary: 'One payout period: a live preview while open, the stored statements once locked',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'payouts.manage', params.branchId);
      const p = await getPeriod(ctx, params.id, params.branchId);
      const head = { id: p.id, dateFrom: p.date_from, dateTo: p.date_to, state: p.state, lockedAt: p.locked_at };
      if (p.state === 'open') {
        return {
          ...head,
          // Someone who owes more than they earned gets no statement yet. It stays open for the next period.
          statements: (
            await ctx.db.all<{ total: number }>({
              sql: `SELECT e.staff_id AS staffId, s.name AS staff, ${totals}, ${worked('e.staff_id')} AS minutes FROM earnings e JOIN staff s ON s.id = e.staff_id WHERE e.branch_id = ? AND e.period_id IS NULL AND e.date <= ? GROUP BY e.staff_id ORDER BY s.name`,
              args: [p.date_from, p.date_to, params.branchId, params.branchId, p.date_to],
            })
          ).map((s) => ({ ...s, carried: s.total < 0 })),
        };
      }
      return {
        ...head,
        statements:
          await ctx.db.all(sql`SELECT t.id, t.staff_id AS staffId, s.name AS staff, t.commission, t.adjustments, t.tips, t.total, t.minutes_worked AS minutes FROM payout_statements t JOIN staff s ON s.id = t.staff_id
          WHERE t.period_id = ${p.id} ORDER BY s.name`),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/payouts/:id/lock',
    tag: 'payouts',
    summary: 'Lock a period and write its statements. Later refunds go to the next open period',
    access: 'staff',
    params: itemParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      const p = await getPeriod(ctx, params.id, params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      if (p.state !== 'open') throw conflict('period_locked');
      if (p.date_to >= date) throw conflict('period_not_over');
      return {
        body: { state: 'locked' },
        write: [
          guard('period_locked', sql`(SELECT state FROM payout_periods WHERE id = ${p.id}) = 'open'`),
          guard('earlier_period_open', sql`NOT EXISTS (SELECT 1 FROM payout_periods WHERE branch_id = ${params.branchId} AND state = 'open' AND date_from < ${p.date_from})`),
          // What a person owes after refunds is carried to their next period. The others are paid in full.
          sql`UPDATE earnings SET period_id = ${p.id} WHERE branch_id = ${params.branchId} AND period_id IS NULL AND date <= ${p.date_to}
            AND staff_id NOT IN (SELECT staff_id FROM earnings WHERE branch_id = ${params.branchId} AND period_id IS NULL AND date <= ${p.date_to} GROUP BY staff_id HAVING SUM(amount) < 0)`,
          {
            sql: `INSERT INTO payout_statements (id, period_id, staff_id, commission, adjustments, tips, total, minutes_worked, detail, created_at)
              SELECT ? || lower(hex(randomblob(8))), ?, t.staff_id, t.commission, t.adjustments, t.tips, t.total, ${worked('t.staff_id')},
                (SELECT json_group_array(json_object('kind', x.kind, 'amount', x.amount, 'date', x.date, 'rate', x.rate, 'basis', x.basis, 'note', x.note, 'titleId', x.titleId, 'titleEn', x.titleEn, 'invoice', x.invoice))
                  FROM (${entries} WHERE e.period_id = ? AND e.staff_id = t.staff_id ORDER BY e.date, e.id) x), ?
              FROM (SELECT staff_id, ${totals} FROM earnings WHERE period_id = ? GROUP BY staff_id) t`,
            args: [`${newId('sta')}_`, p.id, p.date_from, p.date_to, params.branchId, p.id, ctx.now, p.id],
          },
          sql`UPDATE payout_periods SET state = 'locked', locked_by = ${actor.id}, locked_at = ${ctx.now} WHERE id = ${p.id}`,
        ],
        events: [{ topic: 'payout.locked', branchId: params.branchId, payload: { periodId: p.id }, dedupe: `payout.locked:${p.id}` }],
        audit: { action: 'payout.lock', target: p.id, branchId: params.branchId, detail: { from: p.date_from, to: p.date_to } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/payouts/:id/paid',
    tag: 'payouts',
    summary: 'Record that a locked period was paid from the bank',
    access: 'staff',
    params: itemParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'payouts.manage', params.branchId);
      const p = await getPeriod(ctx, params.id, params.branchId);
      if (p.state !== 'locked') throw conflict('invalid_transition');
      const { date } = await outlet(ctx, params.branchId);
      const row = await ctx.db.one<{ commission: number; tips: number }>(
        sql`SELECT COALESCE(SUM(commission + adjustments), 0) AS commission, COALESCE(SUM(tips), 0) AS tips FROM payout_statements WHERE period_id = ${p.id}`,
      );
      const { commission, tips } = row ?? { commission: 0, tips: 0 };
      return {
        body: { state: 'paid', total: commission + tips },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM payout_periods WHERE id = ${p.id}) = 'locked'`),
          sql`UPDATE payout_periods SET state = 'paid' WHERE id = ${p.id}`,
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'payout', id: p.id },
            entries: [
              [ACCOUNT.commissionDue, commission],
              [ACCOUNT.tips, tips],
              [ACCOUNT.bank, -commission - tips],
            ],
          }),
        ],
        events: [{ topic: 'payout.paid', branchId: params.branchId, payload: { periodId: p.id }, dedupe: `payout.paid:${p.id}` }],
        audit: { action: 'payout.paid', target: p.id, branchId: params.branchId, detail: { total: commission + tips } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/earnings/adjust',
    tag: 'payouts',
    summary: 'Add or take back an agreed amount for one person, with the reason they will see. A change to one’s own earnings waits for a second person',
    access: 'staff',
    params: branchParams,
    body: () => obj({ staffId: id, amount: z.number().int().min(-1_000_000_000).max(1_000_000_000), note: required(200) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'payouts.manage', params.branchId);
      if (body.amount === 0) throw invalid('invalid_value');
      const [{ date }] = await Promise.all([
        outlet(ctx, params.branchId),
        checkPeople(ctx, params.branchId, { lines: [], splits: {}, tips: [{ staffId: body.staffId, amount: 1 }] }),
      ]);
      const change = { branchId: params.branchId, date, staffId: body.staffId, amount: body.amount, note: body.note };
      // Somebody else has to agree to a change of one's own earnings.
      if (body.staffId === actor.staffId) return ask(ctx, { ...change, kind: 'adjustment' });
      const adjustId = newId('adj');
      const them = await ctx.db.one<{ user_id: string }>(sql`SELECT s.user_id FROM staff s JOIN users u ON u.id = s.user_id AND u.status = 'active' WHERE s.id = ${body.staffId}`);
      return {
        status: 201,
        body: { id: adjustId, state: 'approved' },
        write: [
          ...adjustWrites(ctx, { ...change, id: adjustId }),
          ...(them ? [notice(ctx, { audience: 'staff', userId: them.user_id }, { kind: 'earning_adjusted', key: `adjust:${adjustId}`, branchId: params.branchId })] : []),
        ],
        audit: { action: 'payout.adjust', target: body.staffId, branchId: params.branchId, detail: { amount: body.amount } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/payouts/:id/export.csv',
    tag: 'payouts',
    summary: 'Statements of a locked period as a spreadsheet file',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'payouts.manage', params.branchId);
      const p = await getPeriod(ctx, params.id, params.branchId);
      if (p.state === 'open') throw conflict('lock_first');
      const rows = await ctx.db.all<{ staff: string; commission: number; adjustments: number; tips: number; total: number; minutes: number | null }>(
        sql`SELECT s.name AS staff, t.commission, t.adjustments, t.tips, t.total, t.minutes_worked AS minutes FROM payout_statements t JOIN staff s ON s.id = t.staff_id WHERE t.period_id = ${p.id} ORDER BY s.name`,
      );
      const { currency } = await getBranch(ctx, params.branchId);
      const amount = (v: number) => toDecimal(v, currency);
      return csvFile(
        ctx,
        params.branchId,
        `payout-${p.date_from}-${p.date_to}`,
        ['name', 'from', 'to', 'commission', 'adjustments', 'tips', 'total', 'currency', 'approved_minutes'],
        rows.map((r) => [r.staff, p.date_from, p.date_to, amount(r.commission), amount(r.adjustments), amount(r.tips), amount(r.total), currency, r.minutes]),
      );
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/payouts/:id/statements/:statementId',
    tag: 'payouts',
    summary: 'One stored statement, for finance or for the person it belongs to',
    access: 'staff',
    params: () => z.object({ branchId: id, id, statementId: id }),
    handler: async (ctx, { params }) => {
      const mine = ctx.actor.kind === 'staff' ? ctx.actor.staffId : null;
      const row = await ctx.db.one<{ staff_id: string; detail: string; date_from: string }>(sql`
        SELECT t.id, t.staff_id, s.name AS staff, t.commission, t.adjustments, t.tips, t.total, t.minutes_worked AS minutes, t.detail, p.date_from, p.date_from AS dateFrom, p.date_to AS dateTo, p.state, (SELECT j.date FROM journals j WHERE j.source_type = 'payout' AND j.source_id = p.id) AS paidOn
        FROM payout_statements t JOIN payout_periods p ON p.id = t.period_id JOIN staff s ON s.id = t.staff_id WHERE t.id = ${params.statementId} AND p.id = ${params.id} AND p.branch_id = ${params.branchId}`);
      if (row && row.staff_id === mine) need(ctx, 'payouts.own', params.branchId);
      else need(ctx, 'payouts.manage', params.branchId);
      if (!row) throw notFound();
      const { detail, staff_id: _, date_from: __, ...rest } = row;
      // `paidOn` is the date of the payout in the books. A period without amounts has none.
      return { ...rest, entries: json(detail, []) };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/my-earnings',
    tag: 'payouts',
    summary: 'The signed-in person’s own earnings and statements, never anyone else’s',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      const actor = need(ctx, 'payouts.own', params.branchId);
      if (!actor.staffId) return { linked: false, open: null, entries: [], statements: [], more: { entries: false, statements: false } };
      const [open, recent, statements] = (await ctx.db.many([
        { sql: `SELECT ${totals} FROM earnings WHERE branch_id = ? AND staff_id = ? AND period_id IS NULL`, args: [params.branchId, actor.staffId] },
        {
          sql: `${entries} WHERE e.branch_id = ? AND e.staff_id = ? AND e.period_id IS NULL ORDER BY e.date DESC, e.id DESC LIMIT ?`,
          args: [params.branchId, actor.staffId, query.shown + 1],
        },
        sql`SELECT t.id, t.period_id AS periodId, t.total, t.commission, t.adjustments, t.tips, t.minutes_worked AS minutes, p.date_from AS dateFrom, p.date_to AS dateTo, p.state, (SELECT j.date FROM journals j WHERE j.source_type = 'payout' AND j.source_id = p.id) AS paidOn FROM payout_statements t JOIN payout_periods p ON p.id = t.period_id
          WHERE t.staff_id = ${actor.staffId} AND p.branch_id = ${params.branchId} ORDER BY p.date_from DESC LIMIT ${query.shown + 1}`,
      ])) as [Record<string, number | null>[], unknown[], unknown[]];
      const [mine, sheets] = [cut(recent, query.shown), cut(statements, query.shown)];
      return {
        linked: true,
        open: { commission: open[0]?.commission ?? 0, adjustments: open[0]?.adjustments ?? 0, tips: open[0]?.tips ?? 0, total: open[0]?.total ?? 0 },
        entries: mine.rows,
        statements: sheets.rows,
        more: { entries: mine.more, statements: sheets.more },
      };
    },
  });
}

/** Approved working minutes inside a period, or null when no timesheet covers it. Binds from, to and outlet. */
function worked(staff: string): string {
  return `(SELECT SUM(w.worked_minutes) FROM timesheets w WHERE w.staff_id = ${staff} AND w.date_from >= ? AND w.date_to <= ? AND w.branch_id = ?)`;
}
