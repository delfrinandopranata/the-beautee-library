import { type BookingPolicy, type Currency, dayBounds, isTimeZone, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need, needAnywhere } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, insert, insertMany, json, sql } from '../core/db.ts';
import { invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, lazy, localDate, minuteOfDay, obj, read, required, text, version, write } from '../core/router.ts';
import { PAUSE_INTAKE_AT, pressure, storageUsed } from '../core/usage.ts';
import { FEATURES, type Feature, SUGGESTED_POLICY, seedBranch } from './defaults.ts';
import { flagOutlet, settle } from './operations/cover.ts';
import { acceptOutside, brief, idsOf, movedByHorizon, movedByHours, upcoming, type WeekHours } from './operations/outside.ts';
import { listed, type QuestionsRow, questionsOf } from './questions.ts';
import { affectedVisits, bumpSchedule, flag } from './scheduling-writes.ts';
import { type NoticeRow, noticeOf } from './site-notice.ts';

export interface BranchRow {
  id: string;
  slug: string;
  name: string;
  time_zone: string;
  currency: Currency;
  address: string;
  city: string;
  map_url: string;
  phone: string;
  whatsapp: string;
  email: string;
  directions_id: string;
  directions_en: string;
  access_id: string;
  access_en: string;
  slot_minutes: number;
  lead_minutes: number;
  horizon_days: number;
  transition_minutes: number;
  hold_seconds: number;
  tax_bps: number;
  tax_inclusive: number;
  receipt_footer_id: string;
  receipt_footer_en: string;
  status: 'draft' | 'open' | 'closed';
  version: number;
}

export async function getBranch(ctx: Ctx, branchId: string): Promise<BranchRow> {
  const row = await ctx.db.one<BranchRow>(sql`SELECT * FROM branches WHERE id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

export async function featureOn(ctx: Ctx, branchId: string, feature: Feature): Promise<boolean> {
  return (await ctx.db.one(sql`SELECT 1 FROM branch_features WHERE branch_id = ${branchId} AND feature = ${feature} AND enabled = 1`)) !== null;
}

/** Whether guests may book here right now. Close to a daily limit new bookings wait, so that the visits already made can still be served. */
export async function intakeOpen(ctx: Ctx, b: BranchRow): Promise<boolean> {
  if (b.status !== 'open' || !(await featureOn(ctx, b.id, 'online_booking'))) return false;
  return Math.max(await pressure(ctx), storageUsed(ctx)) < PAUSE_INTAKE_AT;
}

export interface PolicyRow {
  id: string;
  number: number;
  rules: BookingPolicy;
  terms_id: string;
  terms_en: string;
  effective_at: number | null;
  state: string;
}

export async function currentPolicy(ctx: Ctx, branchId: string): Promise<PolicyRow | null> {
  const row = await ctx.db.one<Omit<PolicyRow, 'rules'> & { rules: string }>(sql`
    SELECT id, number, rules, terms_id, terms_en, effective_at, state FROM policies
    WHERE branch_id = ${branchId} AND state = 'published' AND effective_at <= ${ctx.now} ORDER BY effective_at DESC, number DESC LIMIT 1`);
  return row && { ...row, rules: json<BookingPolicy>(row.rules, SUGGESTED_POLICY) };
}

const slug = lazy(() =>
  z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(60),
);
const httpsUrl = lazy(() => z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(500)]));
const settings = lazy(() =>
  obj({
    name: required(80),
    address: text(300),
    city: text(80),
    mapUrl: httpsUrl(),
    phone: text(30),
    whatsapp: z
      .string()
      .trim()
      .regex(/^(\+?\d{8,15})?$/),
    email: z.union([z.literal(''), z.email().max(120)]),
    directionsId: text(1000),
    directionsEn: text(1000),
    accessId: text(1000),
    accessEn: text(1000),
    slotMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]),
    leadMinutes: z.number().int().min(0).max(20160),
    horizonDays: z.number().int().min(1).max(365),
    transitionMinutes: z.number().int().min(0).max(120),
    holdSeconds: z.number().int().min(60).max(1800),
    taxBps: z.number().int().min(0).max(5000),
    taxInclusive: z.boolean(),
    receiptFooterId: text(300),
    receiptFooterEn: text(300),
    status: z.enum(['draft', 'open', 'closed']),
    acceptOutside: z.number().int().min(0).default(0),
    version,
  }),
);

const params = lazy(() => z.object({ branchId: id }));

export function branchRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/settings',
    tag: 'outlets',
    summary: 'Outlet settings, hours, closures, features and policy versions',
    access: 'staff',
    params,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'branch.read', p.branchId);
      const b = await getBranch(ctx, p.branchId);
      const [hours, closures, features, policies, till, questions, notice] = (await ctx.db.many([
        sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id} ORDER BY weekday, opens`,
        sql`SELECT id, date_from AS dateFrom, date_to AS dateTo, reason_id AS reasonId, reason_en AS reasonEn FROM branch_closures WHERE branch_id = ${b.id} AND date_to >= date('now','-1 day') ORDER BY date_from`,
        sql`SELECT feature, enabled FROM branch_features WHERE branch_id = ${b.id}`,
        sql`SELECT id, number, state, effective_at, rules, terms_id, terms_en FROM policies WHERE branch_id = ${b.id} ORDER BY number DESC LIMIT 20`,
        sql`SELECT service_bps FROM finance_settings WHERE branch_id = ${b.id}`,
        questionsOf(b.id),
        noticeOf(b.id),
      ])) as [
        unknown[],
        unknown[],
        { feature: Feature; enabled: number }[],
        (Omit<PolicyRow, 'rules'> & { rules: string })[],
        { service_bps: number }[],
        QuestionsRow[],
        NoticeRow[],
      ];
      return {
        id: b.id,
        slug: b.slug,
        timeZone: b.time_zone,
        settings: {
          name: b.name,
          address: b.address,
          city: b.city,
          mapUrl: b.map_url,
          phone: b.phone,
          whatsapp: b.whatsapp,
          email: b.email,
          directionsId: b.directions_id,
          directionsEn: b.directions_en,
          accessId: b.access_id,
          accessEn: b.access_en,
          slotMinutes: b.slot_minutes,
          leadMinutes: b.lead_minutes,
          horizonDays: b.horizon_days,
          transitionMinutes: b.transition_minutes,
          holdSeconds: b.hold_seconds,
          taxBps: b.tax_bps,
          taxInclusive: b.tax_inclusive === 1,
          receiptFooterId: b.receipt_footer_id,
          receiptFooterEn: b.receipt_footer_en,
          status: b.status,
          version: b.version,
        },
        hours,
        closures,
        features: Object.fromEntries(FEATURES.map((f) => [f, features.some((x) => x.feature === f && x.enabled === 1)])),
        policies: policies.map((x) => ({
          id: x.id,
          number: x.number,
          state: x.state,
          effectiveAt: x.effective_at,
          rules: json(x.rules, SUGGESTED_POLICY),
          termsId: x.terms_id,
          termsEn: x.terms_en,
        })),
        suggestedPolicy: SUGGESTED_POLICY,
        serviceBps: till[0]?.service_bps ?? 0,
        notice: notice[0] ?? null,
        questions: { items: listed(questions), version: questions[0]?.version ?? 0 },
      };
    },
  });

  write(app, {
    path: '/v1/branches',
    tag: 'outlets',
    summary: 'Add an outlet. It starts as a draft and is not visible to clients',
    access: 'staff',
    body: () => obj({ name: required(80), slug: slug(), timeZone: z.string().max(60).refine(isTimeZone) }),
    handler: async (ctx, { body }) => {
      need(ctx, 'access.manage', null);
      const branchId = newId('br');
      return {
        status: 201,
        body: { id: branchId },
        write: [
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM branches WHERE slug = ${body.slug})`),
          insert('branches', { id: branchId, slug: body.slug, name: body.name, time_zone: body.timeZone }),
          // The price list is shared, so a new outlet charges in the currency of the salon.
          sql`UPDATE branches SET currency = COALESCE((SELECT currency FROM branches WHERE id <> ${branchId} ORDER BY created_at, id LIMIT 1), currency) WHERE id = ${branchId}`,
          ...seedBranch(branchId),
        ],
        audit: { action: 'branch.create', target: branchId, branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/settings',
    method: 'put',
    tag: 'outlets',
    summary: 'Update outlet settings',
    access: 'staff',
    params,
    body: settings,
    handler: async (ctx, { params: p, body: s }) => {
      need(ctx, 'branch.manage', p.branchId);
      const b = await getBranch(ctx, p.branchId);
      const shift =
        s.horizonDays === b.horizon_days
          ? { out: [], back: [] }
          : movedByHorizon(await upcoming(ctx, b.id), b.time_zone, toLocal(ctx.now, b.time_zone).date, b.horizon_days, s.horizonDays);
      acceptOutside(shift.out, s.acceptOutside);
      return {
        body: { version: s.version + 1, affected: brief(shift.out) },
        write: [
          guard('stale_version', sql`(SELECT version FROM branches WHERE id = ${p.branchId}) = ${s.version}`),
          ...(s.status === 'open'
            ? [
                guard('policy_required', sql`EXISTS (SELECT 1 FROM policies WHERE branch_id = ${p.branchId} AND state = 'published')`),
                guard('hours_required', sql`EXISTS (SELECT 1 FROM branch_hours WHERE branch_id = ${p.branchId})`),
              ]
            : []),
          sql`UPDATE branches SET name = ${s.name}, address = ${s.address}, city = ${s.city}, map_url = ${s.mapUrl}, phone = ${s.phone}, whatsapp = ${s.whatsapp}, email = ${s.email},
            directions_id = ${s.directionsId}, directions_en = ${s.directionsEn}, access_id = ${s.accessId}, access_en = ${s.accessEn}, slot_minutes = ${s.slotMinutes},
            lead_minutes = ${s.leadMinutes}, horizon_days = ${s.horizonDays}, transition_minutes = ${s.transitionMinutes}, hold_seconds = ${s.holdSeconds}, tax_bps = ${s.taxBps},
            tax_inclusive = ${s.taxInclusive ? 1 : 0}, receipt_footer_id = ${s.receiptFooterId}, receipt_footer_en = ${s.receiptFooterEn}, status = ${s.status}, version = version + 1
            WHERE id = ${p.branchId}`,
          settle(
            ctx,
            'horizon_changed',
            sql`branch_id = ${b.id} AND source >= 'horizon:' AND source < 'horizon;' AND visit_id IN (SELECT value FROM json_each(${idsOf(shift.back)}))`,
          ),
          ...flag(b.id, shift.out, 'closure', `horizon:${newId('chg')}`),
          bumpSchedule(),
        ],
        audit: { action: 'branch.settings', target: p.branchId, branchId: p.branchId, detail: { status: s.status, taxBps: s.taxBps } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/hours',
    method: 'put',
    tag: 'outlets',
    summary: 'Replace weekly opening hours',
    access: 'staff',
    params,
    body: () =>
      obj({ hours: z.array(obj({ weekday: z.number().int().min(0).max(6), opens: minuteOfDay, closes: minuteOfDay })).max(28), acceptOutside: z.number().int().min(0).default(0) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'branch.manage', p.branchId);
      for (const h of body.hours) {
        if (h.opens >= h.closes) throw invalid('hours_order');
        if (body.hours.some((o) => o !== h && o.weekday === h.weekday && o.opens < h.closes && h.opens < o.closes)) throw invalid('hours_overlap');
      }
      const b = await getBranch(ctx, p.branchId);
      const was = await ctx.db.all<WeekHours>(sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${b.id}`);
      const shift = movedByHours(await upcoming(ctx, b.id), b.time_zone, was, body.hours);
      acceptOutside(shift.out, body.acceptOutside);
      return {
        body: { ok: true, affected: brief(shift.out) },
        write: [
          sql`DELETE FROM branch_hours WHERE branch_id = ${p.branchId}`,
          ...insertMany(
            'branch_hours',
            ['branch_id', 'weekday', 'opens', 'closes'],
            body.hours.map((h) => [p.branchId, h.weekday, h.opens, h.closes]),
          ),
          settle(ctx, 'hours_changed', sql`branch_id = ${b.id} AND source >= 'hours:' AND source < 'hours;' AND visit_id IN (SELECT value FROM json_each(${idsOf(shift.back)}))`),
          ...flag(b.id, shift.out, 'closure', `hours:${newId('chg')}`),
          bumpSchedule(),
        ],
        audit: { action: 'branch.hours', target: p.branchId, branchId: p.branchId, detail: { affected: shift.out.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/closures',
    tag: 'outlets',
    summary: 'Close the outlet on given dates and list visits that need a decision',
    access: 'staff',
    params,
    body: () => obj({ dateFrom: localDate, dateTo: localDate, reasonId: text(120), reasonEn: text(120) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'branch.manage', p.branchId);
      if (body.dateFrom > body.dateTo) throw invalid('date_order');
      const b = await getBranch(ctx, p.branchId);
      const closureId = newId('clo');
      const [from, to] = [dayBounds(body.dateFrom, b.time_zone).start, dayBounds(body.dateTo, b.time_zone).end];
      const visits = await affectedVisits(ctx, { branchId: b.id, from, to });
      return {
        status: 201,
        body: { id: closureId, affected: visits.map((v) => ({ id: v.id, code: v.code, starts: v.starts })) },
        write: [
          insert('branch_closures', { id: closureId, branch_id: b.id, date_from: body.dateFrom, date_to: body.dateTo, reason_id: body.reasonId, reason_en: body.reasonEn }),
          flagOutlet({ branchId: b.id, from: Math.max(from, ctx.now), to, reason: 'closure', source: closureId }),
          bumpSchedule(),
        ],
        audit: { action: 'branch.closure', target: closureId, branchId: b.id, detail: { affected: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/closures/:id',
    method: 'delete',
    tag: 'outlets',
    summary: 'Reopen dates that were closed',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    handler: async (ctx, { params: p }) => {
      need(ctx, 'branch.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM branch_closures WHERE id = ${p.id} AND branch_id = ${p.branchId})`),
          sql`DELETE FROM branch_closures WHERE id = ${p.id}`,
          sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'reopened' WHERE source = ${p.id} AND state = 'open'`,
          bumpSchedule(),
        ],
        audit: { action: 'branch.reopened', target: p.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/features',
    method: 'put',
    tag: 'outlets',
    summary: 'Turn outlet features on or off. Existing visits can always be finished',
    access: 'staff',
    params,
    body: () => obj({ feature: z.enum(FEATURES), enabled: z.boolean() }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'features.manage', p.branchId);
      if (body.feature === 'photos' && body.enabled && !ctx.env.PHOTOS) throw invalid('storage_unavailable');
      if (body.feature === 'integrations' && body.enabled) throw invalid('no_integration_configured');
      return {
        body: { ok: true },
        write: [
          sql`INSERT INTO branch_features (branch_id, feature, enabled) VALUES (${p.branchId}, ${body.feature}, ${body.enabled ? 1 : 0}) ON CONFLICT DO UPDATE SET enabled = excluded.enabled`,
          bumpSchedule(),
        ],
        audit: { action: 'branch.feature', target: p.branchId, branchId: p.branchId, detail: body },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/policies',
    tag: 'outlets',
    summary: 'Publish booking terms from a given time. Accepted visits keep the version they agreed to',
    access: 'staff',
    params,
    body: () =>
      obj({
        rules: obj({
          freeCancelMinutes: z.number().int().min(0).max(43_200),
          lateCancelFeeBps: z.number().int().min(0).max(10_000),
          noShowFeeBps: z.number().int().min(0).max(10_000),
          graceMinutes: z.number().int().min(0).max(240),
          depositBps: z.number().int().min(0).max(10_000),
          depositThreshold: z.number().int().min(0).max(1_000_000_000),
        }),
        termsId: required(5000),
        termsEn: required(5000),
        effectiveAt: instant.nullable().default(null),
      }),
    handler: async (ctx, { params: p, body }) => {
      const actor = need(ctx, 'policy.publish', p.branchId);
      const policyId = newId('pol');
      const at = Math.max(body.effectiveAt ?? ctx.now, ctx.now);
      return {
        status: 201,
        body: { id: policyId, effectiveAt: at },
        write: [
          sql`INSERT INTO policies (id, branch_id, number, state, effective_at, rules, terms_id, terms_en, created_by)
            SELECT ${policyId}, ${p.branchId}, COALESCE(MAX(number), 0) + 1, 'published', ${at}, ${JSON.stringify(body.rules)}, ${body.termsId}, ${body.termsEn}, ${actor.userId}
            FROM policies WHERE branch_id = ${p.branchId}`,
        ],
        audit: { action: 'policy.publish', target: policyId, branchId: p.branchId, detail: { rules: body.rules, effectiveAt: at } },
      };
    },
  });

  read(app, {
    path: '/v1/branches',
    tag: 'outlets',
    summary: 'Outlets for assignment pickers',
    access: 'staff',
    handler: async (ctx) => {
      needAnywhere(ctx, 'branch.read');
      return { branches: await ctx.db.all(sql`SELECT id, slug, name, time_zone AS timeZone, status FROM branches ORDER BY created_at`) };
    },
  });
}
