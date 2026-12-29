import * as z from 'zod';
import type { Ctx } from '../../core/context.ts';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { type App, cut, id, lazy, obj, read, required, shown, text, write } from '../../core/router.ts';
import { consentWrites } from '../booking.ts';
import { tellManagers } from '../notices.ts';
import { tellClient } from '../reminders.ts';
import { clientVisit } from '../visits.ts';
import { compose } from './shared.ts';

const visitParams = lazy(() => z.object({ id }));
export const HIDE_REASONS = ['personal_data', 'abusive', 'not_about_visit', 'client_asked'] as const;
/** Reviews can be written for this long after the visit. */
const OPEN_DAYS = 60;
/** The client is home by then, and a complaint made on the way out is already on record. */
const ASK_AFTER = 2 * 3600;

/** The newest answer about publishing this review. A general withdrawal covers every visit. */
export const publishOk = (r: string) =>
  `COALESCE((SELECT granted FROM consents k WHERE k.client_id = ${r}.client_id AND k.purpose = 'testimonial' AND (k.visit_id = ${r}.visit_id OR k.visit_id IS NULL) ORDER BY k.at DESC, k.rowid DESC LIMIT 1),0) = 1`;

interface ReviewRow {
  id: string;
  rating: number;
  body: string;
  private: number;
  display_name: string;
  state: 'pending' | 'approved' | 'hidden';
  created_at: number;
  reply: string;
  replied_at: number | null;
}

/** Withdraw from publication without touching the text the salon may still answer. */
export const unpublish = (where: 'visit_id' | 'client_id', value: string) =>
  ({ sql: `UPDATE reviews SET private = 1, state = 'pending', display_name = '' WHERE ${where} = ? AND private = 0`, args: [value] }) as const;

export function reviewRoutes(app: App): void {
  read(app, {
    path: '/v1/visits/:id/review',
    tag: 'reviews',
    summary: 'The client’s own review of a visit and whether one can be written',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const [r, decision] = await Promise.all([
        ctx.db.one<ReviewRow>(sql`SELECT id, rating, body, private, display_name, state, created_at, reply, replied_at FROM reviews WHERE visit_id = ${v.id}`),
        ctx.db.one<{ reason: string; note: string }>(
          sql`SELECT d.reason, d.note FROM review_decisions d JOIN reviews r ON r.id = d.review_id WHERE r.visit_id = ${v.id} AND r.state = 'hidden' ORDER BY d.at DESC, d.id DESC LIMIT 1`,
        ),
      ]);
      return {
        canReview: !r && v.state === 'completed' && v.client_id !== null && (v.completed_at ?? 0) > ctx.now - OPEN_DAYS * 86_400,
        review: r
          ? {
              rating: r.rating,
              body: r.body,
              public: r.private === 0,
              displayName: r.display_name,
              state: r.state,
              at: r.created_at,
              hidden: r.state === 'hidden' ? decision : null,
              reply: r.reply ? { body: r.reply, at: r.replied_at ?? r.created_at } : null,
            }
          : null,
      };
    },
  });

  write(app, {
    path: '/v1/visits/:id/review',
    tag: 'reviews',
    summary: 'Review a completed visit, privately or for the public page. One review per visit',
    access: 'guest',
    params: visitParams,
    body: () => obj({ rating: z.number().int().min(1).max(5), body: text(1500).default(''), publish: z.boolean(), displayName: text(40).default('') }),
    handler: async (ctx, { params, body }) => {
      const v = await clientVisit(ctx, params.id);
      if (v.state !== 'completed' || !v.client_id) throw conflict('visit_not_completed');
      if ((v.completed_at ?? 0) <= ctx.now - OPEN_DAYS * 86_400) throw conflict('review_closed');
      const reviewId = newId('rev');
      const caseId = newId('cas');
      return {
        status: 201,
        body: { id: reviewId, public: body.publish },
        write: [
          guard('review_exists', sql`NOT EXISTS (SELECT 1 FROM reviews WHERE visit_id = ${v.id})`),
          insert('reviews', {
            id: reviewId,
            visit_id: v.id,
            branch_id: v.branch_id,
            client_id: v.client_id,
            rating: body.rating,
            body: body.body,
            private: body.publish ? 0 : 1,
            display_name: body.publish ? body.displayName : '',
            created_at: ctx.now,
          }),
          ...(body.publish ? consentWrites(ctx, v.client_id, v.id, [{ purpose: 'testimonial', granted: true, document: 'testimonial:1' }]) : []),
          // A low rating always reaches a manager as something to put right, published or not.
          ...(body.rating <= 3
            ? [
                sql`INSERT INTO cases (id, branch_id, visit_id, client_id, summary, origin, created_by, created_at)
                    SELECT ${caseId}, ${v.branch_id}, ${v.id}, ${v.client_id}, ${body.body || `${body.rating}/5`}, 'review', ${ctx.actor.id || 'guest'}, ${ctx.now}
                    WHERE NOT EXISTS (SELECT 1 FROM cases WHERE visit_id = ${v.id} AND origin = 'review')`,
                ...(await tellManagers(ctx, { kind: 'case_new', key: `case_new:${caseId}:0`, branchId: v.branch_id, visitId: v.id, params: { caseId } })),
              ]
            : []),
        ],
        audit: { action: 'review.create', target: reviewId, branchId: v.branch_id, detail: { rating: body.rating, public: body.publish } },
      };
    },
  });

  write(app, {
    path: '/v1/visits/:id/review/withdraw',
    tag: 'reviews',
    summary: 'Take a review off the public page. The salon can still read it',
    access: 'guest',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      if (!v.client_id) throw notFound();
      return {
        body: { public: false },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM reviews WHERE visit_id = ${v.id})`),
          ...consentWrites(ctx, v.client_id, v.id, [{ purpose: 'testimonial', granted: false, document: 'testimonial:1' }]),
          { ...unpublish('visit_id', v.id), args: [v.id] },
        ],
        audit: { action: 'consent.withdraw', target: v.client_id, branchId: v.branch_id, detail: { purpose: 'testimonial' } },
      };
    },
  });

  read(app, {
    path: '/v1/reviews',
    tag: 'reviews',
    summary: 'Published reviews of an outlet, with how many are waiting or hidden and why. Private feedback is never mentioned',
    access: 'public',
    cache: 300,
    query: () => z.object({ branch: z.string().max(60), limit: z.coerce.number().int().min(1).max(MOST_PUBLIC).default(20) }),
    handler: (ctx, { query }) => publicReviews(ctx, query.branch, query.limit),
  });

  read(app, {
    path: '/v1/branches/:branchId/reviews',
    tag: 'reviews',
    summary: 'Reviews to answer, publish or hide',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => z.object({ show: z.enum(['waiting', 'published', 'hidden', 'private']).default('waiting'), shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reviews.moderate', params.branchId);
      const where = {
        waiting: "r.private = 0 AND r.state = 'pending'",
        published: "r.private = 0 AND r.state = 'approved'",
        hidden: "r.private = 0 AND r.state = 'hidden'",
        private: 'r.private = 1',
      }[query.show];
      const [found, counts] = (await ctx.db.many([
        compose(
          `SELECT r.id, r.rating, r.body, r.display_name AS displayName, r.state, r.private = 1 AS private, r.created_at AS at, v.code, v.starts, c.id AS clientId, c.name AS client,
            (SELECT group_concat(DISTINCT s.name) FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id) AS staff,
            (SELECT k.state FROM cases k WHERE k.visit_id = r.visit_id AND k.origin = 'review' LIMIT 1) AS caseState,
            (SELECT k.id FROM cases k WHERE k.visit_id = r.visit_id AND k.origin = 'review' LIMIT 1) AS caseId,
            r.reply, r.replied_at AS repliedAt, (SELECT u.name FROM users u WHERE u.id = substr(r.replied_by, 7) AND 'staff:' || u.id = r.replied_by) AS repliedBy,
            (SELECT json_object('reason', d.reason, 'note', d.note, 'at', d.at, 'by', u.name) FROM review_decisions d LEFT JOIN users u ON u.id = substr(d.actor, 7) AND d.actor = 'staff:' || u.id WHERE d.review_id = r.id ORDER BY d.at DESC, d.id DESC LIMIT 1) AS decision
          FROM reviews r JOIN visits v ON v.id = r.visit_id JOIN clients c ON c.id = r.client_id WHERE ${where} AND `,
          sql`r.branch_id = ${params.branchId} ORDER BY r.created_at `,
          query.show === 'waiting' ? '' : 'DESC',
          sql` LIMIT ${query.shown + 1}`,
        ),
        sql`SELECT private, state, COUNT(*) AS n FROM reviews WHERE branch_id = ${params.branchId} GROUP BY private, state`,
      ])) as [({ decision: string | null } & Record<string, unknown>)[], { private: number; state: string; n: number }[]];
      const n = (p: number, s?: string) => counts.filter((c) => c.private === p && (!s || c.state === s)).reduce((a, c) => a + c.n, 0);
      const { rows: items, more } = cut(found, query.shown);
      return {
        more,
        items: items.map((r) => ({ ...r, private: r.private === 1, decision: r.decision ? JSON.parse(r.decision) : null })),
        counts: { waiting: n(0, 'pending'), published: n(0, 'approved'), hidden: n(0, 'hidden'), private: n(1) },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/reviews/:id/decision',
    tag: 'reviews',
    summary: 'Publish a review, or hide its words for a stated reason. The rating still counts when words are hidden',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => z.discriminatedUnion('to', [obj({ to: z.literal('approved') }), obj({ to: z.literal('hidden'), reason: z.enum(HIDE_REASONS), note: required(300).min(5) })]),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'reviews.moderate', params.branchId);
      const mine = sql`FROM reviews r WHERE r.id = ${params.id} AND r.branch_id = ${params.branchId}`;
      return {
        body: { state: body.to },
        write: [
          guard('not_found', compose('EXISTS (SELECT 1 ', mine, ')')),
          guard('review_private', compose('EXISTS (SELECT 1 ', mine, ` AND r.private = 0 AND ${publishOk('r')})`)),
          insert('review_decisions', {
            id: newId('rvd'),
            review_id: params.id,
            state: body.to,
            reason: body.to === 'hidden' ? body.reason : '',
            note: body.to === 'hidden' ? body.note : '',
            actor: ctx.actor.id,
            at: ctx.now,
          }),
          sql`UPDATE reviews SET state = ${body.to}, moderated_by = ${ctx.actor.id} WHERE id = ${params.id}`,
        ],
        audit: { action: `review.${body.to}`, target: params.id, branchId: params.branchId, detail: body.to === 'hidden' ? { reason: body.reason } : {} },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/reviews/:id/reply',
    tag: 'reviews',
    summary: 'Answer a review. The client reads it, and so does everyone while the review is on the public page. An empty answer takes it back',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    // `seen` is the time of the answer on the screen, so two people never overwrite each other unnoticed.
    body: () => obj({ body: text(1000), seen: z.number().int().nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'reviews.moderate', params.branchId);
      const r = await ctx.db.one<{ id: string; visit_id: string; client_id: string; reply: string; user_id: string | null }>(
        sql`SELECT r.id, r.visit_id, r.client_id, r.reply, c.user_id FROM reviews r JOIN clients c ON c.id = r.client_id WHERE r.id = ${params.id} AND r.branch_id = ${params.branchId}`,
      );
      if (!r) throw notFound();
      const at = body.body ? ctx.now : null;
      // Correcting a word is not news.
      const first = body.body !== '' && r.reply === '';
      return {
        body: { reply: body.body, repliedAt: at },
        write: [
          guard('stale_version', sql`(SELECT replied_at FROM reviews WHERE id = ${r.id}) IS ${body.seen}`),
          sql`UPDATE reviews SET reply = ${body.body}, replied_at = ${at}, replied_by = ${body.body ? ctx.actor.id : null} WHERE id = ${r.id}`,
          ...(first
            ? await tellClient(ctx, r.client_id, {
                kind: 'review_answered',
                key: `review_answered:${r.id}:${ctx.now}`,
                branchId: params.branchId,
                visitId: r.visit_id,
                byHand: !r.user_id,
              })
            : []),
        ],
        audit: { action: body.body ? 'review.reply' : 'review.unreply', target: r.id, branchId: params.branchId },
      };
    },
  });
}

onEvent('visit.completed', async (ctx, event) => {
  const v = await ctx.db.one<{ id: string; branch_id: string; client_id: string | null; completed_at: number | null }>(
    sql`SELECT id, branch_id, client_id, completed_at FROM visits WHERE id = ${event.payload.visitId ?? null} AND state = 'completed'`,
  );
  if (!v?.client_id) return { suppress: 'no_client' };
  const dedupe = `visit.feedback:${v.id}`;
  return {
    write: [
      sql`INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id)
          SELECT ${newId('evt')}, 'visit.feedback', ${v.branch_id}, ${JSON.stringify({ visitId: v.id })}, ${dedupe}, ${(v.completed_at ?? ctx.now) + ASK_AFTER}, ${event.requestId}
          WHERE NOT EXISTS (SELECT 1 FROM outbox WHERE dedupe = ${dedupe})`,
    ],
  };
});

/**
 * Ask once how the visit was. This is part of the visit itself and carries no offer, so it follows the
 * client's choice for visit messages, not marketing consent. Everything is checked when it is due.
 */
onEvent('visit.feedback', async (ctx, event) => {
  const v = await ctx.db.one<{
    id: string;
    branch_id: string;
    client_id: string | null;
    completed_at: number | null;
    contact: string | null;
    reviewed: number;
    complaint: number;
    asked: number;
  }>(sql`
    SELECT v.id, v.branch_id, v.client_id, v.completed_at, c.contact, EXISTS (SELECT 1 FROM reviews r WHERE r.visit_id = v.id) AS reviewed,
      EXISTS (SELECT 1 FROM cases k WHERE k.visit_id IN (v.id, v.corrective_of) AND k.state <> 'resolved') AS complaint,
      EXISTS (SELECT 1 FROM notifications n WHERE n.client_id = v.client_id AND n.visit_id = v.id AND n.kind = 'visit_feedback') AS asked
    FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.id = ${event.payload.visitId ?? null} AND v.state = 'completed'`);
  if (!v) return { suppress: 'visit_gone' };
  if (v.asked) return { suppress: 'already_asked' };
  if (v.reviewed) return { suppress: 'review_written' };
  if (v.complaint) return { suppress: 'open_complaint' };
  if ((v.completed_at ?? 0) <= ctx.now - OPEN_DAYS * 86_400) return { suppress: 'too_late' };
  if (v.contact === 'none') return { suppress: 'client_declined' };
  // One request, in one place: the account when there is one, otherwise the desk.
  const [write] = await tellClient(ctx, v.client_id, { kind: 'visit_feedback', key: `feedback:${v.id}:${event.id}`, branchId: v.branch_id, visitId: v.id, byHand: true });
  return write ? { write: [write] } : { suppress: 'no_channel' };
});

/** The most reviews the site shows of one outlet. */
const MOST_PUBLIC = 200;
async function publicReviews(ctx: Ctx, slug: string, limit: number) {
  const b = await ctx.db.one<{ id: string; name: string; time_zone: string }>(sql`SELECT id, name, time_zone FROM branches WHERE slug = ${slug} AND status = 'open'`);
  if (!b) throw notFound();
  const [items, totals, hidden] = (await ctx.db.many([
    compose(
      `SELECT r.rating, r.body, r.display_name AS name, r.created_at AS at, r.reply,
        (SELECT json_group_array(json_object('id', i.title_id, 'en', i.title_en)) FROM visit_items i WHERE i.visit_id = r.visit_id) AS services
      FROM reviews r WHERE r.private = 0 AND r.state = 'approved' AND ${publishOk('r')} AND `,
      sql`r.branch_id = ${b.id} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit + 1}`,
    ),
    compose(`SELECT r.state, r.rating, COUNT(*) AS n FROM reviews r WHERE r.private = 0 AND ${publishOk('r')} AND `, sql`r.branch_id = ${b.id} GROUP BY r.state, r.rating`),
    compose(
      `SELECT reason, COUNT(*) AS n FROM (SELECT (SELECT d.reason FROM review_decisions d WHERE d.review_id = r.id ORDER BY d.at DESC, d.id DESC LIMIT 1) AS reason
        FROM reviews r WHERE r.private = 0 AND r.state = 'hidden' AND ${publishOk('r')} AND `,
      sql`r.branch_id = ${b.id}) GROUP BY reason`,
    ),
  ])) as [
    { rating: number; body: string; name: string; at: number; reply: string; services: string }[],
    { state: string; rating: number; n: number }[],
    { reason: string; n: number }[],
  ];
  // Hiding words never lifts the average: the rating keeps counting.
  const counted = totals.filter((t) => t.state !== 'pending');
  const n = counted.reduce((a, t) => a + t.n, 0);
  const { rows, more } = cut(items, limit);
  return {
    branch: b.name,
    timeZone: b.time_zone,
    average: n ? Math.round((counted.reduce((a, t) => a + t.rating * t.n, 0) / n) * 10) / 10 : null,
    count: n,
    ratings: [5, 4, 3, 2, 1].map((rating) => ({ rating, n: counted.filter((t) => t.rating === rating).reduce((a, t) => a + t.n, 0) })),
    waiting: totals.filter((t) => t.state === 'pending').reduce((a, t) => a + t.n, 0),
    hidden,
    more,
    items: rows.map((r) => ({ ...r, services: JSON.parse(r.services) as { id: string; en: string }[] })),
  };
}
