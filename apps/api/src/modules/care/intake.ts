import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, read, required, text, version, write } from '../../core/router.ts';
import { history } from '../engine.ts';
import { notice } from '../notices.ts';
import type { VisitRow } from '../visits.ts';
import { auditRead, careVisit, stillAssigned, workVisit } from './access.ts';
import { deskNotices } from './notify.ts';
import { type Answers, evaluate, type Question } from './questions.ts';
import { readiness } from './readiness.ts';

const OPEN = "('confirmed','arrived','in_service')";
export const openVisit = (v: { id: string }): Guard => guard('visit_closed', { sql: `(SELECT state FROM visits WHERE id = ?) IN ${OPEN}`, args: [v.id] });

/** A notice for every practitioner of the visit who has an account. */
export async function practitionerNotices(ctx: Ctx, v: VisitRow, kind: string, key: string): Promise<Statement[]> {
  const people = await ctx.db.all<{ user_id: string }>(
    sql`SELECT DISTINCT s.user_id FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = ${v.id} AND s.user_id IS NOT NULL LIMIT 5`,
  );
  return people
    .filter((p) => ctx.actor.kind !== 'staff' || p.user_id !== ctx.actor.userId)
    .map((p) => notice(ctx, { audience: 'staff', userId: p.user_id }, { kind, key: `${key}:${p.user_id}`, branchId: v.branch_id, visitId: v.id, params: { code: v.code } }));
}

/** Store answers. Every earlier submission is kept, and a person has to review this one before work starts. */
export async function submitIntake(ctx: Ctx, v: VisitRow, input: { templateId: string; answers: Answers }, audience: ('client' | 'team')[]): Promise<Command> {
  if (!v.client_id) throw conflict('visit_closed');
  const t = await ctx.db.one<{ id: string; key: string; number: number; audience: 'client' | 'team'; questions: string; latest: number }>(sql`
    SELECT t.id, t.key, t.number, t.audience, t.questions, (SELECT MAX(number) FROM form_templates x WHERE x.key = t.key AND x.state = 'published') AS latest
    FROM form_templates t WHERE t.id = ${input.templateId} AND t.state = 'published'
      AND t.key IN (SELECT r.form_key FROM visit_items i JOIN service_requirements r ON r.service_id = i.service_id WHERE i.visit_id = ${v.id})`);
  if (!t || !audience.includes(t.audience)) throw notFound();
  if (t.latest !== t.number) throw conflict('form_changed');
  // Somebody waits for these answers: the client is here, or the treatment was deferred over the last ones.
  const waiting =
    v.state === 'arrived' ||
    (await ctx.db.one(
      sql`SELECT 1 AS found FROM intakes n JOIN form_templates f ON f.id = n.template_id WHERE n.visit_id = ${v.id} AND f.key = ${t.key} AND n.review = 'deferred' LIMIT 1`,
    )) !== null;
  const result = evaluate(json<Question[]>(t.questions, []), input.answers);
  const intakeId = newId('itk');
  return {
    status: 201,
    body: { id: intakeId, review: 'pending' },
    write: [
      openVisit(v),
      guard('form_changed', sql`(SELECT MAX(number) FROM form_templates WHERE key = ${t.key} AND state = 'published') = ${t.number}`),
      guard('too_many_answers', sql`(SELECT COUNT(*) FROM intakes WHERE visit_id = ${v.id}) < 30`),
      sql`UPDATE intakes SET review = 'superseded' WHERE client_id = ${v.client_id} AND review = 'pending' AND template_id IN (SELECT id FROM form_templates WHERE key = ${t.key})`,
      insert('intakes', {
        id: intakeId,
        client_id: v.client_id,
        visit_id: v.id,
        branch_id: v.branch_id,
        template_id: t.id,
        answers: JSON.stringify(result.answers),
        flagged: JSON.stringify(result.flagged),
        submitted_by: ctx.actor.id,
        submitted_at: ctx.now,
      }),
      history(ctx, v.id, 'form_submitted', { form: t.key }),
      ...(result.flagged.length || waiting ? await practitionerNotices(ctx, v, result.flagged.length ? 'intake_flagged' : 'intake_sent', `intake:${intakeId}`) : []),
    ],
    audit: { action: 'intake.submit', target: intakeId, branchId: v.branch_id, detail: { form: t.key, number: t.number } },
  };
}

const visitParams = lazy(() => z.object({ branchId: id, id }));

export function intakeRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/visits/:id/readiness',
    tag: 'care',
    summary: 'Which forms are still open for a visit, with only the answers meant for the desk',
    access: 'staff',
    params: visitParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.read', params.branchId);
      const v = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!v) throw notFound();
      const [r, rows] = await Promise.all([
        readiness(ctx, v),
        ctx.db.all<{ answers: string; questions: string }>(sql`
          SELECT n.answers, t.questions FROM intakes n JOIN form_templates t ON t.id = n.template_id WHERE n.visit_id = ${v.id} AND n.review <> 'superseded' ORDER BY n.submitted_at DESC LIMIT 10`),
      ]);
      return {
        ready: r.ready,
        // The desk learns that something needs attention, not what it is.
        checks: r.checks.map((c) => ({ formKey: c.formKey, title: c.title, audience: c.audience, status: c.status, overridden: c.overridden })),
        notes: rows.flatMap((n) => {
          const given = json<Answers>(n.answers, {});
          return json<Question[]>(n.questions, [])
            .filter((q) => !q.restricted && given[q.id] !== undefined)
            .map((q) => ({ question: { id: q.label_id, en: q.label_en }, answer: answerText(q, given[q.id] as string | string[]) }));
        }),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/care/visits/:id/intakes',
    tag: 'care',
    summary: 'The answers for one visit, for its practitioner. Opening them is recorded',
    access: 'staff',
    params: visitParams,
    handler: async (ctx, { params }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      const rows = await ctx.db.all<IntakeRow>(sql`
        SELECT n.id, n.answers, n.flagged, n.review, n.review_note, n.submitted_at, n.reviewed_at, n.visit_id, t.key, t.number, t.title_id, t.title_en, t.questions, u.name AS reviewer
        FROM intakes n JOIN form_templates t ON t.id = n.template_id LEFT JOIN users u ON u.id = substr(n.reviewed_by, 7) AND n.reviewed_by = 'staff:' || u.id
        WHERE n.client_id = ${v.client_id} AND t.key IN (SELECT r.form_key FROM visit_items i JOIN service_requirements r ON r.service_id = i.service_id WHERE i.visit_id = ${v.id})
        ORDER BY n.submitted_at DESC, n.rowid DESC LIMIT 20`);
      await auditRead(ctx, 'care.read_intake', v.id, v.branch_id, { count: rows.length });
      return { intakes: rows.map(intakeView) };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/intakes/:intakeId/review',
    tag: 'care',
    summary: 'The practitioner confirms the answers were reviewed, or defers the treatment',
    access: 'staff',
    params: () => z.object({ branchId: id, id, intakeId: id }),
    body: () => obj({ decision: z.enum(['reviewed', 'deferred']), note: text(1000).default('') }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      if (body.decision === 'deferred' && !body.note) throw conflict('reason_required');
      return {
        body: { review: body.decision },
        write: [
          stillAssigned(ctx, v.id),
          guard('already_reviewed', sql`EXISTS (SELECT 1 FROM intakes WHERE id = ${params.intakeId} AND client_id = ${v.client_id} AND review = 'pending')`),
          sql`UPDATE intakes SET review = ${body.decision}, review_note = ${body.note}, reviewed_by = ${ctx.actor.id}, reviewed_at = ${ctx.now}, visit_id = CASE WHEN ${body.decision} = 'deferred' THEN ${v.id} ELSE visit_id END WHERE id = ${params.intakeId}`,
          history(ctx, v.id, body.decision === 'deferred' ? 'deferred' : 'form_reviewed'),
          ...(body.decision === 'deferred'
            ? await deskNotices(ctx, v.branch_id, { kind: 'care_deferred', key: `deferred:${params.intakeId}`, visitId: v.id, params: { code: v.code } })
            : []),
        ],
        audit: { action: `intake.${body.decision}`, target: params.intakeId, branchId: v.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/override',
    tag: 'care',
    summary: 'A supervisor accepts the missing prerequisites of one visit, with a reason. A deferral by the practitioner stands',
    access: 'staff',
    params: visitParams,
    body: () => obj({ reason: required(500), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stages.supervise', params.branchId);
      const { visit: v } = await workVisit(ctx, params.branchId, params.id);
      const r = await readiness(ctx, v);
      if (r.checks.some((c) => c.status === 'deferred')) throw conflict('treatment_deferred');
      const open = r.checks.filter((c) => c.status !== 'ok');
      if (!open.length) throw conflict('nothing_missing');
      const overrideId = newId('ovr');
      return {
        status: 201,
        body: { id: overrideId },
        write: [
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state IN ('confirmed','arrived')) = ${body.version}`),
          r.unchanged,
          insert('start_overrides', {
            id: overrideId,
            visit_id: v.id,
            branch_id: v.branch_id,
            covers: JSON.stringify(Object.fromEntries(open.map((c) => [c.formKey, c.intakeId]))),
            reason: body.reason,
            actor: ctx.actor.id,
            at: ctx.now,
          }),
          history(ctx, v.id, 'start_override'),
          ...(await practitionerNotices(ctx, v, 'start_override', `override:${overrideId}`)),
        ],
        audit: { action: 'care.override', target: v.id, branchId: v.branch_id, detail: { forms: open.map((c) => `${c.formKey}:${c.status}`) } },
      };
    },
  });
}

export interface IntakeRow {
  id: string;
  answers: string;
  flagged: string;
  review: string;
  review_note: string;
  submitted_at: number;
  reviewed_at: number | null;
  visit_id: string;
  key: string;
  number: number;
  title_id: string;
  title_en: string;
  questions: string;
  reviewer: string | null;
}

/** Answers always appear with the questions of the version they were given to. */
export function intakeView(n: IntakeRow) {
  const given = json<Answers>(n.answers, {});
  const flagged = json<string[]>(n.flagged, []);
  return {
    id: n.id,
    formKey: n.key,
    number: n.number,
    title: { id: n.title_id, en: n.title_en },
    visitId: n.visit_id,
    submittedAt: n.submitted_at,
    review: n.review,
    reviewNote: n.review_note,
    reviewedAt: n.reviewed_at,
    reviewer: n.reviewer,
    answers: json<Question[]>(n.questions, []).flatMap((q) => {
      const a = given[q.id];
      return a === undefined ? [] : [{ id: q.id, question: { id: q.label_id, en: q.label_en }, answer: answerText(q, a), flagged: flagged.includes(q.id) }];
    }),
  };
}

function answerText(q: Question, a: string | string[]): { id: string; en: string } {
  if (q.type === 'text') return { id: String(a), en: String(a) };
  if (q.type === 'yes_no') return a === 'yes' ? { id: 'Ya', en: 'Yes' } : { id: 'Tidak', en: 'No' };
  const picked = q.options.filter((o) => (Array.isArray(a) ? a.includes(o.id) : a === o.id));
  return { id: picked.map((o) => o.label_id).join(', '), en: picked.map((o) => o.label_en).join(', ') };
}
