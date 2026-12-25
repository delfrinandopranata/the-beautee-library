import * as z from 'zod';
import { needAnywhere } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insertMany, json, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, read, required, write } from '../../core/router.ts';
import { formKey, type Question, questions } from './questions.ts';

interface TemplateRow {
  id: string;
  key: string;
  number: number;
  title_id: string;
  title_en: string;
  questions: string;
  re_review: number;
  audience: 'client' | 'team';
  state: 'draft' | 'published';
  created_at: number;
}
const view = (t: TemplateRow) => ({
  id: t.id,
  key: t.key,
  number: t.number,
  title: { id: t.title_id, en: t.title_en },
  questions: json<Question[]>(t.questions, []),
  reReview: t.re_review === 1,
  audience: t.audience,
  state: t.state,
  createdAt: t.created_at,
});

const byKey = lazy(() => z.object({ key: formKey() }));

export function formRoutes(app: App): void {
  read(app, {
    path: '/v1/forms',
    tag: 'forms',
    summary: 'Forms with their latest versions, and which services ask for them',
    access: 'staff',
    handler: async (ctx) => {
      needAnywhere(ctx, 'forms.manage');
      const [forms, services, needs] = (await ctx.db.many([
        sql`SELECT key, MAX(CASE WHEN state = 'published' THEN number END) AS published, MAX(CASE WHEN state = 'draft' THEN number END) AS draft,
              (SELECT title_id FROM form_templates x WHERE x.key = t.key ORDER BY number DESC LIMIT 1) AS title_id,
              (SELECT title_en FROM form_templates x WHERE x.key = t.key ORDER BY number DESC LIMIT 1) AS title_en,
              (SELECT audience FROM form_templates x WHERE x.key = t.key ORDER BY number DESC LIMIT 1) AS audience
            FROM form_templates t GROUP BY key ORDER BY title_id LIMIT 100`,
        sql`SELECT s.id, sv.name_id, sv.name_en FROM services s JOIN service_versions sv ON sv.service_id = s.id
            WHERE s.status <> 'retired' AND sv.number = (SELECT MAX(number) FROM service_versions WHERE service_id = s.id) ORDER BY sv.name_id LIMIT 300`,
        sql`SELECT service_id, form_key, valid_days FROM service_requirements ORDER BY form_key`,
      ])) as [
        { key: string; published: number | null; draft: number | null; title_id: string; title_en: string; audience: string }[],
        { id: string; name_id: string; name_en: string }[],
        { service_id: string; form_key: string; valid_days: number }[],
      ];
      return {
        forms: forms.map((f) => ({ key: f.key, title: { id: f.title_id, en: f.title_en }, audience: f.audience, published: f.published, draft: f.draft })),
        services: services.map((s) => ({
          id: s.id,
          name: { id: s.name_id, en: s.name_en },
          requirements: needs.filter((n) => n.service_id === s.id).map((n) => ({ formKey: n.form_key, validDays: n.valid_days })),
        })),
      };
    },
  });

  read(app, {
    path: '/v1/forms/:key',
    tag: 'forms',
    summary: 'Every version of one form',
    access: 'staff',
    params: byKey,
    handler: async (ctx, { params }) => {
      needAnywhere(ctx, 'forms.manage');
      const rows = await ctx.db.all<TemplateRow>(sql`SELECT * FROM form_templates WHERE key = ${params.key} ORDER BY number DESC LIMIT 50`);
      if (!rows.length) throw notFound();
      return { versions: rows.map(view) };
    },
  });

  write(app, {
    path: '/v1/forms/:key/draft',
    method: 'put',
    tag: 'forms',
    summary: 'Save the draft of a form. Published versions never change, so earlier answers keep their questions',
    access: 'staff',
    params: byKey,
    body: () =>
      obj({
        /** The draft this edit started from. Null when there was none. */
        draftId: id.nullable(),
        titleId: required(120),
        titleEn: required(120),
        audience: z.enum(['client', 'team']),
        reReview: z.boolean(),
        questions: questions(),
        isNew: z.boolean().default(false),
      }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'forms.manage');
      const templateId = newId('frm');
      return {
        body: { id: templateId },
        write: [
          ...(body.isNew ? [guard('form_key_taken', sql`NOT EXISTS (SELECT 1 FROM form_templates WHERE key = ${params.key})`)] : []),
          guard('stale_version', sql`(SELECT id FROM form_templates WHERE key = ${params.key} AND state = 'draft') IS ${body.draftId}`),
          sql`DELETE FROM form_templates WHERE id = ${body.draftId} AND state = 'draft'`,
          sql`INSERT INTO form_templates (id, key, number, title_id, title_en, questions, re_review, audience, state, created_by, created_at)
              SELECT ${templateId}, ${params.key}, COALESCE(MAX(number), 0) + 1, ${body.titleId}, ${body.titleEn}, ${JSON.stringify(body.questions)}, ${body.reReview ? 1 : 0}, ${body.audience}, 'draft', ${ctx.actor.id}, ${ctx.now}
              FROM form_templates WHERE key = ${params.key}`,
        ],
        audit: { action: 'form.draft', target: templateId, detail: { key: params.key } },
      };
    },
  });

  write(app, {
    path: '/v1/forms/:key/publish',
    tag: 'forms',
    summary: 'Publish the draft. Clients fill in this version from now on',
    access: 'staff',
    params: byKey,
    body: () => obj({ draftId: id }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'forms.manage');
      const row = await ctx.db.one<TemplateRow>(sql`SELECT * FROM form_templates WHERE id = ${body.draftId} AND key = ${params.key}`);
      if (!row) throw conflict('stale_version');
      return {
        body: { number: row.number },
        write: [
          guard('stale_version', sql`(SELECT state FROM form_templates WHERE id = ${row.id}) = 'draft'`),
          sql`UPDATE form_templates SET state = 'published' WHERE id = ${row.id}`,
        ],
        audit: { action: 'form.publish', target: row.id, detail: { key: params.key, number: row.number, reReview: row.re_review === 1 } },
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/requirements',
    method: 'put',
    tag: 'forms',
    summary: 'Choose which reviewed forms a service needs before work starts, and how long a review stays valid',
    access: 'staff',
    params: () => z.object({ id }),
    body: () =>
      obj({
        requirements: z
          .array(obj({ formKey: formKey(), validDays: z.number().int().min(0).max(730) }))
          .max(10)
          .refine((l) => new Set(l.map((x) => x.formKey)).size === l.length),
      }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'forms.manage');
      const keys = JSON.stringify(body.requirements.map((r) => r.formKey));
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM services WHERE id = ${params.id})`),
          guard(
            'form_not_published',
            sql`NOT EXISTS (SELECT 1 FROM json_each(${keys}) k WHERE NOT EXISTS (SELECT 1 FROM form_templates t WHERE t.key = k.value AND t.state = 'published'))`,
          ),
          sql`DELETE FROM service_requirements WHERE service_id = ${params.id}`,
          ...insertMany(
            'service_requirements',
            ['service_id', 'form_key', 'valid_days'],
            body.requirements.map((r) => [params.id, r.formKey, r.validDays]),
          ),
        ],
        audit: { action: 'service.requirements', target: params.id, detail: { forms: body.requirements.map((r) => r.formKey) } },
      };
    },
  });
}
