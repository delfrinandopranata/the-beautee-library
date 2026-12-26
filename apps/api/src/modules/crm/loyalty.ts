import { bps, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, client, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { every, onEvent } from '../../core/jobs.ts';
import { type App, cut, id, obj, read, shown, write } from '../../core/router.ts';
import { featureOn, getBranch } from '../branches.ts';
import { creditWrites } from './credit.ts';
import { branchClient, compose, DAY, live } from './shared.ts';

interface Policy {
  id: string;
  earn_per: number;
  point_value: number;
  valid_days: number;
  max_share_bps: number;
  effective_at: number;
}
const policyAt = (ctx: Ctx, at: number) =>
  ctx.db.one<Policy>(
    sql`SELECT id, earn_per, point_value, valid_days, max_share_bps, effective_at FROM loyalty_policies WHERE effective_at <= ${at} ORDER BY effective_at DESC, id DESC LIMIT 1`,
  );

/**
 * Points still usable. Spending uses the oldest points first, and points past their date do not
 * count even before the nightly record of their expiry is written.
 */
const balance = (clientId: string, now: number): Statement => compose(sql`(SELECT COALESCE(SUM(amount),0) FROM points WHERE client_id = ${clientId}) - `, expiring(clientId, now));
/** Expired and unspent points without an expiry record yet. A reversal belongs to the sale it reverses. */
const expiring = (clientId: string, now: number): Statement =>
  sql`MAX(0,
    (SELECT COALESCE(SUM(MAX(0, e.amount + COALESCE((SELECT SUM(r.amount) FROM points r WHERE r.client_id = e.client_id AND r.kind = 'reverse' AND r.source > e.source || ':' AND r.source < e.source || ';'),0))),0)
      FROM points e WHERE e.client_id = ${clientId} AND e.kind = 'earn' AND e.expires_at <= ${now})
    + (SELECT COALESCE(SUM(amount),0) FROM points WHERE client_id = ${clientId} AND kind IN ('redeem','expire')))`;

interface InvoiceRow {
  id: string;
  branch_id: string;
  client_id: string | null;
  state: string;
  settled_at: number | null;
  on: number;
  qualifying: number;
  credit: number;
}
/** Net sales of services and products, less the part paid with credit that was itself a reward or a gift. */
const invoiceBasis = (ctx: Ctx, invoiceId: string) =>
  ctx.db.one<InvoiceRow>(sql`
    SELECT i.id, i.branch_id, i.client_id, i.state, i.settled_at,
      EXISTS (SELECT 1 FROM branch_features f WHERE f.branch_id = i.branch_id AND f.feature = 'stored_value' AND f.enabled = 1) AS "on",
      (SELECT COALESCE(SUM(earned),0) FROM invoice_lines WHERE invoice_id = i.id AND kind IN ('service','product')) AS qualifying,
      (SELECT COALESCE(SUM(amount),0) FROM tenders WHERE invoice_id = i.id AND method = 'credit' AND state = 'verified') AS credit
    FROM invoices i WHERE i.id = ${invoiceId}`);

export function loyaltyRoutes(app: App): void {
  read(app, {
    path: '/v1/loyalty',
    tag: 'loyalty',
    summary: 'The points rules in force and earlier versions',
    access: 'staff',
    handler: async (ctx) => {
      staff(ctx);
      const items = await ctx.db.all<Policy>(
        sql`SELECT id, earn_per, point_value, valid_days, max_share_bps, effective_at FROM loyalty_policies ORDER BY effective_at DESC, id DESC LIMIT 20`,
      );
      return {
        items: items.map((p, i) => ({
          id: p.id,
          earnPer: p.earn_per,
          pointValue: p.point_value,
          validDays: p.valid_days,
          maxShareBps: p.max_share_bps,
          effectiveAt: p.effective_at,
          current: i === 0,
        })),
      };
    },
  });

  write(app, {
    path: '/v1/loyalty',
    tag: 'loyalty',
    summary: 'Publish new points rules. Points already earned keep the rules they were earned under',
    access: 'staff',
    body: () =>
      obj({
        earnPer: z.number().int().min(1).max(10_000_000),
        pointValue: z.number().int().min(1).max(1_000_000),
        validDays: z.number().int().min(30).max(1825),
        maxShareBps: z.number().int().min(1).max(10_000),
      }),
    handler: async (ctx, { body }) => {
      need(ctx, 'plans.manage', null);
      // A point worth as much as the spending that earned it would make every visit free.
      if (body.pointValue * 2 > body.earnPer) throw conflict('points_too_generous');
      const policyId = newId('loy');
      return {
        status: 201,
        body: { id: policyId },
        write: [
          insert('loyalty_policies', {
            id: policyId,
            earn_per: body.earnPer,
            point_value: body.pointValue,
            valid_days: body.validDays,
            max_share_bps: body.maxShareBps,
            effective_at: ctx.now,
            created_by: ctx.actor.id,
          }),
        ],
        audit: { action: 'loyalty.publish', target: policyId, detail: body },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/clients/:id/points',
    tag: 'loyalty',
    summary: 'Points of a client and what they can be used for now',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    query: () => z.object({ shown: shown(30) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'clients.read', params.branchId);
      const c = await branchClient(ctx, params.branchId, params.id);
      const [mine, visits, on] = await Promise.all([
        wallet(ctx, c.id, query.shown),
        ctx.db.all<{ id: string; code: string; starts: number; total: number }>(sql`
          SELECT v.id, v.code, v.starts, v.quote_total AS total FROM visits v WHERE v.client_id = ${c.id} AND v.branch_id = ${params.branchId}
            AND (v.state IN ('arrived','in_service') OR (v.state = 'completed' AND v.completed_at > ${ctx.now - DAY}))
            AND NOT EXISTS (SELECT 1 FROM points p WHERE p.client_id = v.client_id AND p.kind = 'redeem' AND p.source = 'visit:' || v.id)
            AND NOT EXISTS (SELECT 1 FROM invoices n WHERE n.visit_id = v.id AND n.state = 'settled') ORDER BY v.starts DESC LIMIT 5`),
        featureOn(ctx, params.branchId, 'stored_value'),
      ]);
      return {
        ...mine,
        enabled: on,
        visits: visits.map((v) => ({ ...v, maxPoints: mine.policy ? Math.floor(bps(v.total, mine.policy.maxShareBps) / mine.policy.pointValue) : 0 })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/points/redeem',
    tag: 'loyalty',
    summary: 'Turn points into credit for one visit, up to the share the rules allow',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => obj({ visitId: id, points: z.number().int().min(1).max(10_000_000) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.sell', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const b = await getBranch(ctx, params.branchId);
      if (!(await featureOn(ctx, b.id, 'stored_value'))) throw conflict('points_off');
      const policy = await policyAt(ctx, ctx.now);
      if (!policy) throw conflict('points_off');
      const v = await ctx.db.one<{ total: number }>(
        sql`SELECT quote_total AS total FROM visits WHERE id = ${body.visitId} AND branch_id = ${b.id} AND client_id = ${c.id} AND state IN ('arrived','in_service','completed')`,
      );
      if (!v) throw notFound();
      const value = body.points * policy.point_value;
      if (value > bps(v.total, policy.max_share_bps)) throw conflict('points_over_share', { maxPoints: Math.floor(bps(v.total, policy.max_share_bps) / policy.point_value) });
      const credit = creditWrites(ctx, {
        branchId: b.id,
        clientId: c.id,
        kind: 'goodwill',
        amount: value,
        source: `points:${body.visitId}`,
        date: toLocal(ctx.now, b.time_zone).date,
        memo: 'loyalty points',
        expiresAt: ctx.now + 90 * DAY,
      });
      return {
        status: 201,
        body: { creditAccountId: credit.accountId, value },
        write: [
          guard('points_off', sql`EXISTS (SELECT 1 FROM branch_features WHERE branch_id = ${b.id} AND feature = 'stored_value' AND enabled = 1)`),
          guard('points_used_for_visit', sql`NOT EXISTS (SELECT 1 FROM points WHERE client_id = ${c.id} AND kind = 'redeem' AND source = ${`visit:${body.visitId}`})`),
          guard('points_insufficient', compose(balance(c.id, ctx.now), sql` >= ${body.points}`)),
          insert('points', {
            id: newId('pts'),
            client_id: c.id,
            kind: 'redeem',
            amount: -body.points,
            source: `visit:${body.visitId}`,
            policy: JSON.stringify(snapshot(policy)),
            at: ctx.now,
          }),
          ...credit.write,
        ],
        audit: { action: 'points.redeem', target: c.id, branchId: b.id, detail: { points: body.points, value, visit: body.visitId } },
      };
    },
  });

  read(app, {
    path: '/v1/me/rewards',
    tag: 'loyalty',
    summary: 'The signed-in client’s points and credit',
    access: 'client',
    query: () => z.object({ shown: shown(30) }),
    handler: async (ctx, { query }) => {
      const me = client(ctx);
      const [mine, credit, on] = await Promise.all([
        wallet(ctx, me.clientId, query.shown),
        ctx.db.all<{ id: string; kind: string; balance: number; expiresAt: number | null; branch: string; timeZone: string }>(sql`
          SELECT * FROM (SELECT a.id, a.kind, (SELECT COALESCE(SUM(amount),0) FROM credit_entries e WHERE e.account_id = a.id) AS balance, a.expires_at AS expiresAt, b.name AS branch, b.time_zone AS timeZone
          FROM credit_accounts a JOIN branches b ON b.id = a.branch_id WHERE a.client_id = ${me.clientId} AND a.state = 'active' AND (a.expires_at IS NULL OR a.expires_at > ${ctx.now}))
          WHERE balance > 0 ORDER BY expiresAt IS NULL, expiresAt, id LIMIT 200`),
        ctx.db.one(sql`SELECT 1 FROM branch_features WHERE feature = 'stored_value' AND enabled = 1 LIMIT 1`),
      ]);
      return { ...mine, enabled: on !== null && mine.policy !== null, credit };
    },
  });
}

const snapshot = (p: Policy) => ({ id: p.id, earnPer: p.earn_per, pointValue: p.point_value, validDays: p.valid_days, maxShareBps: p.max_share_bps });

async function wallet(ctx: Ctx, clientId: string, n: number) {
  const [rows, found, policies] = (await ctx.db.many([
    compose(
      'SELECT ',
      balance(clientId, ctx.now),
      sql` AS usable, (SELECT MIN(expires_at) FROM points WHERE client_id = ${clientId} AND kind = 'earn' AND expires_at > ${ctx.now}) AS nextExpiry`,
    ),
    sql`SELECT id, kind, amount, at, expires_at AS expiresAt FROM points WHERE client_id = ${clientId} ORDER BY at DESC, id DESC LIMIT ${n + 1}`,
    sql`SELECT id, earn_per, point_value, valid_days, max_share_bps, effective_at FROM loyalty_policies WHERE effective_at <= ${ctx.now} ORDER BY effective_at DESC, id DESC LIMIT 1`,
  ])) as [{ usable: number; nextExpiry: number | null }[], { id: string; kind: string; amount: number; at: number; expiresAt: number | null }[], Policy[]];
  const p = policies[0];
  const { rows: history, more } = cut(found, n);
  return { points: rows[0]?.usable ?? 0, nextExpiry: rows[0]?.nextExpiry ?? null, history, more, policy: p ? { ...snapshot(p), effectiveAt: p.effective_at } : null };
}

// ---- Events ----
onEvent('invoice.paid', async (ctx, event) => {
  const inv = await invoiceBasis(ctx, String(event.payload.invoiceId ?? ''));
  if (!inv?.client_id || inv.state !== 'settled') return { suppress: 'not_settled' };
  if (!inv.on) return { suppress: 'points_off' };
  const paidAt = inv.settled_at ?? ctx.now;
  const policy = await policyAt(ctx, paidAt);
  if (!policy) return { suppress: 'no_policy' };
  const base = Math.max(0, inv.qualifying - inv.credit);
  // Refunds of a part payment, or ones delivered before this event, never earn. The base stays whole for later refunds.
  const [refunds, lines] = (await ctx.db.many([
    sql`SELECT r.lines, r.earned, r.amount, t.method FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE r.invoice_id = ${inv.id} AND r.state = 'succeeded'`,
    sql`SELECT id, kind FROM invoice_lines WHERE invoice_id = ${inv.id}`,
  ])) as [Returned[], { id: string; kind: string }[]];
  const back = returnedBasis(refunds, lines);
  const amount = Math.floor(Math.max(0, base - back) / policy.earn_per);
  if (amount < 1) return { suppress: 'below_one_point' };
  return {
    write: [
      // The invoice is the source, so a repeated event or a repeated checkout awards nothing more.
      sql`INSERT INTO points (id, client_id, kind, amount, source, policy, expires_at, at)
          SELECT ${newId('pts')}, ${inv.client_id}, 'earn', ${amount}, ${`invoice:${inv.id}`}, ${JSON.stringify({ ...snapshot(policy), base })}, ${paidAt + policy.valid_days * DAY}, ${ctx.now}
          WHERE NOT EXISTS (SELECT 1 FROM points WHERE client_id = ${inv.client_id} AND kind = 'earn' AND source = ${`invoice:${inv.id}`})`,
    ],
  };
});

/** Net sales value of service and product lines returned by one refund. */
export function returnedValue(refund: { lines: string; earned: number }, lines: readonly { id: string; kind: string }[]): number {
  const credited = json<{ lineId: string; amount: number }[]>(refund.lines, []);
  if (!credited.length) return refund.earned;
  // Each entry already holds the share without tax and service charge.
  return credited.filter((c) => ['service', 'product'].includes(lines.find((l) => l.id === c.lineId)?.kind ?? '')).reduce((a, c) => a + c.amount, 0);
}

interface Returned {
  lines: string;
  earned: number;
  amount: number;
  method: string;
}
/**
 * How much less a sale is worth in points after its refunds. The part paid with credit never earned any,
 * so giving that credit back takes nothing away.
 */
const returnedBasis = (refunds: readonly Returned[], lines: readonly { id: string; kind: string }[]): number =>
  Math.max(
    0,
    refunds.reduce((a, r) => a + returnedValue(r, lines) - (r.method === 'credit' ? r.amount : 0), 0),
  );

onEvent('refund.settled', async (ctx, event) => {
  const invoiceId = String(event.payload.invoiceId ?? '');
  const [earns, refunds, lines] = (await ctx.db.many([
    sql`SELECT client_id, amount, policy, expires_at FROM points WHERE kind = 'earn' AND source = ${`invoice:${invoiceId}`}`,
    sql`SELECT r.lines, r.earned, r.amount, t.method FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE r.invoice_id = ${invoiceId} AND r.state = 'succeeded'`,
    sql`SELECT id, kind FROM invoice_lines WHERE invoice_id = ${invoiceId}`,
  ])) as [{ client_id: string; amount: number; policy: string; expires_at: number }[], Returned[], { id: string; kind: string }[]];
  const earned = earns[0];
  if (!earned) return { suppress: 'no_points' };
  // Points past their date are already gone, so taking them back again would leave a debt.
  if (earned.expires_at <= ctx.now) return { suppress: 'points_expired' };
  const p = json<{ earnPer: number; base: number }>(earned.policy, { earnPer: 1, base: 0 });
  const back = returnedBasis(refunds, lines);
  // Points the sale is still worth after every refund so far. Rounding never favours a split refund.
  const keep = Math.floor(Math.max(0, p.base - back) / p.earnPer);
  const source = `invoice:${invoiceId}:refund:${String(event.payload.refundId ?? '')}`;
  return {
    write: [
      sql`INSERT INTO points (id, client_id, kind, amount, source, policy, at)
          SELECT ${newId('pts')}, ${earned.client_id}, 'reverse', d.n, ${source}, ${earned.policy}, ${ctx.now} FROM (
            SELECT ${keep - earned.amount} - COALESCE((SELECT SUM(amount) FROM points WHERE client_id = ${earned.client_id} AND kind = 'reverse'
              AND source > ${`invoice:${invoiceId}:`} AND source < ${`invoice:${invoiceId};`}),0) AS n) d
          WHERE d.n < 0 AND NOT EXISTS (SELECT 1 FROM points WHERE client_id = ${earned.client_id} AND kind = 'reverse' AND source = ${source})`,
    ],
  };
});

/** Write down points that passed their date. A few clients per run, oldest first. */
every('points.expire', false, async (ctx) => {
  const due = await ctx.db.all<{ client_id: string }>(
    sql`SELECT DISTINCT client_id FROM (SELECT client_id FROM points WHERE kind = 'earn' AND settled_at IS NULL AND expires_at <= ${ctx.now} ORDER BY expires_at LIMIT 200) LIMIT 40`,
  );
  if (!due.length) return;
  const day = new Date(ctx.now * 1000).toISOString().slice(0, 10);
  await ctx.db.write(
    due.flatMap(({ client_id: c }) => [
      compose(
        sql`INSERT INTO points (id, client_id, kind, amount, source, at) SELECT ${newId('pts')}, ${c}, 'expire', -x.n, ${`day:${day}:${c}`}, ${ctx.now} FROM (SELECT `,
        expiring(c, ctx.now),
        sql` AS n) x WHERE x.n > 0 AND NOT EXISTS (SELECT 1 FROM points WHERE client_id = ${c} AND kind = 'expire' AND source = ${`day:${day}:${c}`})`,
      ),
      // Rows stay open when today's record exists already, so the next day picks them up.
      compose(
        sql`UPDATE points SET settled_at = ${ctx.now} WHERE client_id = ${c} AND kind = 'earn' AND settled_at IS NULL AND expires_at <= ${ctx.now} AND `,
        expiring(c, ctx.now),
        ' = 0',
      ),
    ]),
  );
});
