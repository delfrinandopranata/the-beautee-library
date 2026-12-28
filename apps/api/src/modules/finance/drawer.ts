import { expectedCash } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, money, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { branchParams, itemParams, outlet, outletStaff } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { approval, isAlone } from './two-people.ts';

/** Where cash can come from or go to without an expense form. */
const MOVES = {
  in: [ACCOUNT.bank, ACCOUNT.equity],
  out: [ACCOUNT.bank, ACCOUNT.equity, ACCOUNT.tips, '6100', '6300', '6400', '6900'],
} as const;

interface DrawerRow {
  id: string;
  branch_id: string;
  business_date: string;
  opening: number;
  state: 'open' | 'counted' | 'closed';
  expected: number | null;
  counted: number | null;
  variance: number | null;
  note: string;
  opened_by: string;
  opened_at: number;
  counted_by: string | null;
  counted_at: number | null;
  closed_by: string | null;
  closed_at: number | null;
  alone: number;
  version: number;
}

const cash = (drawerId: string) => sql`SELECT
  (SELECT COALESCE(SUM(amount + rounding), 0) FROM tenders WHERE drawer_id = ${drawerId} AND method = 'cash' AND state IN ('verified','unmatched')) AS cashSales,
  (SELECT COALESCE(SUM(amount + rounding), 0) FROM refunds WHERE drawer_id = ${drawerId} AND state = 'succeeded') AS cashRefunds,
  (SELECT COALESCE(SUM(amount), 0) FROM cash_moves WHERE drawer_id = ${drawerId} AND kind = 'in') AS cashIn,
  (SELECT COALESCE(SUM(amount), 0) FROM cash_moves WHERE drawer_id = ${drawerId} AND kind = 'out') AS cashOut`;

export async function drawerCash(ctx: Ctx, d: Pick<DrawerRow, 'id' | 'opening'>) {
  const row = await ctx.db.one<{ cashSales: number; cashRefunds: number; cashIn: number; cashOut: number }>(cash(d.id));
  const sums = row ?? { cashSales: 0, cashRefunds: 0, cashIn: 0, cashOut: 0 };
  return { opening: d.opening, ...sums, expected: expectedCash({ opening: d.opening, ...sums }) };
}

async function getDrawer(ctx: Ctx, drawerId: string, branchId: string): Promise<DrawerRow> {
  const row = await ctx.db.one<DrawerRow>(sql`SELECT * FROM drawers WHERE id = ${drawerId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

export function drawerRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/drawers',
    tag: 'drawer',
    summary: 'The current drawer, without the expected amount until it is counted, and earlier shifts',
    access: 'staff',
    params: branchParams,
    query: () => z.object({ shown: shown(30) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'drawer.operate', params.branchId);
      const [current, moves, closed, last] = await ctx.db.many([
        sql`SELECT d.id, d.state, d.opening, d.business_date AS date, d.opened_at AS openedAt, d.version, d.expected, d.counted, d.variance, d.note, d.counted_by = ${ctx.actor.id} AS mine, u.name AS openedBy, k.name AS countedBy
          FROM drawers d LEFT JOIN users u ON u.id = substr(d.opened_by, 7) AND d.opened_by = 'staff:' || u.id LEFT JOIN users k ON k.id = substr(d.counted_by, 7) AND d.counted_by = 'staff:' || k.id WHERE d.branch_id = ${params.branchId} AND d.state <> 'closed'`,
        sql`SELECT m.id, m.kind, m.amount, m.reason, m.account, a.name_id AS accountId, a.name_en AS accountEn, m.at, u.name AS actor FROM cash_moves m JOIN drawers d ON d.id = m.drawer_id JOIN accounts a ON a.code = m.account
          LEFT JOIN users u ON u.id = substr(m.actor, 7) AND m.actor = 'staff:' || u.id WHERE d.branch_id = ${params.branchId} AND d.state <> 'closed' ORDER BY m.at, m.id LIMIT 200`,
        sql`SELECT id, business_date AS date, opened_at AS openedAt, closed_at AS closedAt, counted, variance, alone = 1 AS alone FROM drawers WHERE branch_id = ${params.branchId} AND state = 'closed' ORDER BY closed_at DESC LIMIT ${query.shown + 1}`,
        sql`SELECT counted FROM drawers WHERE branch_id = ${params.branchId} AND state = 'closed' ORDER BY closed_at DESC, opened_at DESC LIMIT 1`,
      ]);
      const past = cut(closed ?? [], query.shown);
      const now = (current as (Record<string, unknown> & { mine: number })[])[0];
      return {
        current: now ? { ...now, mine: now.mine === 1 } : null,
        moves,
        past: past.rows,
        more: past.more,
        alone: now?.state === 'counted' && now.mine === 1 && (await isAlone(ctx, 'drawer.approve', params.branchId)),
        lastCounted: (last as { counted: number }[])[0]?.counted ?? 0,
        accounts: await ctx.db.all(
          sql`SELECT code, name_id AS nameId, name_en AS nameEn FROM accounts WHERE code IN (SELECT value FROM json_each(${JSON.stringify([...new Set([...MOVES.in, ...MOVES.out])])})) ORDER BY code`,
        ),
        moveAccounts: MOVES,
        staff: await outletStaff(ctx, params.branchId),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/drawers',
    tag: 'drawer',
    summary: 'Open the drawer with a counted float. A difference with the last close is booked to the bank or the owner',
    access: 'staff',
    params: branchParams,
    body: () => obj({ opening: money, difference: z.enum([ACCOUNT.bank, ACCOUNT.equity]).default(ACCOUNT.bank) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'drawer.operate', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const last = await ctx.db.one<{ id: string; counted: number }>(
        sql`SELECT id, counted FROM drawers WHERE branch_id = ${params.branchId} AND state = 'closed' ORDER BY closed_at DESC, opened_at DESC LIMIT 1`,
      );
      const drawerId = newId('drw');
      const moved = body.opening - (last?.counted ?? 0);
      return {
        status: 201,
        body: { id: drawerId },
        write: [
          guard('drawer_already_open', sql`NOT EXISTS (SELECT 1 FROM drawers WHERE branch_id = ${params.branchId} AND state <> 'closed')`),
          insert('drawers', { id: drawerId, branch_id: params.branchId, business_date: date, opening: body.opening, opened_by: actor.id, opened_at: ctx.now }),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'drawer_float', id: drawerId },
            entries: [
              [ACCOUNT.cash, moved],
              [body.difference, -moved],
            ],
          }),
        ],
        audit: { action: 'drawer.open', target: drawerId, branchId: params.branchId, detail: { opening: body.opening } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/drawers/:id/moves',
    tag: 'drawer',
    summary: 'Put cash in or take cash out, with a reason',
    access: 'staff',
    params: itemParams,
    body: () => obj({ kind: z.enum(['in', 'out']), amount: money.min(1), reason: required(200), account: z.string().max(8), staffId: id.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'drawer.operate', params.branchId);
      if (!(MOVES[body.kind] as readonly string[]).includes(body.account)) throw conflict('account_not_allowed');
      const [d, { date }] = await Promise.all([getDrawer(ctx, params.id, params.branchId), outlet(ctx, params.branchId)]);
      const moveId = newId('csh');
      // A tip handed over in cash comes off what that person is still paid, or the next payout would pay it again.
      const tip = body.kind === 'out' && body.account === ACCOUNT.tips;
      if (tip && !body.staffId) throw invalid('tip_person_required');
      const signed = body.kind === 'in' ? body.amount : -body.amount;
      return {
        status: 201,
        body: { id: moveId },
        write: [
          ...(tip
            ? [
                guard(
                  'tip_exceeds_open',
                  sql`(SELECT COALESCE(SUM(amount), 0) FROM earnings WHERE branch_id = ${params.branchId} AND staff_id = ${body.staffId} AND kind IN ('tip','tip_reversal') AND period_id IS NULL) >= ${body.amount}`,
                ),
                insert('earnings', {
                  id: newId('ern'),
                  branch_id: params.branchId,
                  staff_id: body.staffId,
                  kind: 'tip_reversal',
                  amount: -body.amount,
                  date,
                  source: moveId,
                  note: body.reason,
                  created_at: ctx.now,
                }),
              ]
            : []),
          insert('cash_moves', { id: moveId, drawer_id: d.id, kind: body.kind, amount: body.amount, reason: body.reason, account: body.account, actor: actor.id, at: ctx.now }),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'cash_move', id: moveId },
            entries: [
              [ACCOUNT.cash, signed],
              [body.account, -signed],
            ],
          }),
        ],
        audit: { action: `drawer.cash_${body.kind}`, target: d.id, branchId: params.branchId, detail: { amount: body.amount, account: body.account } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/drawers/:id/count',
    tag: 'drawer',
    summary: 'Record the counted cash. The expected amount is worked out by the server and shown afterwards. An exact count closes the shift',
    access: 'staff',
    params: itemParams,
    body: () => obj({ counted: money, note: text(300).default(''), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'drawer.operate', params.branchId);
      const d = await getDrawer(ctx, params.id, params.branchId);
      if (d.state !== 'open') throw conflict('invalid_transition');
      const { expected } = await drawerCash(ctx, d);
      const variance = body.counted - expected;
      const sums = cash(d.id);
      return {
        body: { state: variance === 0 ? 'closed' : 'counted', expected, counted: body.counted, variance },
        write: [
          guard('stale_version', sql`(SELECT version FROM drawers WHERE id = ${d.id} AND state = 'open') = ${body.version}`),
          // A sale that slipped in between changes the expected amount, so the count has to be repeated.
          guard('drawer_moved', { sql: `(SELECT ? + cashSales - cashRefunds + cashIn - cashOut FROM (${sums.sql})) = ?`, args: [d.opening, ...sums.args, expected] }),
          sql`UPDATE drawers SET state = ${variance === 0 ? 'closed' : 'counted'}, expected = ${expected}, counted = ${body.counted}, variance = ${variance}, note = ${body.note}, counted_by = ${actor.id}, counted_at = ${ctx.now},
            closed_by = ${variance === 0 ? actor.id : null}, closed_at = ${variance === 0 ? ctx.now : null}, version = version + 1 WHERE id = ${d.id}`,
          ...(variance === 0
            ? []
            : await tellApprovers(ctx, 'drawer.approve', {
                kind: 'drawer_waits',
                key: `drawer_waits:${d.id}:${d.version}`,
                branchId: params.branchId,
                params: { drawerId: d.id },
              })),
        ],
        audit: { action: 'drawer.count', target: d.id, branchId: params.branchId, detail: { variance } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/drawers/:id/close',
    tag: 'drawer',
    summary: 'A second person accepts the difference and closes the shift, or sends it back for a new count',
    access: 'staff',
    params: itemParams,
    body: () => obj({ accept: z.boolean(), note: required(300), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'drawer.approve', params.branchId);
      const d = await getDrawer(ctx, params.id, params.branchId);
      if (d.state !== 'counted' || d.variance === null) throw conflict('invalid_transition');
      const by = await approval(ctx, 'drawer.approve', params.branchId, body.accept ? d.counted_by : null);
      const { date } = await outlet(ctx, params.branchId);
      const note = [d.note, body.note].filter(Boolean).join('\n');
      const step: Statement[] = body.accept
        ? [
            sql`UPDATE drawers SET state = 'closed', closed_by = ${actor.id}, closed_at = ${ctx.now}, note = ${note}, alone = ${by.alone}, version = version + 1 WHERE id = ${d.id}`,
            ...journalWrites(ctx, {
              branchId: params.branchId,
              date,
              source: { type: 'drawer_variance', id: d.id },
              entries: [
                [ACCOUNT.cash, d.variance],
                [ACCOUNT.cashVariance, -d.variance],
              ],
            }),
          ]
        : [
            sql`UPDATE drawers SET state = 'open', expected = NULL, counted = NULL, variance = NULL, counted_by = NULL, counted_at = NULL, note = ${note}, version = version + 1 WHERE id = ${d.id}`,
          ];
      const told = answer(ctx, d.counted_by, {
        kind: body.accept ? 'drawer_accepted' : 'drawer_recount',
        key: `drawer:${d.id}:${d.version}`,
        branchId: params.branchId,
        params: { drawerId: d.id },
      });
      return {
        body: { state: body.accept ? 'closed' : 'open' },
        write: [
          guard('stale_version', sql`(SELECT version FROM drawers WHERE id = ${d.id} AND state = 'counted') = ${body.version}`),
          ...by.guard,
          ...step,
          settled(ctx, `drawer_waits:${d.id}`),
          ...told,
        ],
        audit: { action: body.accept ? 'drawer.close' : 'drawer.recount', target: d.id, branchId: params.branchId, detail: { variance: d.variance, ...by.detail } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/drawers/:id/report',
    tag: 'drawer',
    summary: 'Shift report for a counted drawer, with other payments listed separately',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'drawer.operate', params.branchId);
      const d = await getDrawer(ctx, params.id, params.branchId);
      // An open drawer stays blind: nobody sees what should be inside before counting it.
      if (d.state === 'open') throw conflict('count_first');
      const { branch } = await outlet(ctx, params.branchId);
      const until = d.counted_at ?? ctx.now;
      const [sums, others, moves, people] = await Promise.all([
        drawerCash(ctx, d),
        ctx.db.all(
          sql`SELECT channel, COUNT(*) AS n, SUM(amount) AS amount FROM tenders WHERE branch_id = ${params.branchId} AND state IN ('verified','unmatched','disputed') AND method <> 'cash' AND verified_at BETWEEN ${d.opened_at} AND ${until} GROUP BY channel ORDER BY channel`,
        ),
        ctx.db.all(sql`SELECT kind, amount, reason, at FROM cash_moves WHERE drawer_id = ${d.id} ORDER BY at, id LIMIT 200`),
        ctx.db.all<{ id: string; name: string }>(
          sql`SELECT 'staff:' || id AS id, name FROM users WHERE id IN (SELECT substr(value, 7) FROM json_each(${JSON.stringify([d.opened_by, d.counted_by, d.closed_by].filter(Boolean))}))`,
        ),
      ]);
      const name = (who: string | null) => people.find((p) => p.id === who)?.name ?? null;
      return {
        id: d.id,
        branch: branch.name,
        timeZone: branch.time_zone,
        date: d.business_date,
        state: d.state,
        ...sums,
        expected: d.expected,
        counted: d.counted,
        variance: d.variance,
        alone: d.alone === 1,
        note: d.note,
        openedAt: d.opened_at,
        countedAt: d.counted_at,
        closedAt: d.closed_at,
        openedBy: name(d.opened_by),
        countedBy: name(d.counted_by),
        closedBy: name(d.closed_by),
        others,
        moves,
      };
    },
  });
}
