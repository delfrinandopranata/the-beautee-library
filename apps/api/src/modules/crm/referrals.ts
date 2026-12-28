import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId, randomCode } from '../../core/crypto.ts';
import { guard, sql } from '../../core/db.ts';
import { ApiError, conflict } from '../../core/errors.ts';
import { type Delivery, onEvent } from '../../core/jobs.ts';
import { type App, cut, id, lazy, obj, read, shown, write } from '../../core/router.ts';
import { featureOn, getBranch } from '../branches.ts';
import { clientVisit, type VisitRow } from '../visits.ts';
import { creditWrites, takeBack, tellCredit } from './credit.ts';
import { outreachSettings } from './outreach.ts';
import { compose, DAY, phoneKey } from './shared.ts';

const visitParams = lazy(() => z.object({ id }));

/** Two records that are, or look like, one person: same record, phone number or email. Used to refuse a reward, never to merge. */
const samePerson = (a: string, b: string) =>
  `(${a}.id = ${b}.id OR COALESCE(${a}.merged_into, ${a}.id) = COALESCE(${b}.merged_into, ${b}.id) OR (length(${phoneKey(a)}) >= 8 AND ${phoneKey(a)} = ${phoneKey(b)}) OR (${a}.email <> '' AND lower(${a}.email) = lower(${b}.email)))`;

async function offer(ctx: Ctx, v: VisitRow) {
  const [on, s] = await Promise.all([featureOn(ctx, v.branch_id, 'stored_value'), outreachSettings(ctx, v.branch_id)]);
  return { enabled: on && s.referral_reward > 0, reward: s.referral_reward, minSale: s.referral_min_sale, perYear: s.referral_per_year };
}

/** Guests start a new record with each booking, so an earlier visit is also looked for under the same phone or email. */
const beenBefore = (clientId: string) =>
  compose(
    `EXISTS (SELECT 1 FROM clients me JOIN clients c ON ${samePerson('me', 'c')} JOIN visits v ON v.client_id = c.id AND v.state = 'completed' WHERE me.id = `,
    sql`${clientId})`,
  );

export function referralRoutes(app: App): void {
  read(app, {
    path: '/v1/visits/:id/referral',
    tag: 'referrals',
    summary: 'The client’s own referral code, or whether they can enter a friend’s',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const o = await offer(ctx, v);
      if (!v.client_id || !o.enabled) return { enabled: false, reward: 0, minSale: 0, code: null, canShare: false, canEnter: false, entered: null, friends: 0 };
      // Only this record is looked at. Matching a phone number here would tell a stranger who is a client.
      const row = await ctx.db.one<{ code: string | null; done: number; entered: string | null; friends: number }>(
        sql`SELECT (SELECT code FROM referral_codes WHERE client_id = ${v.client_id}) AS code, EXISTS (SELECT 1 FROM visits WHERE client_id = ${v.client_id} AND state = 'completed') AS done,
            (SELECT state FROM referrals WHERE referred_id = ${v.client_id}) AS entered, (SELECT COUNT(*) FROM referrals WHERE referrer_id = ${v.client_id} AND state = 'rewarded') AS friends`,
      );
      return {
        enabled: true,
        reward: o.reward,
        minSale: o.minSale,
        code: row?.code ?? null,
        canShare: row?.done === 1,
        canEnter: !row?.entered && !row?.done && ['confirmed', 'arrived', 'in_service'].includes(v.state),
        entered: row?.entered ?? null,
        friends: row?.friends ?? 0,
      };
    },
  });

  write(app, {
    path: '/v1/visits/:id/referral/code',
    tag: 'referrals',
    summary: 'Create a referral code after a first completed visit',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const clientId = v.client_id ?? '';
      if (!(await offer(ctx, v)).enabled) throw conflict('referral_off');
      const old = await ctx.db.one<{ code: string }>(sql`SELECT code FROM referral_codes WHERE client_id = ${clientId}`);
      const code = old?.code ?? randomCode(8);
      return {
        body: { code },
        write: old
          ? []
          : [
              guard('visit_not_completed', sql`EXISTS (SELECT 1 FROM visits WHERE client_id = ${clientId} AND state = 'completed')`),
              sql`INSERT INTO referral_codes (client_id, code) VALUES (${clientId}, ${code})`,
            ],
        audit: { action: 'referral.code', target: clientId, branchId: v.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/visits/:id/referral',
    tag: 'referrals',
    summary: 'Enter a friend’s code before a first visit. The friend is rewarded after that visit is done and paid',
    access: 'guest',
    params: visitParams,
    body: () =>
      obj({
        code: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{6,12}$/),
      }),
    handler: async (ctx, { params, body }) => {
      await throttle(ctx, 'referral', ctx.ip, 20, 3600);
      const v = await clientVisit(ctx, params.id);
      if (!v.client_id || !['confirmed', 'arrived', 'in_service'].includes(v.state)) throw conflict('referral_not_new');
      if (!(await offer(ctx, v)).enabled) throw conflict('referral_off');
      const referrer = await ctx.db.one<{ id: string; same: number }>(
        compose(
          `SELECT COALESCE(c.merged_into, c.id) AS id, ${samePerson('c', 'me')} AS same FROM referral_codes r JOIN clients c ON c.id = r.client_id JOIN clients me ON me.id = `,
          sql`${v.client_id} WHERE r.code = ${body.code} COLLATE NOCASE AND c.anonymized_at IS NULL`,
        ),
      );
      if (!referrer) throw new ApiError(404, 'referral_unknown');
      if (referrer.same) throw conflict('referral_self');
      return {
        status: 201,
        body: { state: 'pending' },
        write: [
          guard('referral_used', sql`NOT EXISTS (SELECT 1 FROM referrals WHERE referred_id = ${v.client_id})`),
          guard('referral_not_new', compose('NOT ', beenBefore(v.client_id))),
          sql`INSERT INTO referrals (id, referrer_id, referred_id, visit_id, branch_id, created_at) VALUES (${newId('ref')}, ${referrer.id}, ${v.client_id}, ${v.id}, ${v.branch_id}, ${ctx.now})`,
        ],
        audit: { action: 'referral.enter', target: v.client_id, branchId: v.branch_id },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/referrals',
    tag: 'referrals',
    summary: 'Referrals at an outlet and why some earned nothing',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const found = await ctx.db.all(sql`
          SELECT r.id, r.state, r.reason, r.created_at AS at, r.decided_at AS decidedAt, a.id AS referrerId, a.name AS referrer, b.id AS referredId, b.name AS referred,
            (SELECT SUM(amount) FROM credit_entries e WHERE e.account_id = r.credit_account_id AND e.amount > 0 AND e.source LIKE 'referral:%') AS reward
          FROM referrals r JOIN clients a ON a.id = r.referrer_id JOIN clients b ON b.id = r.referred_id
          WHERE r.branch_id = ${params.branchId} ORDER BY r.created_at DESC, r.id DESC LIMIT ${query.shown + 1}`);
      const { rows: items, more } = cut(found, query.shown);
      return { items, more };
    },
  });
}

interface Pending {
  id: string;
  referrer_id: string;
  user_id: string | null;
  branch_id: string;
  same: number;
  gone: number;
  rewarded: number;
  invoice_id: string | null;
  earned: number;
}

/** Runs after completion and after payment, whichever comes last. */
async function settle(ctx: Ctx, clientId: string): Promise<Delivery> {
  const r = await ctx.db.one<Pending>(
    compose(
      `SELECT r.id, r.referrer_id, a.user_id, r.branch_id, ${samePerson('a', 'b')} AS same, a.anonymized_at IS NOT NULL AS gone, `,
      sql`(SELECT COUNT(*) FROM referrals x WHERE x.referrer_id = r.referrer_id AND x.state = 'rewarded' AND x.decided_at > ${ctx.now - 365 * DAY}) AS rewarded,
        i.id AS invoice_id, COALESCE(i.earned - (SELECT COALESCE(SUM(earned),0) FROM refunds f WHERE f.invoice_id = i.id AND f.state <> 'failed'),0) AS earned
      FROM referrals r JOIN clients a ON a.id = r.referrer_id JOIN clients b ON b.id = r.referred_id
        LEFT JOIN visits v ON v.client_id = r.referred_id AND v.state = 'completed' AND v.source <> 'corrective' LEFT JOIN invoices i ON i.visit_id = v.id AND i.state = 'settled' AND i.written_off = 0
      WHERE r.referred_id = ${clientId} AND r.state = 'pending' ORDER BY earned DESC LIMIT 1`,
    ),
  );
  if (!r) return { suppress: 'no_referral' };
  const reject = (reason: string): Delivery => ({
    write: [sql`UPDATE referrals SET state = 'rejected', reason = ${reason}, decided_at = ${ctx.now} WHERE id = ${r.id} AND state = 'pending'`],
  });
  if (r.same) return reject('same_person');
  if (r.gone) return reject('referrer_gone');
  const [s, on, b] = await Promise.all([outreachSettings(ctx, r.branch_id), featureOn(ctx, r.branch_id, 'stored_value'), getBranch(ctx, r.branch_id)]);
  if (!on || s.referral_reward <= 0) return { suppress: 'referral_off' };
  if (!r.invoice_id || r.earned <= 0 || r.earned < s.referral_min_sale) return { suppress: 'not_eligible_yet' };
  if (r.rewarded >= s.referral_per_year) return reject('yearly_limit');
  const expiresAt = ctx.now + 365 * DAY;
  const credit = creditWrites(ctx, {
    branchId: b.id,
    clientId: r.referrer_id,
    kind: 'referral',
    amount: s.referral_reward,
    source: `referral:${r.id}`,
    date: toLocal(ctx.now, b.time_zone).date,
    memo: 'referral reward',
    expiresAt,
  });
  return {
    write: [
      guard('already_done', sql`(SELECT state FROM referrals WHERE id = ${r.id}) = 'pending'`),
      ...credit.write,
      ...(await tellCredit(ctx, r.referrer_id, { accountId: credit.accountId, branchId: b.id, amount: s.referral_reward, expiresAt, byHand: !r.user_id })),
      sql`UPDATE referrals SET state = 'rewarded', decided_at = ${ctx.now}, credit_account_id = ${credit.accountId}, invoice_id = ${r.invoice_id} WHERE id = ${r.id}`,
    ],
  };
}

const clientOf = async (ctx: Ctx, visitId: unknown) =>
  (await ctx.db.one<{ client_id: string | null }>(sql`SELECT client_id FROM visits WHERE id = ${String(visitId ?? '')}`))?.client_id ?? '';
onEvent('visit.completed', async (ctx, event) => settle(ctx, await clientOf(ctx, event.payload.visitId)));
onEvent('invoice.paid', async (ctx, event) => settle(ctx, await clientOf(ctx, event.payload.visitId)));

/** A sale that was given back earns nobody a reward. Credit already spent is not reclaimed. */
onEvent('refund.settled', async (ctx, event) => {
  const invoiceId = String(event.payload.invoiceId ?? '');
  const r = await ctx.db.one<{ id: string; branch_id: string; credit_account_id: string; time_zone: string; left: number; reward: number }>(sql`
    SELECT r.id, r.branch_id, r.credit_account_id, b.time_zone, i.earned - (SELECT COALESCE(SUM(earned),0) FROM refunds f WHERE f.invoice_id = i.id AND f.state = 'succeeded') AS left,
      (SELECT COALESCE(SUM(amount),0) FROM credit_entries e WHERE e.account_id = r.credit_account_id AND e.source = 'referral:' || r.id) AS reward
    FROM referrals r JOIN invoices i ON i.id = r.invoice_id JOIN branches b ON b.id = r.branch_id WHERE r.invoice_id = ${invoiceId} AND r.state = 'rewarded'`);
  if (!r) return { suppress: 'no_referral' };
  const s = await outreachSettings(ctx, r.branch_id);
  if (r.left > 0 && r.left >= s.referral_min_sale) return { suppress: 'still_eligible' };
  return {
    write: [
      guard('already_done', sql`(SELECT state FROM referrals WHERE id = ${r.id}) = 'rewarded'`),
      sql`UPDATE referrals SET state = 'rejected', reason = 'refunded', decided_at = ${ctx.now} WHERE id = ${r.id}`,
      ...(await takeBack(ctx, {
        accountId: r.credit_account_id,
        branchId: r.branch_id,
        amount: r.reward,
        source: `refund:${invoiceId}`,
        date: toLocal(ctx.now, r.time_zone).date,
        memo: 'referral reversed',
      })),
    ],
  };
});
