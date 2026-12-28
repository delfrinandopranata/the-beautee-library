import * as z from 'zod';
import { auditStatements, type Command } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, cut, id, lazy, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { branchClient, compose, DAY, live, seenAt } from '../crm/shared.ts';
import { settled } from '../notices.ts';
import { tellClient } from '../reminders.ts';
import { ANSWER_DAYS, askedKey, KINDS, requestWrites } from './center.ts';
import { erasable, eraseMentions, eraseWrites } from './erase.ts';
import { exportOf } from './export.ts';

const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const HOW = ['document', 'signed_in', 'call_back'] as const;
const HOLDS = ['dispute', 'payment', 'authority', 'safety'] as const;
/** Reads of private details and changes to privacy that an owner can look back on. */
export const SENSITIVE = [
  'client.view',
  'care.read_history',
  'care.read_intake',
  'care.list_photos',
  'care.open_photo',
  'care.grant',
  'care.revoke',
  'photo.remove',
  'report.export',
  'export.csv',
  'client.merge',
  'privacy.export',
  'privacy.verify',
  'privacy.decline',
  'privacy.complete',
  'privacy.erase',
  'privacy.hold',
  'privacy.hold_release',
] as const;

interface RequestRow {
  id: string;
  client_id: string;
  kind: (typeof KINDS)[number];
  detail: string;
  state: 'open' | 'verified' | 'done' | 'declined';
  due_at: number;
  outcome: string;
  created_at: number;
  done_at: number | null;
  verified_at: number | null;
  verified_how: string;
  assignee_id: string | null;
  version: number;
  client: string;
  user_id: string | null;
  anonymized_at: number | null;
  assignee: string | null;
  verifier: string | null;
}

const requests = (branchId: string) =>
  compose(
    `SELECT q.*, c.name AS client, c.user_id, c.anonymized_at, a.name AS assignee, w.name AS verifier FROM privacy_requests q JOIN clients c ON c.id = q.client_id
      LEFT JOIN users a ON a.id = q.assignee_id LEFT JOIN users w ON w.id = q.verified_by WHERE (`,
    sql`q.branch_id = ${branchId} OR `,
    seenAt('q.client_id', branchId),
    ')',
  );
const listed = (q: RequestRow) => ({
  id: q.id,
  clientId: q.client_id,
  client: q.client,
  kind: q.kind,
  detail: q.detail,
  state: q.state,
  dueAt: q.due_at,
  createdAt: q.created_at,
  doneAt: q.done_at,
  outcome: q.outcome,
  verifiedAt: q.verified_at,
  verifiedHow: q.verified_how,
  verifier: q.verifier,
  assigneeId: q.assignee_id,
  assignee: q.assignee,
  version: q.version,
});

async function getRequest(ctx: Ctx, branchId: string, requestId: string): Promise<RequestRow> {
  const row = await ctx.db.one<RequestRow>(compose(requests(branchId), sql` AND q.id = ${requestId}`));
  if (!row) throw notFound();
  return row;
}
const current = (q: RequestRow, v: number, states: string) =>
  guard('stale_version', compose(sql`(SELECT version FROM privacy_requests WHERE id = ${q.id} AND state IN `, states, sql`) = ${v}`));

/** The client hears that there is an answer. What it says stays with the request, since a message can be read by others. */
const answered = async (ctx: Ctx, q: RequestRow, branchId: string) => [
  settled(ctx, askedKey(q.id)),
  ...(await tellClient(ctx, q.client_id, { kind: 'privacy_answered', key: `${askedKey(q.id)}:answer`, branchId, byHand: true })),
];

export function privacyDeskRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/privacy/requests',
    tag: 'privacy',
    summary: 'Requests about personal data, the most urgent first',
    access: 'staff',
    params: branch,
    query: () => z.object({ show: z.enum(['open', 'closed']).default('open'), shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'privacy.manage', params.branchId);
      const found = await ctx.db.all<RequestRow>(
        compose(
          requests(params.branchId),
          query.show === 'open' ? " AND q.state IN ('open','verified') ORDER BY q.due_at" : " AND q.state IN ('done','declined') ORDER BY q.done_at DESC",
          sql` LIMIT ${query.shown + 1}`,
        ),
      );
      const { rows, more } = cut(found, query.shown);
      return { asOf: ctx.now, answerDays: ANSWER_DAYS, more, items: rows.map(listed) };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id',
    tag: 'privacy',
    summary: 'One request, with what stands in the way of deleting and what stays',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      const [effect, holds] = await Promise.all([
        q.kind === 'deletion' && !q.anonymized_at ? erasable(ctx, q.client_id) : null,
        ctx.db.all<{ id: string; reason: string; note: string; at: number }>(
          sql`SELECT id, reason, note, at FROM legal_holds WHERE client_id = ${q.client_id} AND released_at IS NULL ORDER BY at`,
        ),
      ]);
      return { ...listed(q), account: q.user_id !== null, effect, holds };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/privacy-requests',
    tag: 'privacy',
    summary: 'Write down a request a client made at the desk',
    access: 'staff',
    params: one,
    body: () => obj({ kind: z.enum(KINDS), detail: text(1000) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const requestId = newId('prq');
      return {
        status: 201,
        body: { id: requestId, dueAt: ctx.now + ANSWER_DAYS * DAY },
        write: await requestWrites(ctx, requestId, c.id, body.kind, body.detail, params.branchId),
        audit: { action: 'privacy.request', target: c.id, branchId: params.branchId, detail: { kind: body.kind, request: requestId } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id/verify',
    tag: 'privacy',
    summary: 'Record how the person’s identity was checked. No copy of a document is kept',
    access: 'staff',
    params: one,
    body: () => obj({ how: z.enum(HOW), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      if (body.how === 'signed_in' && !q.user_id) throw conflict('no_account');
      return {
        body: { id: q.id, state: 'verified', version: body.version + 1 },
        write: [
          current(q, body.version, "('open')"),
          sql`UPDATE privacy_requests SET state = 'verified', verified_by = ${actor.userId}, verified_at = ${ctx.now}, verified_how = ${body.how}, assignee_id = COALESCE(assignee_id, ${actor.userId}), version = version + 1 WHERE id = ${q.id}`,
        ],
        audit: { action: 'privacy.verify', target: q.client_id, branchId: params.branchId, detail: { request: q.id, how: body.how } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id/assign',
    tag: 'privacy',
    summary: 'Take a request on, or hand it back to the queue',
    access: 'staff',
    params: one,
    body: () => obj({ mine: z.boolean(), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      return {
        body: { id: q.id, version: body.version + 1 },
        write: [
          current(q, body.version, "('open','verified')"),
          sql`UPDATE privacy_requests SET assignee_id = ${body.mine ? actor.userId : null}, version = version + 1 WHERE id = ${q.id}`,
        ],
        audit: { action: 'privacy.assign', target: q.client_id, branchId: params.branchId, detail: { request: q.id } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id/export',
    tag: 'privacy',
    summary: 'The client’s data to hand over, once identity was checked',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      if (q.kind !== 'access' || q.state === 'open' || q.state === 'declined') throw conflict('identity_unchecked');
      if (q.anonymized_at) throw conflict('client_anonymized');
      const data = await exportOf(ctx, q.client_id);
      await ctx.db.write(auditStatements(ctx, [{ action: 'privacy.export', target: q.client_id, branchId: params.branchId, detail: { request: q.id } }]));
      return data;
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id/decline',
    tag: 'privacy',
    summary: 'Decline a request with a reason the client can read',
    access: 'staff',
    params: one,
    body: () => obj({ reason: required(500).pipe(z.string().min(5)), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      return {
        body: { id: q.id, state: 'declined' },
        write: [
          current(q, body.version, "('open','verified')"),
          sql`UPDATE privacy_requests SET state = 'declined', outcome = ${body.reason}, done_at = ${ctx.now}, version = version + 1 WHERE id = ${q.id}`,
          ...(await answered(ctx, q, params.branchId)),
        ],
        audit: { action: 'privacy.decline', target: q.client_id, branchId: params.branchId, detail: { request: q.id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/privacy/requests/:id/complete',
    tag: 'privacy',
    summary: 'Finish a request. A deletion takes the person out of the records and keeps the bills',
    access: 'staff',
    params: one,
    body: () => obj({ outcome: text(500), forfeits: z.boolean().default(false), version }),
    handler: async (ctx, { params, body }): Promise<Command> => {
      need(ctx, 'privacy.manage', params.branchId);
      const q = await getRequest(ctx, params.branchId, params.id);
      if (q.state === 'open') throw conflict('identity_unchecked');
      const done = [
        current(q, body.version, "('verified')"),
        sql`UPDATE privacy_requests SET state = 'done', outcome = ${body.outcome}, done_at = ${ctx.now}, version = version + 1 WHERE id = ${q.id}`,
      ];
      const audit = { target: q.client_id, branchId: params.branchId, detail: { request: q.id, kind: q.kind } };
      if (q.kind !== 'deletion')
        return { body: { id: q.id, state: 'done' }, write: [...done, ...(await answered(ctx, q, params.branchId))], audit: { action: 'privacy.complete', ...audit } };
      const effect = await erasable(ctx, q.client_id);
      if (effect.blockers.length) throw conflict(effect.blockers.some((b) => b.kind === 'holds') ? 'legal_hold' : 'erase_blocked', { blockers: effect.blockers });
      const left = effect.remaining;
      if ((left.credit > 0 || left.packages > 0 || left.memberships > 0) && !body.forfeits) throw conflict('erase_forfeits', { ...left });
      const mentions = await eraseMentions(ctx, q.client_id);
      const erase = eraseWrites(ctx, q.client_id, q.user_id);
      return {
        body: { id: q.id, state: 'done' },
        write: [...done, settled(ctx, askedKey(q.id)), ...mentions, ...erase.write],
        events: erase.events,
        audit: { action: 'privacy.erase', ...audit },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/clients/:id/legal-holds',
    tag: 'privacy',
    summary: 'Keep a client’s records for a stated reason. Nothing is deleted while a hold is open',
    access: 'staff',
    params: one,
    body: () => obj({ reason: z.enum(HOLDS), note: required(500).pipe(z.string().min(5)) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'privacy.manage', params.branchId);
      const c = live(await branchClient(ctx, params.branchId, params.id));
      const holdId = newId('hld');
      return {
        status: 201,
        body: { id: holdId },
        write: [insert('legal_holds', { id: holdId, client_id: c.id, reason: body.reason, note: body.note, actor: actor.id, at: ctx.now })],
        audit: { action: 'privacy.hold', target: c.id, branchId: params.branchId, detail: { reason: body.reason, hold: holdId } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/legal-holds/:id/release',
    tag: 'privacy',
    summary: 'End a hold',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'privacy.manage', params.branchId);
      const hold = await ctx.db.one<{ id: string; client_id: string }>(
        compose(sql`SELECT h.id, h.client_id FROM legal_holds h WHERE h.id = ${params.id} AND `, seenAt('h.client_id', params.branchId)),
      );
      if (!hold) throw notFound();
      return {
        body: { id: hold.id },
        write: [
          guard('already_done', sql`(SELECT released_at IS NULL FROM legal_holds WHERE id = ${hold.id})`),
          sql`UPDATE legal_holds SET released_at = ${ctx.now}, released_by = ${actor.id} WHERE id = ${hold.id}`,
        ],
        audit: { action: 'privacy.hold_release', target: hold.client_id, branchId: params.branchId, detail: { hold: hold.id } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/privacy/access-log',
    tag: 'privacy',
    summary: 'Who opened private details, downloaded data or changed privacy settings',
    access: 'staff',
    params: branch,
    query: () => z.object({ before: z.coerce.number().int().positive().optional() }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'audit.read', params.branchId);
      const rows = await ctx.db.all<{ id: number; at: number; action: string; actor: string | null; client: string | null; target: string; detail: string }>(sql`
        SELECT a.id, a.at, a.action, u.name AS actor, c.name AS client, a.target, a.detail FROM audit a LEFT JOIN users u ON u.id = substr(a.actor, 7) AND a.actor = 'staff:' || u.id LEFT JOIN clients c ON c.id = a.target
        WHERE a.branch_id = ${params.branchId} AND a.id < ${query.before ?? Number.MAX_SAFE_INTEGER} AND a.action IN (SELECT value FROM json_each(${JSON.stringify(SENSITIVE)})) ORDER BY a.id DESC LIMIT 51`);
      return {
        items: rows.slice(0, 50).map((r) => ({ id: r.id, at: r.at, action: r.action, actor: r.actor, client: r.client, rows: json<{ rows?: number }>(r.detail, {}).rows ?? null })),
        next: rows.length > 50 ? (rows[49]?.id ?? null) : null,
      };
    },
  });
}
