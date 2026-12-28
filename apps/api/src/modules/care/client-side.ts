import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, can } from '../../core/context.ts';
import { json, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, read, write } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';
import { clientVisit, getItems, getVisit, type VisitRow } from '../visits.ts';
import { isAssigned } from './access.ts';
import { changesOf, changeView, decideChange } from './changes.ts';
import { CONSENT_TEXT, currentConsents, decideConsent, documentId, OPTIONAL_PURPOSES } from './consents.ts';
import { submitIntake } from './intake.ts';
import { photoState } from './photos.ts';
import { answers, publicQuestions, type Question } from './questions.ts';
import { readiness } from './readiness.ts';

/** Aftercare of the exact service versions that were delivered. Later edits to the catalog do not reach back. */
export async function aftercare(ctx: Ctx, v: VisitRow, b: Pick<BranchRow, 'time_zone' | 'horizon_days'>) {
  if (v.state !== 'completed') return [];
  const rows = await ctx.db.all<{
    item_id: string;
    service_id: string;
    title_id: string;
    title_en: string;
    care_id: string;
    care_en: string;
    rebook_days: number | null;
    active: number;
    staff_id: string | null;
    options: string;
  }>(sql`
    SELECT i.id AS item_id, i.service_id, i.title_id, i.title_en, sv.aftercare_id AS care_id, sv.aftercare_en AS care_en, sv.rebook_days, s.status = 'published' AS active, i.staff_id, i.options
    FROM visit_items i JOIN service_versions sv ON sv.id = i.service_version_id JOIN services s ON s.id = i.service_id WHERE i.visit_id = ${v.id} ORDER BY i.seq`);
  const today = toLocal(ctx.now, b.time_zone).date;
  /** The day in the middle of the window, or none when online booking cannot reach it. */
  const best = (days: number) => {
    const day = toLocal((v.completed_at ?? v.ends) + days * 86_400, b.time_zone).date;
    return day >= today && day <= addDays(today, b.horizon_days) ? day : '';
  };
  return rows
    .map((r) => ({ ...r, rebook_days: v.return_days ?? r.rebook_days }))
    .map((r) => ({
      itemId: r.item_id,
      serviceId: r.service_id,
      staffId: r.staff_id,
      optionIds: json<string[]>(r.options, []),
      title: { id: r.title_id, en: r.title_en },
      text: { id: r.care_id, en: r.care_en },
      // A suggestion only. Booking it goes through the normal search for a free time.
      rebook:
        r.rebook_days && r.active
          ? {
              from: (v.completed_at ?? v.ends) + Math.max(1, r.rebook_days - 7) * 86_400,
              to: (v.completed_at ?? v.ends) + (r.rebook_days + 7) * 86_400,
              days: r.rebook_days,
              date: best(r.rebook_days),
            }
          : null,
    }));
}

/** The client's side of a visit. Answers are never sent back, because a private link can be shared. */
export async function clientCare(ctx: Ctx, v: VisitRow) {
  const open = ['confirmed', 'arrived', 'in_service'].includes(v.state);
  const b = await getBranch(ctx, v.branch_id);
  const [r, consents, changes, care, photos, items] = await Promise.all([
    readiness(ctx, v),
    currentConsents(ctx, v.client_id),
    changesOf(ctx, v.id),
    aftercare(ctx, v, b),
    photoState(ctx, v.branch_id),
    getItems(ctx, v.id),
  ]);
  const checks = open ? r.checks.filter((c) => c.audience === 'client') : [];
  const forms = checks.length
    ? await ctx.db.all<{ id: string; questions: string }>(
        sql`SELECT id, questions FROM form_templates WHERE id IN (SELECT value FROM json_each(${JSON.stringify(checks.map((c) => c.templateId))}))`,
      )
    : [];
  return {
    visitId: v.id,
    timeZone: b.time_zone,
    code: v.code,
    state: v.state,
    version: v.version,
    services: items.map((i) => ({ id: i.title_id, en: i.title_en })),
    forms: checks.map((c) => ({
      key: c.formKey,
      title: c.title,
      templateId: c.templateId,
      // Whether a review found something is for the practitioner to explain in person.
      status: ['missing', 'outdated', 'expired'].includes(c.status) ? 'todo' : c.status === 'ok' ? 'done' : 'sent',
      again: c.status === 'outdated' || c.status === 'expired',
      questions: publicQuestions(json<Question[]>(forms.find((f) => f.id === c.templateId)?.questions, [])),
    })),
    consents: OPTIONAL_PURPOSES.flatMap((purpose) => {
      const now = consents.get(purpose);
      // Photo permission is only asked for where photos can be kept safely. Withdrawing always stays possible.
      if (purpose !== 'marketing' && photos !== 'on' && !now?.granted) return [];
      return [{ purpose, granted: now?.granted ?? null, at: now?.at ?? null, document: documentId(purpose), text: { id: CONSENT_TEXT[purpose].id, en: CONSENT_TEXT[purpose].en } }];
    }),
    changes: changes.filter((c) => c.state !== 'superseded').map(changeView),
    aftercare: care,
    branch: b.slug,
    homeNote: v.state === 'completed' ? v.home_note : '',
  };
}

/**
 * The same three actions are open to the client through their account or private link, and to the team
 * when the client uses the salon's device. The record always says which session was used.
 */
export function clientSideRoutes(app: App): void {
  const own = { base: '/v1/visits/:id/care', access: 'guest' as const, params: () => z.object({ id }), find: (ctx: Ctx, p: { id: string }) => clientVisit(ctx, p.id) };
  const desk = {
    base: '/v1/branches/:branchId/visits/:id/client-care',
    access: 'staff' as const,
    params: () => z.object({ branchId: id, id }),
    find: async (ctx: Ctx, p: { id: string; branchId?: string }) => {
      const branchId = p.branchId ?? '';
      if (!can(ctx, 'visits.write', branchId) && !(can(ctx, 'stages.work', branchId) && (await isAssigned(ctx, p.id)))) throw notFound();
      return getVisit(ctx, p.id, branchId);
    },
  };
  for (const side of [own, desk]) {
    const { base, access, find } = side;
    const params = lazy(side.params as () => z.ZodType<{ id: string; branchId?: string }>);
    const withChange = lazy(() => z.intersection(params(), z.object({ changeId: id })));
    read(app, {
      path: base,
      tag: 'care',
      summary:
        access === 'guest'
          ? 'Open forms, permissions, extra work to approve and aftercare, for the client'
          : 'The client’s side of a visit, shown to the client on the salon’s device',
      access,
      params,
      handler: async (ctx, { params: p }) => clientCare(ctx, await find(ctx, p)),
    });
    write(app, {
      path: `${base}/forms`,
      tag: 'care',
      summary: 'Send the answers of one form',
      access,
      params,
      body: () => obj({ templateId: id, answers: answers() }),
      handler: async (ctx, { params: p, body }) => {
        const v = await find(ctx, p);
        // Forms the team fills in are only open to the practitioner of the visit.
        const team = access === 'staff' && can(ctx, 'care.write', v.branch_id) && (await isAssigned(ctx, v.id));
        return submitIntake(ctx, v, body, team ? ['client', 'team'] : ['client']);
      },
    });
    write(app, {
      path: `${base}/consents`,
      tag: 'care',
      summary: 'Agree to, decline or withdraw one optional permission. None of them affects the booking',
      access,
      params,
      body: () => obj({ purpose: z.enum(OPTIONAL_PURPOSES), granted: z.boolean(), document: z.string().max(60) }),
      handler: async (ctx, { params: p, body }): Promise<Command> => {
        const v = await find(ctx, p);
        if (!v.client_id) throw conflict('visit_closed');
        return decideConsent(ctx, { clientId: v.client_id, visitId: v.id, branchId: v.branch_id }, body);
      },
    });
    write(app, {
      path: `${base}/changes/:changeId`,
      tag: 'care',
      summary: 'Accept or decline an extra service or a new price',
      access,
      params: withChange,
      body: () => obj({ decision: z.enum(['accept', 'decline']) }),
      handler: async (ctx, { params: p, body }) => decideChange(ctx, await find(ctx, p), p.changeId, body.decision),
    });
  }
}
