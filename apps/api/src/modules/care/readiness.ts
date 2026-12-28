import type { Ctx } from '../../core/context.ts';
import { type Guard, guard, json, sql } from '../../core/db.ts';

export type CheckStatus = 'ok' | 'missing' | 'pending' | 'deferred' | 'outdated' | 'expired';
export interface Check {
  formKey: string;
  title: { id: string; en: string };
  audience: 'client' | 'team';
  /** The version to fill in now. */
  templateId: string;
  status: CheckStatus;
  flagged: number;
  intakeId: string | null;
  submittedAt: number | null;
  reviewedAt: number | null;
  /** A supervisor accepted exactly this gap for this visit. */
  overridden: boolean;
}
export interface Readiness {
  ready: boolean;
  checks: Check[];
  /** Fails when an answer, a review or a form version changed after this was worked out. */
  unchanged: Guard;
}
interface Subject {
  id: string;
  client_id: string | null;
}
interface IntakeRow {
  id: string;
  client_id: string;
  visit_id: string;
  key: string;
  number: number;
  review: string;
  flagged: string;
  submitted_at: number;
  reviewed_at: number | null;
}

/**
 * What each visit still needs before work may start. It only reports whether a person has reviewed the
 * required forms. It never judges whether someone is fit for a treatment.
 */
export async function readinessFor(ctx: Ctx, visits: readonly Subject[]): Promise<Map<string, Readiness>> {
  const ids = JSON.stringify(visits.map((v) => v.id));
  const clients = JSON.stringify([...new Set(visits.flatMap((v) => v.client_id ?? []))]);
  const [needs, forms, intakes, overrides, marks, count] = (await ctx.db.many([
    sql`SELECT i.visit_id, r.form_key, MIN(r.valid_days) AS valid_days FROM visit_items i JOIN service_requirements r ON r.service_id = i.service_id
        WHERE i.visit_id IN (SELECT value FROM json_each(${ids})) GROUP BY i.visit_id, r.form_key ORDER BY r.form_key`,
    sql`SELECT t.id, t.key, t.number, t.title_id, t.title_en, t.audience,
          (SELECT MAX(number) FROM form_templates x WHERE x.key = t.key AND x.state = 'published' AND x.re_review = 1) AS floor
        FROM form_templates t WHERE t.state = 'published' AND t.number = (SELECT MAX(number) FROM form_templates x WHERE x.key = t.key AND x.state = 'published')
          AND t.key IN (SELECT r.form_key FROM service_requirements r)`,
    sql`SELECT n.id, n.client_id, n.visit_id, t.key, t.number, n.review, n.flagged, n.submitted_at, n.reviewed_at FROM intakes n JOIN form_templates t ON t.id = n.template_id
        WHERE n.client_id IN (SELECT value FROM json_each(${clients})) AND n.review <> 'superseded' ORDER BY n.submitted_at DESC, n.rowid DESC LIMIT 2000`,
    sql`SELECT visit_id, covers FROM start_overrides WHERE visit_id IN (SELECT value FROM json_each(${ids})) ORDER BY rowid DESC`,
    sql`SELECT client_id, COUNT(*) || ':' || SUM(review = 'reviewed') || ':' || SUM(review = 'deferred') AS mark FROM intakes WHERE client_id IN (SELECT value FROM json_each(${clients})) GROUP BY client_id`,
    sql`SELECT COUNT(*) AS n FROM form_templates WHERE state = 'published'`,
  ])) as [
    { visit_id: string; form_key: string; valid_days: number }[],
    { id: string; key: string; number: number; title_id: string; title_en: string; audience: 'client' | 'team'; floor: number | null }[],
    IntakeRow[],
    { visit_id: string; covers: string }[],
    { client_id: string; mark: string }[],
    { n: number }[],
  ];
  const out = new Map<string, Readiness>();
  for (const v of visits) {
    const checks = needs
      .filter((n) => n.visit_id === v.id)
      .flatMap((n): Check[] => {
        const form = forms.find((f) => f.key === n.form_key);
        if (!form) return [];
        // A form needed for every visit, and a deferral, only count for the visit they were made for.
        const last = intakes.find((i) => i.client_id === v.client_id && i.key === n.form_key && (i.visit_id === v.id || (n.valid_days > 0 && i.review !== 'deferred')));
        const status = ((): CheckStatus => {
          if (!last) return 'missing';
          if (last.review === 'deferred') return 'deferred';
          if (last.number < (form.floor ?? 0)) return 'outdated';
          if (last.review === 'pending') return 'pending';
          if (n.valid_days > 0 && (last.reviewed_at ?? 0) + n.valid_days * 86_400 < ctx.now) return 'expired';
          return 'ok';
        })();
        const covers = overrides.filter((o) => o.visit_id === v.id).map((o) => json<Record<string, string | null>>(o.covers, {}));
        return [
          {
            formKey: n.form_key,
            title: { id: form.title_id, en: form.title_en },
            audience: form.audience,
            templateId: form.id,
            status,
            flagged: last ? json<string[]>(last.flagged, []).length : 0,
            intakeId: last?.id ?? null,
            submittedAt: last?.submitted_at ?? null,
            reviewedAt: last?.reviewed_at ?? null,
            overridden: status !== 'ok' && status !== 'deferred' && covers.some((c) => n.form_key in c && c[n.form_key] === (last?.id ?? null)),
          },
        ];
      });
    const mark = marks.find((m) => m.client_id === v.client_id)?.mark ?? '';
    out.set(v.id, {
      ready: checks.every((c) => c.status === 'ok' || c.overridden),
      checks,
      unchanged: guard(
        'readiness_changed',
        sql`COALESCE((SELECT COUNT(*) || ':' || SUM(review = 'reviewed') || ':' || SUM(review = 'deferred') FROM intakes WHERE client_id = ${v.client_id}), '') = ${mark} AND (SELECT COUNT(*) FROM form_templates WHERE state = 'published') = ${count[0]?.n ?? 0}`,
      ),
    });
  }
  return out;
}

/** How many forms the client can still fill in before coming. */
export const formsToFill = (r: Readiness) => r.checks.filter((c) => c.audience === 'client' && ['missing', 'outdated', 'expired'].includes(c.status)).length;

export type DeskReadiness = 'none' | 'missing' | 'review' | 'deferred' | 'ready';
/** The same outcome in one word for the desk, without saying which form or why. */
export function deskReadiness(r: Readiness | undefined): DeskReadiness {
  if (!r || r.checks.length === 0) return 'none';
  if (r.ready) return 'ready';
  const open = r.checks.filter((c) => c.status !== 'ok' && !c.overridden);
  if (open.some((c) => c.status === 'deferred')) return 'deferred';
  return open.every((c) => c.status === 'pending') ? 'review' : 'missing';
}

export async function readiness(ctx: Ctx, visit: Subject): Promise<Readiness> {
  return (await readinessFor(ctx, [visit])).get(visit.id) as Readiness;
}
