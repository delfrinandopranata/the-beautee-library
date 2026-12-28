import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, obj, read, required, shown, text, write } from '../../core/router.ts';
import { moveReturn } from '../crm/outreach.ts';
import { tellClient } from '../reminders.ts';
import { auditRead, careScope, careVisit, GRANTEES, stillAssigned } from './access.ts';
import { type IntakeRow, intakeView } from './intake.ts';

const KINDS = ['formula', 'outcome', 'note'] as const;
interface NoteRow {
  thread_id: string;
  number: number;
  visit_id: string;
  kind: string;
  body: string;
  reason: string;
  at: number;
  author: string | null;
  visit_at: number;
  code: string;
}

/** Notes with every earlier version. A correction adds to the list and never replaces what was written. */
async function notesOf(ctx: Ctx, clientId: string, onlyBranch: string | null, most: number) {
  // The newest threads with all their versions, so that no note comes without what it corrected.
  const found = await ctx.db.all<NoteRow>(sql`
    SELECT n.thread_id, n.number, n.visit_id, n.kind, n.body, n.reason, n.at, u.name AS author, v.starts AS visit_at, v.code
    FROM care_notes n JOIN visits v ON v.id = n.visit_id LEFT JOIN users u ON u.id = substr(n.author, 7) AND n.author = 'staff:' || u.id
    WHERE n.client_id = ${clientId} AND (${onlyBranch} IS NULL OR n.branch_id = ${onlyBranch}) 
      AND n.thread_id IN (SELECT thread_id FROM care_notes WHERE client_id = ${clientId} AND (${onlyBranch} IS NULL OR branch_id = ${onlyBranch}) GROUP BY thread_id ORDER BY MAX(at) DESC, thread_id LIMIT ${most + 1})
    ORDER BY n.at DESC, n.number DESC`);
  const threads = new Map<string, NoteRow[]>();
  for (const r of found) threads.set(r.thread_id, [...(threads.get(r.thread_id) ?? []), r]);
  const { rows, more } = cut([...threads.values()], most);
  const notes = rows.map((list) => {
    const [now, ...earlier] = list.sort((a, b) => b.number - a.number) as [NoteRow, ...NoteRow[]];
    const version = (n: NoteRow) => ({ number: n.number, body: n.body, author: n.author, at: n.at, reason: n.reason });
    return { id: now.thread_id, kind: now.kind, visitId: now.visit_id, visitAt: now.visit_at, code: now.code, ...version(now), earlier: earlier.map(version) };
  });
  return { notes, more };
}

export function historyRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/care/clients/:id/history',
    tag: 'care',
    summary: 'Formulas, notes, products used and reviewed answers of a client. Needs an assignment or a live grant, and every opening is recorded',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      const scope = await careScope(ctx, params.branchId, params.id);
      // A grant reaches the outlet it was given for. A practitioner needs the whole history to work safely.
      const only = scope.via === 'grant' ? params.branchId : null;
      await auditRead(ctx, 'care.read_history', params.id, params.branchId, { via: scope.via, ref: scope.via === 'grant' ? scope.grantId : scope.visitId });
      const [written, rest] = await Promise.all([
        notesOf(ctx, params.id, only, query.shown),
        ctx.db.many([
          sql`SELECT name FROM clients WHERE id = ${params.id}`,
          sql`SELECT v.id, v.code, v.starts, v.state, v.corrective_of AS correctiveOf, b.time_zone AS timeZone, b.name AS outlet, (SELECT group_concat(i.title_id, ', ') FROM visit_items i WHERE i.visit_id = v.id) AS titleId,
                (SELECT group_concat(i.title_en, ', ') FROM visit_items i WHERE i.visit_id = v.id) AS titleEn, (SELECT group_concat(DISTINCT s.name) FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = v.id) AS staff,
                (v.completed_at - v.started_at) / 60 AS minutes
              FROM visits v JOIN branches b ON b.id = v.branch_id WHERE v.client_id = ${params.id} AND v.state IN ('in_service','completed') AND (${only} IS NULL OR v.branch_id = ${only}) ORDER BY v.starts DESC LIMIT ${query.shown + 1}`,
          sql`SELECT c.visit_id AS visitId, p.name AS product, p.base_unit AS unit, l.code AS lot, c.actual AS qty, s.name AS staff, c.at FROM consumptions c JOIN visits v ON v.id = c.visit_id JOIN products p ON p.id = c.product_id JOIN lots l ON l.id = c.lot_id LEFT JOIN staff s ON s.id = c.staff_id
              WHERE v.client_id = ${params.id} AND (${only} IS NULL OR v.branch_id = ${only}) AND v.starts >= COALESCE((SELECT starts FROM visits WHERE client_id = ${params.id} AND state IN ('in_service','completed') AND (${only} IS NULL OR branch_id = ${only}) ORDER BY starts DESC LIMIT 1 OFFSET ${query.shown - 1}), 0) ORDER BY c.at DESC`,
          sql`SELECT n.id, n.answers, n.flagged, n.review, n.review_note, n.submitted_at, n.reviewed_at, n.visit_id, t.key, t.number, t.title_id, t.title_en, t.questions, u.name AS reviewer
              FROM intakes n JOIN form_templates t ON t.id = n.template_id LEFT JOIN users u ON u.id = substr(n.reviewed_by, 7) AND n.reviewed_by = 'staff:' || u.id
              WHERE n.client_id = ${params.id} AND (${only} IS NULL OR n.branch_id = ${only}) ORDER BY n.submitted_at DESC, n.rowid DESC LIMIT ${query.shown + 1}`,
          sql`SELECT key, value FROM client_preferences WHERE client_id = ${params.id}`,
        ]),
      ]);
      const [client, allVisits, products, answers, preferences] = rest as [{ name: string }[], unknown[], unknown[], IntakeRow[], unknown[]];
      const [visits, intakes] = [cut(allVisits, query.shown), cut(answers, query.shown)];
      return {
        clientId: params.id,
        client: client[0]?.name ?? null,
        via: scope.via,
        canWrite: scope.via === 'visit',
        more: written.more || visits.more || intakes.more,
        notes: written.notes,
        visits: visits.rows,
        products,
        preferences,
        intakes: intakes.rows.map(intakeView),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/notes',
    tag: 'care',
    summary: 'Write a formula, an outcome or a private note about this visit',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => obj({ kind: z.enum(KINDS), body: required(4000) }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      if (!v.client_id || !['arrived', 'in_service', 'completed'].includes(v.state)) throw conflict('not_arrived');
      const threadId = newId('thr');
      return {
        status: 201,
        body: { id: threadId, number: 1 },
        write: [
          stillAssigned(ctx, v.id),
          insert('care_notes', {
            id: newId('cnt'),
            thread_id: threadId,
            number: 1,
            client_id: v.client_id,
            visit_id: v.id,
            branch_id: v.branch_id,
            kind: body.kind,
            body: body.body,
            author: ctx.actor.id,
            at: ctx.now,
          }),
        ],
        audit: { action: 'care.note', target: threadId, branchId: v.branch_id, detail: { kind: body.kind, visitId: v.id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/home-note',
    tag: 'care',
    summary: 'Write what the client should know at home. They read it on their visit page, and hear of it once',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    // `was` is the text the writer had in front of them, so two people cannot replace each other's words unseen.
    body: () => obj({ note: text(1000), was: z.string().max(1000) }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      if (!v.client_id || v.state !== 'completed') throw conflict('invalid_transition');
      const key = `home_note:${v.id}`;
      const told = !body.note || (await ctx.db.one(sql`SELECT 1 FROM notifications WHERE event_id = ${`${key}:inbox`}`));
      return {
        body: { homeNote: body.note },
        write: [
          stillAssigned(ctx, v.id),
          guard('stale_version', sql`(SELECT home_note FROM visits WHERE id = ${v.id}) = ${body.was}`),
          sql`UPDATE visits SET home_note = ${body.note} WHERE id = ${v.id}`,
          ...(told ? [] : await tellClient(ctx, v.client_id, { kind: 'home_note', key, branchId: v.branch_id, visitId: v.id, params: { code: v.code } })),
        ],
        audit: { action: 'care.home_note', target: v.id, branchId: v.branch_id, detail: { written: body.note !== '' } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/return',
    tag: 'care',
    summary: 'Choose when this client should come back. Without a choice the time that the menu gives counts',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => obj({ days: z.number().int().min(1).max(365).nullable() }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      if (!v.client_id || v.state !== 'completed') throw conflict('invalid_transition');
      const usual = await ctx.db.one<{ days: number | null }>(
        sql`SELECT MIN(s.rebook_days) AS days FROM visit_items i JOIN service_versions s ON s.id = i.service_version_id WHERE i.visit_id = ${v.id}`,
      );
      return {
        body: { returnDays: body.days },
        write: [
          stillAssigned(ctx, v.id),
          sql`UPDATE visits SET return_days = ${body.days} WHERE id = ${v.id}`,
          ...moveReturn(ctx, { ...v, client_id: v.client_id }, v.completed_at ?? v.ends, body.days ?? usual?.days ?? null),
        ],
        audit: { action: 'care.return', target: v.id, branchId: v.branch_id, detail: { days: body.days } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/notes/:id/correct',
    tag: 'care',
    summary: 'Correct a note. The earlier text and its author stay readable',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => obj({ number: z.number().int().min(1), body: required(4000), reason: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'care.write', params.branchId);
      const last = await ctx.db.one<{ number: number; client_id: string; visit_id: string; branch_id: string; kind: string }>(
        sql`SELECT number, client_id, visit_id, branch_id, kind FROM care_notes WHERE thread_id = ${params.id} ORDER BY number DESC LIMIT 1`,
      );
      if (!last) throw notFound();
      const scope = await careScope(ctx, params.branchId, last.client_id);
      if (scope.via !== 'visit') throw notFound();
      if (last.number !== body.number) throw conflict('stale_version');
      return {
        body: { id: params.id, number: last.number + 1 },
        write: [
          stillAssigned(ctx, scope.visitId),
          guard('stale_version', sql`(SELECT MAX(number) FROM care_notes WHERE thread_id = ${params.id}) = ${last.number}`),
          insert('care_notes', {
            id: newId('cnt'),
            thread_id: params.id,
            number: last.number + 1,
            client_id: last.client_id,
            visit_id: last.visit_id,
            branch_id: last.branch_id,
            kind: last.kind,
            body: body.body,
            reason: body.reason,
            author: ctx.actor.id,
            at: ctx.now,
          }),
        ],
        audit: { action: 'care.correct', target: params.id, branchId: params.branchId, detail: { number: last.number + 1 } },
      };
    },
  });

  // ---- Access for a stated purpose ----
  read(app, {
    path: '/v1/branches/:branchId/care/grants',
    tag: 'care',
    summary: 'Temporary access to private care records: your own, and for managers all of them in the outlet',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'branch.read', params.branchId);
      const me = staff(ctx).userId;
      const all = can(ctx, 'care.grant', params.branchId);
      const [grants, people] = (await ctx.db.many([
        sql`SELECT g.id, g.user_id AS userId, u.name AS person, g.client_id AS clientId, c.name AS client, g.purpose, g.expires_at AS expiresAt, g.revoked_at AS revokedAt, by.name AS grantedBy
            FROM care_grants g JOIN users u ON u.id = g.user_id JOIN clients c ON c.id = g.client_id LEFT JOIN users by ON by.id = substr(g.granted_by, 7) AND g.granted_by = 'staff:' || by.id
            WHERE g.branch_id = ${params.branchId} AND (g.user_id = ${me} OR ${all ? 1 : 0}) AND (${all ? 1 : 0} OR (g.revoked_at IS NULL AND g.expires_at > ${ctx.now})) ORDER BY g.rowid DESC LIMIT 100`,
        all
          ? sql`SELECT DISTINCT u.id, u.name FROM users u JOIN grants g ON g.user_id = u.id WHERE u.kind = 'staff' AND u.status = 'active' AND g.role IN (SELECT value FROM json_each(${JSON.stringify(GRANTEES)})) AND (g.branch_id = ${params.branchId} OR g.branch_id IS NULL) ORDER BY u.name LIMIT 200`
          : sql`SELECT id, name FROM users WHERE 0`,
      ])) as [Record<string, unknown>[], { id: string; name: string }[]];
      return { asOf: ctx.now, me, grants, people: people.filter((p) => mayReceive(ctx, p.id)) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/grants',
    tag: 'care',
    summary: 'Open one client’s private records to one person for a limited time and a stated purpose',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () => obj({ userId: id, visitCode: z.string().trim().toUpperCase().min(4).max(12), purpose: required(300), hours: z.number().int().min(1).max(168) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'care.grant', params.branchId);
      if (!mayReceive(ctx, body.userId)) throw invalid('own_grant');
      const v = await ctx.db.one<{ client_id: string | null }>(sql`SELECT client_id FROM visits WHERE branch_id = ${params.branchId} AND code = ${body.visitCode}`);
      if (!v?.client_id) throw notFound();
      const grantId = newId('cgr');
      const expires = ctx.now + body.hours * 3600;
      return {
        status: 201,
        body: { id: grantId, expiresAt: expires },
        write: [
          guard(
            'not_found',
            sql`EXISTS (SELECT 1 FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active' WHERE g.user_id = ${body.userId} AND g.role IN (SELECT value FROM json_each(${JSON.stringify(GRANTEES)})) AND (g.branch_id = ${params.branchId} OR g.branch_id IS NULL))`,
          ),
          insert('care_grants', {
            id: grantId,
            user_id: body.userId,
            client_id: v.client_id,
            branch_id: params.branchId,
            purpose: body.purpose,
            granted_by: ctx.actor.id,
            expires_at: expires,
          }),
        ],
        audit: { action: 'care.grant', target: v.client_id, branchId: params.branchId, detail: { grantId, userId: body.userId, hours: body.hours } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/grants/:id/revoke',
    tag: 'care',
    summary: 'End temporary access now',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    handler: async (ctx, { params }) => {
      const mine = await ctx.db.one(sql`SELECT 1 FROM care_grants WHERE id = ${params.id} AND branch_id = ${params.branchId} AND user_id = ${staff(ctx).userId}`);
      if (!mine) need(ctx, 'care.grant', params.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM care_grants WHERE id = ${params.id} AND branch_id = ${params.branchId} AND revoked_at IS NULL)`),
          sql`UPDATE care_grants SET revoked_at = ${ctx.now} WHERE id = ${params.id}`,
        ],
        audit: { action: 'care.revoke', target: params.id, branchId: params.branchId },
      };
    },
  });
}

/** Managers ask someone else for access. Only an owner may state a purpose for themselves, and it is on record. */
function mayReceive(ctx: Ctx, userId: string): boolean {
  const actor = staff(ctx);
  return userId !== actor.userId || actor.grants.some((g) => g.role === 'owner');
}
