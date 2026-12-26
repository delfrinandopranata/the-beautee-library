import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { invalid, notFound } from '../../core/errors.ts';
import { every } from '../../core/jobs.ts';
import { type App, cut, id, instant, lazy, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { featureOn } from '../branches.ts';
import { outreachSettings } from './outreach.ts';
import { livePromotion } from './promotions.ts';
import { compose, DAY, marketingOk } from './shared.ts';

const at = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const days = lazy(() => z.number().int().min(1).max(1095).nullable().default(null));
/** The only questions a segment can ask. Anything else is refused. */
const segment = lazy(() =>
  obj({
    seenWithin: days(),
    notSeenFor: days(),
    minVisits: z.number().int().min(1).max(100).default(1),
    serviceId: id.nullable().default(null),
    tag: text(40).default(''),
  }),
);
type Segment = z.output<ReturnType<typeof segment>>;
const content = lazy(() =>
  obj({
    kind: z.enum(['rebooking', 'missed_visit', 'offer']),
    name: required(80),
    messageId: required(400),
    messageEn: required(400),
    promotionId: id.nullable().default(null),
    segment: segment(),
    minGapDays: z.number().int().min(1).max(365).default(30),
    sendAt: instant.nullable().default(null),
  }),
);
type Content = z.output<ReturnType<typeof content>>;

/** A visit booked within this time after the message counts as following it. It does not prove the cause. */
export const ATTRIBUTION_DAYS = 14;
const FILL = 200;

/** Clients of the outlet that fit the segment, before consent is applied. */
function fits(branchId: string, s: Segment, kind: string, now: number): Statement {
  return sql`c.merged_into IS NULL AND c.anonymized_at IS NULL
    AND (SELECT COUNT(*) FROM visits v WHERE v.branch_id = ${branchId} AND v.state = 'completed' AND v.client_id = c.id) >= CASE WHEN ${kind} = 'missed_visit' THEN 0 ELSE ${s.minVisits} END
    AND (${kind} <> 'missed_visit' OR EXISTS (SELECT 1 FROM visits v WHERE v.client_id = c.id AND v.branch_id = ${branchId} AND v.state = 'no_show' AND v.starts > ${now - 90 * DAY}))
    AND (${s.seenWithin} IS NULL OR EXISTS (SELECT 1 FROM visits v WHERE v.branch_id = ${branchId} AND v.state = 'completed' AND v.client_id = c.id AND v.completed_at > ${now - (s.seenWithin ?? 0) * DAY}))
    AND (${s.notSeenFor} IS NULL OR NOT EXISTS (SELECT 1 FROM visits v WHERE v.branch_id = ${branchId} AND v.state = 'completed' AND v.client_id = c.id AND v.completed_at > ${now - (s.notSeenFor ?? 0) * DAY}))
    AND (${s.serviceId} IS NULL OR EXISTS (SELECT 1 FROM visits v JOIN visit_items i ON i.visit_id = v.id WHERE v.branch_id = ${branchId} AND v.state = 'completed' AND v.client_id = c.id AND i.service_id = ${s.serviceId}))
    AND (${s.tag} = '' OR EXISTS (SELECT 1 FROM client_tags t WHERE t.client_id = c.id AND t.tag = ${s.tag}))
    AND (${kind} = 'offer' OR NOT EXISTS (SELECT 1 FROM visits v WHERE v.client_id = c.id AND v.starts > ${now} AND v.state = 'confirmed'))`;
}

async function audience(ctx: Ctx, branchId: string, c: Pick<Content, 'segment' | 'kind' | 'minGapDays'>) {
  // The same spacing and the same reasons as at the moment of sending.
  const gap = Math.max(c.minGapDays, (await outreachSettings(ctx, branchId)).gap_days);
  const row = await ctx.db.one<{ matching: number; agreed: number; complaint: number; recent: number; account: number; unreachable: number }>(
    compose(
      `SELECT COUNT(*) AS matching, COALESCE(SUM(ok),0) AS agreed, COALESCE(SUM(ok AND complaint),0) AS complaint, COALESCE(SUM(ok AND NOT complaint AND recent),0) AS recent,
        COALESCE(SUM(ok AND NOT complaint AND NOT recent AND account),0) AS account, COALESCE(SUM(ok AND NOT complaint AND NOT recent AND NOT account AND NOT reach),0) AS unreachable FROM (SELECT `,
      marketingOk('c.id'),
      sql` AS ok, c.user_id IS NOT NULL AS account, (c.contact NOT IN ('none','inbox') AND (c.phone <> '' OR c.email <> '')) AS reach,
        EXISTS (SELECT 1 FROM cases k WHERE k.client_id = c.id AND k.state <> 'resolved') AS complaint,
        EXISTS (SELECT 1 FROM outreach o WHERE o.client_id = c.id AND o.state IN ('sent','ready') AND COALESCE(o.sent_at, o.ready_at) > ${ctx.now - gap * DAY}) AS recent
        FROM clients c WHERE `,
      fits(branchId, c.segment, c.kind, ctx.now),
      ' LIMIT 5000)',
    ),
  );
  const r = row ?? { matching: 0, agreed: 0, complaint: 0, recent: 0, account: 0, unreachable: 0 };
  const willReceive = r.agreed - r.complaint - r.recent - r.unreachable;
  return {
    matching: r.matching,
    notAgreed: r.matching - r.agreed,
    complaint: r.complaint,
    recent: r.recent,
    unreachable: r.unreachable,
    inApp: r.account,
    byHand: willReceive - r.account,
    willReceive,
  };
}

const columns = (branchId: string, c: Content) => ({
  branch_id: branchId,
  kind: c.kind,
  name: c.name,
  message_id: c.messageId,
  message_en: c.messageEn,
  promotion_id: c.promotionId,
  segment: JSON.stringify(c.segment),
  min_gap_days: c.minGapDays,
  send_at: c.sendAt,
});

export function campaignRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/campaigns',
    tag: 'marketing',
    summary: 'Campaigns with what was sent, held back and booked afterwards',
    access: 'staff',
    params: at,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const [found, counts, booked] = (await ctx.db.many([
        sql`SELECT c.id, c.kind, c.name, c.message_id AS messageId, c.message_en AS messageEn, c.promotion_id AS promotionId, p.code, c.segment, c.min_gap_days AS minGapDays, c.send_at AS sendAt,
              c.state, c.version, c.approved_at AS approvedAt, u.name AS approvedBy, c.created_at AS createdAt
            FROM campaigns c LEFT JOIN promotions p ON p.id = c.promotion_id LEFT JOIN users u ON 'staff:' || u.id = c.approved_by
            WHERE c.branch_id = ${params.branchId} ORDER BY c.created_at DESC, c.id DESC LIMIT ${query.shown + 1}`,
        sql`SELECT o.campaign_id AS id, o.state, o.reason, COUNT(*) AS n FROM outreach o JOIN (SELECT id FROM campaigns WHERE branch_id = ${params.branchId} ORDER BY created_at DESC, id DESC LIMIT ${query.shown}) c ON c.id = o.campaign_id
            GROUP BY o.campaign_id, o.state, o.reason`,
        sql`SELECT o.campaign_id AS id, COUNT(DISTINCT o.client_id) AS n FROM outreach o JOIN (SELECT id FROM campaigns WHERE branch_id = ${params.branchId} ORDER BY created_at DESC, id DESC LIMIT ${query.shown}) c ON c.id = o.campaign_id
              JOIN visits v ON v.client_id = o.client_id AND v.branch_id = o.branch_id AND v.created_at > o.sent_at AND v.created_at <= o.sent_at + ${ATTRIBUTION_DAYS * DAY} AND v.state IN ('confirmed','arrived','in_service','completed')
            WHERE o.state = 'sent' GROUP BY o.campaign_id`,
      ])) as [({ id: string; segment: string } & Record<string, unknown>)[], { id: string; state: string; reason: string; n: number }[], { id: string; n: number }[]];
      const { rows, more } = cut(found, query.shown);
      return {
        attributionDays: ATTRIBUTION_DAYS,
        more,
        items: rows.map((r) => {
          const mine = counts.filter((c) => c.id === r.id);
          const sum = (s: string) => mine.filter((c) => c.state === s).reduce((a, c) => a + c.n, 0);
          return {
            ...r,
            segment: json<Segment | null>(r.segment, null),
            sent: sum('sent'),
            ready: sum('ready'),
            waiting: sum('waiting'),
            stopped: mine.filter((c) => c.state === 'stopped').map((c) => ({ reason: c.reason, n: c.n })),
            booked: booked.find((x) => x.id === r.id)?.n ?? 0,
          };
        }),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/campaigns/audience',
    post: true,
    tag: 'marketing',
    summary: 'How many clients a campaign would reach, and why others are left out',
    access: 'staff',
    params: at,
    body: () => obj({ kind: content().shape.kind, segment: segment(), minGapDays: content().shape.minGapDays }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      return audience(ctx, params.branchId, body);
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/campaigns',
    tag: 'marketing',
    summary: 'Prepare a campaign. Nothing is sent before it is approved',
    access: 'staff',
    params: at,
    body: content,
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      if (body.promotionId) await livePromotion(ctx, params.branchId, body.promotionId);
      const campaignId = newId('cmp');
      return {
        status: 201,
        body: { id: campaignId, version: 1 },
        write: [insert('campaigns', { id: campaignId, ...columns(params.branchId, body), created_by: ctx.actor.id, created_at: ctx.now })],
        audit: { action: 'campaign.create', target: campaignId, branchId: params.branchId, detail: { kind: body.kind } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/campaigns/:id',
    method: 'put',
    tag: 'marketing',
    summary: 'Change a campaign that is not approved yet',
    access: 'staff',
    params: one,
    body: () => content().extend({ version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      if (body.promotionId) await livePromotion(ctx, params.branchId, body.promotionId);
      const c = columns(params.branchId, body);
      return {
        body: { version: body.version + 1 },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM campaigns WHERE id = ${params.id} AND branch_id = ${params.branchId})`),
          guard('invalid_transition', sql`(SELECT state FROM campaigns WHERE id = ${params.id}) = 'draft'`),
          guard('stale_version', sql`(SELECT version FROM campaigns WHERE id = ${params.id}) = ${body.version}`),
          sql`UPDATE campaigns SET kind = ${c.kind}, name = ${c.name}, message_id = ${c.message_id}, message_en = ${c.message_en}, promotion_id = ${c.promotion_id}, segment = ${c.segment},
              min_gap_days = ${c.min_gap_days}, send_at = ${c.send_at}, version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'campaign.update', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/campaigns/:id/approve',
    tag: 'marketing',
    summary: 'Approve a campaign after seeing its audience. It then goes out at its time, outside quiet hours',
    access: 'staff',
    params: one,
    body: () => obj({ version, seenAudience: z.number().int().min(0) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const c = await ctx.db.one<{ segment: string; kind: Content['kind']; min_gap_days: number; send_at: number | null; promotion_id: string | null }>(
        sql`SELECT segment, kind, min_gap_days, send_at, promotion_id FROM campaigns WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!c) throw notFound();
      if (!(await featureOn(ctx, params.branchId, 'marketing'))) throw invalid('marketing_off');
      if (c.promotion_id) await livePromotion(ctx, params.branchId, c.promotion_id);
      const size = await audience(ctx, params.branchId, { segment: json(c.segment, segment().parse({})), kind: c.kind, minGapDays: c.min_gap_days });
      if (size.willReceive === 0) throw invalid('audience_empty');
      // The approver decides on a number. When the group has grown a lot since, they look again.
      if (size.willReceive > body.seenAudience * 1.1 + 5) throw invalid('audience_changed', { willReceive: size.willReceive });
      return {
        body: { state: 'scheduled', version: body.version + 1 },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM campaigns WHERE id = ${params.id}) = 'draft'`),
          guard('stale_version', sql`(SELECT version FROM campaigns WHERE id = ${params.id}) = ${body.version}`),
          sql`UPDATE campaigns SET state = 'scheduled', approved_by = ${ctx.actor.id}, approved_at = ${ctx.now}, send_at = MAX(COALESCE(send_at, 0), ${ctx.now}), version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'campaign.approve', target: params.id, branchId: params.branchId, detail: { audience: size.willReceive } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/campaigns/:id/stop',
    tag: 'marketing',
    summary: 'Stop a campaign. Messages that have not gone out are dropped',
    access: 'staff',
    params: one,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      return {
        body: { state: 'stopped', version: body.version + 1 },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM campaigns WHERE id = ${params.id} AND branch_id = ${params.branchId})`),
          guard('invalid_transition', sql`(SELECT state FROM campaigns WHERE id = ${params.id}) IN ('draft','scheduled','sending')`),
          guard('stale_version', sql`(SELECT version FROM campaigns WHERE id = ${params.id}) = ${body.version}`),
          sql`UPDATE campaigns SET state = 'stopped', version = version + 1 WHERE id = ${params.id}`,
          sql`UPDATE outreach SET state = 'stopped', reason = 'switched_off' WHERE campaign_id = ${params.id} AND state IN ('waiting','ready')`,
        ],
        audit: { action: 'campaign.stop', target: params.id, branchId: params.branchId },
      };
    },
  });
}

/** Fill due campaigns a slice at a time from the people who agree at that moment, then close finished ones. */
export async function fillCampaigns(ctx: Ctx): Promise<void> {
  const c = await ctx.db.one<{ id: string; branch_id: string; kind: Content['kind']; segment: string; min_gap_days: number }>(
    sql`SELECT id, branch_id, kind, segment, min_gap_days FROM campaigns WHERE state = 'scheduled' AND send_at <= ${ctx.now} ORDER BY send_at LIMIT 1`,
  );
  if (c) {
    const s = json<Segment>(c.segment, segment().parse({}));
    const take = compose(
      sql`FROM clients c WHERE NOT EXISTS (SELECT 1 FROM outreach o WHERE o.dedupe = ${`campaign:${c.id}:`} || c.id) AND `,
      marketingOk('c.id'),
      ' AND ',
      fits(c.branch_id, s, c.kind, ctx.now),
    );
    await ctx.db.write([
      compose(
        sql`INSERT INTO outreach (id, branch_id, client_id, kind, campaign_id, dedupe, due_at, created_at)
          SELECT 'otr_' || lower(hex(randomblob(16))), ${c.branch_id}, c.id, 'campaign', ${c.id}, ${`campaign:${c.id}:`} || c.id, ${ctx.now}, ${ctx.now} `,
        take,
        sql` LIMIT ${FILL}`,
      ),
      compose(sql`UPDATE campaigns SET state = 'sending' WHERE id = ${c.id} AND state = 'scheduled' AND NOT EXISTS (SELECT 1 `, take, ')'),
    ]);
  }
  await ctx.db.write([
    sql`UPDATE campaigns SET state = 'done' WHERE state = 'sending' AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.campaign_id = campaigns.id AND o.state = 'waiting')`,
  ]);
}
every('campaigns.fill', false, fillCampaigns);
