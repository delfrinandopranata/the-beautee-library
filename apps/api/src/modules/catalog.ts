import { clientMinutes, lowestPrice, serviceProblem, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need, needAnywhere } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { conflict, invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, lazy, money, obj, read, required, text, version, write } from '../core/router.ts';
import { type BranchRow, currentPolicy } from './branches.ts';
import { SHOWN } from './care/portfolio-rules.ts';
import { copyVersions, type StoredOption } from './catalog-copy.ts';
import { listed, type QuestionsRow, questionsOf } from './questions.ts';
import { bumpSchedule } from './scheduling-writes.ts';
import { type NoticeRow, noticeOf, noticeOn } from './site-notice.ts';

export const STAGE_KINDS = ['prep', 'hands_on', 'processing', 'rinse', 'cleanup'] as const;
export const UNIT_KINDS = ['person', 'chair', 'basin', 'station', 'room', 'device'] as const;

export interface Need {
  kind: (typeof UNIT_KINDS)[number];
  capability?: string | null;
}

export interface StageRow {
  seq: number;
  kind: (typeof STAGE_KINDS)[number];
  name_id: string;
  name_en: string;
  minutes: number;
  needs: Need[];
}

export interface OptionRow {
  id: string;
  groupKey: string | null;
  required: boolean;
  nameId: string;
  nameEn: string;
  priceDelta: number;
  minutesDelta: number;
  stageKind: (typeof STAGE_KINDS)[number];
  excludes: string[];
}

export interface VersionRow {
  id: string;
  service_id: string;
  slug: string;
  status: string;
  category_id: string;
  number: number;
  name_id: string;
  name_en: string;
  summary_id: string;
  summary_en: string;
  includes_id: string;
  includes_en: string;
  prep_id: string;
  prep_en: string;
  aftercare_id: string;
  aftercare_en: string;
  price_type: 'fixed' | 'range' | 'consultation';
  price_min: number;
  price_max: number;
  client_minutes: number;
  rebook_days: number | null;
  stages: StageRow[];
  options: OptionRow[];
}

const CHILDREN = `
  (SELECT json_group_array(json_object('seq', seq, 'kind', kind, 'name_id', name_id, 'name_en', name_en, 'minutes', minutes, 'needs', json(needs)))
     FROM (SELECT * FROM service_stages WHERE service_version_id = sv.id ORDER BY seq)) AS stages,
  (SELECT json_group_array(json_object('id', id, 'groupKey', group_key, 'required', json(iif(required, 'true', 'false')), 'nameId', name_id, 'nameEn', name_en,
     'priceDelta', price_delta, 'minutesDelta', minutes_delta, 'stageKind', stage_kind, 'excludes', json(excludes)))
     FROM (SELECT * FROM service_options WHERE service_version_id = sv.id ORDER BY sort, id)) AS options`;

type Raw = Omit<VersionRow, 'stages' | 'options'> & { stages: string; options: string };
const hydrate = (r: Raw): VersionRow => ({ ...r, stages: json(r.stages, []), options: json(r.options, []) });

/** The version in force now for each published service of an outlet. */
export async function publishedServices(ctx: Ctx, branchId: string, serviceIds?: readonly string[]): Promise<VersionRow[]> {
  const rows = await ctx.db.all<Raw>({
    sql: `SELECT sv.*, s.slug, s.status, s.category_id, ${CHILDREN}
      FROM services s JOIN service_branches sb ON sb.service_id = s.id AND sb.branch_id = ?
      JOIN service_versions sv ON sv.id = (SELECT id FROM service_versions WHERE service_id = s.id AND state = 'published' AND effective_at <= ? ORDER BY effective_at DESC, number DESC LIMIT 1)
      WHERE s.status = 'published' ${serviceIds ? 'AND s.id IN (SELECT value FROM json_each(?))' : ''} ORDER BY sv.name_id`,
    args: [branchId, ctx.now, ...(serviceIds ? [JSON.stringify(serviceIds)] : [])],
  });
  return rows.map(hydrate);
}

export async function versionsById(ctx: Ctx, ids: readonly string[]): Promise<VersionRow[]> {
  const rows = await ctx.db.all<Raw>({
    sql: `SELECT sv.*, s.slug, s.status, s.category_id, ${CHILDREN} FROM service_versions sv JOIN services s ON s.id = sv.service_id WHERE sv.id IN (SELECT value FROM json_each(?))`,
    args: [JSON.stringify(ids)],
  });
  return rows.map(hydrate);
}

export function publicService(v: VersionRow) {
  return {
    id: v.service_id,
    versionId: v.id,
    slug: v.slug,
    categoryId: v.category_id,
    name: { id: v.name_id, en: v.name_en },
    summary: { id: v.summary_id, en: v.summary_en },
    includes: { id: v.includes_id, en: v.includes_en },
    prep: { id: v.prep_id, en: v.prep_en },
    priceType: v.price_type,
    priceMin: v.price_min,
    priceMax: v.price_max,
    minutes: v.client_minutes,
    options: v.options.map((o) => ({
      id: o.id,
      groupKey: o.groupKey,
      required: o.required,
      name: { id: o.nameId, en: o.nameEn },
      priceDelta: o.priceDelta,
      minutesDelta: o.minutesDelta,
      excludes: o.excludes,
    })),
  };
}

export async function publicCatalog(ctx: Ctx, slugOrNull: string | null) {
  const branches = await ctx.db.all<BranchRow>(sql`SELECT * FROM branches WHERE status = 'open' ORDER BY created_at`);
  const org = await ctx.db.one<{ name: string }>(sql`SELECT name FROM org`);
  const list = branches.map((b) => ({ id: b.id, slug: b.slug, name: b.name, city: b.city, address: b.address }));
  const branch = slugOrNull ? branches.find((b) => b.slug === slugOrNull) : branches[0];
  if (!branch)
    return {
      salon: org?.name ?? '',
      branches: list,
      branch: null,
      categories: [],
      services: [],
      specialists: [],
      policy: null,
      notice: null,
      products: [],
      questions: [],
      testimonials: [],
    };
  const today = toLocal(ctx.now, branch.time_zone).date;
  const [services, policy, rest] = await Promise.all([
    publishedServices(ctx, branch.id),
    currentPolicy(ctx, branch.id),
    ctx.db.many([
      sql`SELECT id, slug, name_id, name_en FROM categories ORDER BY sort, name_id`,
      sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${branch.id} ORDER BY weekday, opens`,
      sql`SELECT date_from AS dateFrom, date_to AS dateTo, reason_id AS reasonId, reason_en AS reasonEn FROM branch_closures WHERE branch_id = ${branch.id} AND date_to >= ${today} ORDER BY date_from LIMIT 10`,
      sql`SELECT feature FROM branch_features WHERE branch_id = ${branch.id} AND enabled = 1`,
      {
        sql: `SELECT st.id, st.name, st.slug, st.title_id, st.title_en, st.bio_id, st.bio_en, st.languages, st.specialties,
            (SELECT json_group_array(service_id) FROM staff_skills k WHERE k.staff_id = st.id AND +k.branch_id = ? AND k.valid_from <= ? AND (k.valid_to IS NULL OR k.valid_to >= ?)) AS services,
            (SELECT json_group_array(DISTINCT weekday) FROM roster_rules r WHERE r.staff_id = st.id AND +r.branch_id = ? AND r.kind = 'work' AND (r.valid_to IS NULL OR r.valid_to >= ?)) AS days,
            (SELECT json_group_array(json_object('id', id, 'altId', alt_id, 'altEn', alt_en)) FROM photos p WHERE p.staff_id = st.id AND ${SHOWN}) AS photos
          FROM staff st JOIN assignments a ON a.resource_id = st.id AND a.branch_id = ? AND a.active = 1
          WHERE st.status = 'active' AND st.profile_state = 'published' ORDER BY st.name`,
        args: [branch.id, today, today, branch.id, today, branch.id],
      },
      sql`SELECT rating, body, display_name AS name, created_at AS at FROM reviews WHERE branch_id = ${branch.id} AND state = 'approved' AND private = 0 AND body <> '' ORDER BY created_at DESC LIMIT 6`,
      sql`SELECT service_bps FROM finance_settings WHERE branch_id = ${branch.id}`,
      questionsOf(branch.id),
      noticeOf(branch.id),
      // Only what this outlet has kept at some time, so that a client does not come for nothing.
      sql`SELECT id, name, unit, size, price, usable >= size AS available FROM (
          SELECT p.id, p.name, p.base_unit AS unit, p.pack_size AS size, CASE WHEN p.next_price_at <= ${ctx.now} THEN p.next_price ELSE p.price END AS price,
            (SELECT SUM(CASE WHEN l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= ${today}) THEN s.qty ELSE 0 END) FROM stock_levels s JOIN lots l ON l.id = s.lot_id WHERE s.branch_id = ${branch.id} AND s.product_id = p.id) AS usable
          FROM products p WHERE p.shown = 1 AND p.status = 'active' AND p.kind = 'retail'
        ) WHERE usable IS NOT NULL ORDER BY name LIMIT 60`,
    ]),
  ]);
  const [categories, hours, closures, features, specialists, testimonials, till, questions, notice, products] = rest as [
    { id: string; slug: string; name_id: string; name_en: string }[],
    unknown[],
    unknown[],
    { feature: string }[],
    {
      id: string;
      name: string;
      slug: string;
      title_id: string;
      title_en: string;
      bio_id: string;
      bio_en: string;
      languages: string;
      specialties: string;
      services: string;
      days: string;
      photos: string;
    }[],
    unknown[],
    { service_bps: number }[],
    QuestionsRow[],
    NoticeRow[],
    { id: string; name: string; unit: 'ml' | 'g' | 'pc'; size: number; price: number; available: number }[],
  ];
  const on = features.map((f) => f.feature);
  return {
    salon: org?.name ?? '',
    branches: list,
    branch: {
      id: branch.id,
      currency: branch.currency,
      slug: branch.slug,
      name: branch.name,
      timeZone: branch.time_zone,
      address: branch.address,
      city: branch.city,
      mapUrl: branch.map_url,
      phone: branch.phone,
      whatsapp: branch.whatsapp,
      email: branch.email,
      directions: { id: branch.directions_id, en: branch.directions_en },
      accessibility: { id: branch.access_id, en: branch.access_en },
      horizonDays: branch.horizon_days,
      leadMinutes: branch.lead_minutes,
      hours,
      closures,
      onlineBooking: on.includes('online_booking'),
      walkIns: on.includes('walk_ins'),
      taxInclusive: branch.tax_inclusive === 1,
      taxBps: branch.tax_bps,
      serviceBps: till[0]?.service_bps ?? 0,
    },
    categories: categories.filter((c) => services.some((s) => s.category_id === c.id)).map((c) => ({ id: c.id, slug: c.slug, name: { id: c.name_id, en: c.name_en } })),
    services: services.map(publicService),
    specialists: specialists.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      title: { id: s.title_id, en: s.title_en },
      bio: { id: s.bio_id, en: s.bio_en },
      languages: json<string[]>(s.languages, []),
      specialties: json<string[]>(s.specialties, []),
      serviceIds: json<string[]>(s.services, []),
      weekdays: json<number[]>(s.days, []),
      photos: json<{ id: string; altId: string; altEn: string }[]>(s.photos, []),
    })),
    policy: policy && { id: policy.id, rules: policy.rules, terms: { id: policy.terms_id, en: policy.terms_en } },
    notice: noticeOn(notice, today),
    products: products.map((p) => ({ ...p, available: p.available === 1 })),
    questions: listed(questions).map((q) => ({ question: { id: q.questionId, en: q.questionEn }, answer: { id: q.answerId, en: q.answerEn } })),
    testimonials,
  };
}

const needSchema = lazy(() => obj({ kind: z.enum(UNIT_KINDS), capability: z.string().trim().max(40).nullable().default(null) }));
export const versionInput = lazy(() =>
  obj({
    nameId: required(100),
    nameEn: required(100),
    summaryId: text(400).default(''),
    summaryEn: text(400).default(''),
    includesId: text(1000).default(''),
    includesEn: text(1000).default(''),
    prepId: text(1000).default(''),
    prepEn: text(1000).default(''),
    aftercareId: text(2000).default(''),
    aftercareEn: text(2000).default(''),
    priceType: z.enum(['fixed', 'range', 'consultation']),
    priceMin: money,
    priceMax: money,
    rebookDays: z.number().int().min(1).max(365).nullable().default(null),
    stages: z
      .array(obj({ kind: z.enum(STAGE_KINDS), nameId: required(80), nameEn: required(80), minutes: z.number().int().min(1).max(720), needs: z.array(needSchema()).max(5) }))
      .min(1)
      .max(12),
    options: z
      .array(
        obj({
          key: z.string().regex(/^[\w-]{1,40}$/),
          groupKey: z.string().max(40).nullable().default(null),
          required: z.boolean().default(false),
          nameId: required(80),
          nameEn: required(80),
          priceDelta: z.number().int().min(-100_000_000).max(100_000_000),
          minutesDelta: z.number().int().min(0).max(480),
          stageKind: z.enum(STAGE_KINDS).default('hands_on'),
          excludes: z.array(z.string().max(40)).max(20).default([]),
        }),
      )
      .max(30)
      .default([]),
  }),
);

function versionWrites(serviceId: string, versionId: string, v: z.output<ReturnType<typeof versionInput>>, by: string, publishAt: number | null): (Statement | Guard)[] {
  const problem = serviceProblem(v);
  if (problem) throw invalid(problem);
  const minutes = clientMinutes(v.stages);
  const keys = new Map(v.options.map((o) => [o.key, newId('opt')]));
  return [
    sql`INSERT INTO service_versions (id, service_id, number, name_id, name_en, summary_id, summary_en, includes_id, includes_en, prep_id, prep_en, aftercare_id, aftercare_en, price_type, price_min, price_max, client_minutes, rebook_days, created_by)
      SELECT ${versionId}, ${serviceId}, COALESCE(MAX(number), 0) + 1, ${v.nameId}, ${v.nameEn}, ${v.summaryId}, ${v.summaryEn}, ${v.includesId}, ${v.includesEn}, ${v.prepId}, ${v.prepEn},
        ${v.aftercareId}, ${v.aftercareEn}, ${v.priceType}, ${v.priceMin}, ${v.priceMax}, ${minutes}, ${v.rebookDays}, ${by} FROM service_versions WHERE service_id = ${serviceId}`,
    ...insertMany(
      'service_stages',
      ['id', 'service_version_id', 'seq', 'kind', 'name_id', 'name_en', 'minutes', 'needs'],
      v.stages.map((s, i) => [newId('stg'), versionId, i, s.kind, s.nameId, s.nameEn, s.minutes, JSON.stringify(s.needs)]),
    ),
    ...insertMany(
      'service_options',
      ['id', 'service_version_id', 'group_key', 'required', 'name_id', 'name_en', 'price_delta', 'minutes_delta', 'stage_kind', 'excludes', 'sort'],
      v.options.map((o, i) => [
        keys.get(o.key) ?? '',
        versionId,
        o.groupKey,
        o.required ? 1 : 0,
        o.nameId,
        o.nameEn,
        o.priceDelta,
        o.minutesDelta,
        o.stageKind,
        JSON.stringify(o.excludes.flatMap((k) => keys.get(k) ?? [])),
        i,
      ]),
    ),
    ...(publishAt === null ? [] : [sql`UPDATE service_versions SET state = 'published', effective_at = ${publishAt} WHERE id = ${versionId}`]),
  ];
}

const unchanged = (serviceId: string, seen: number | undefined): Guard[] =>
  seen === undefined ? [] : [guard('stale_version', sql`(SELECT version FROM services WHERE id = ${serviceId}) = ${seen}`)];

/** Drafts were never sold, so nothing refers to them. Published versions are protected by the database. */
const dropDraft = (serviceId: string, versionId: string): (Statement | Guard)[] => [
  guard('stale_version', sql`EXISTS (SELECT 1 FROM service_versions WHERE id = ${versionId} AND service_id = ${serviceId} AND state = 'draft')`),
  sql`DELETE FROM service_options WHERE service_version_id = ${versionId}`,
  sql`DELETE FROM service_stages WHERE service_version_id = ${versionId}`,
  sql`DELETE FROM service_versions WHERE id = ${versionId} AND state = 'draft'`,
];

const slug = lazy(() =>
  z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(80),
);

export function catalogRoutes(app: App): void {
  read(app, {
    path: '/v1/catalog',
    tag: 'catalog',
    summary: 'Published services, specialists and terms of an open outlet',
    access: 'public',
    query: () => z.object({ branch: slug().optional() }),
    cache: 60,
    handler: (ctx, { query }) => publicCatalog(ctx, query.branch ?? null),
  });

  read(app, {
    path: '/v1/catalog/manage',
    tag: 'catalog',
    summary: 'Every category and service, with all versions',
    access: 'staff',
    handler: async (ctx) => {
      needAnywhere(ctx, 'catalog.manage');
      const [categories, services, versions, offered] = (await ctx.db.many([
        sql`SELECT id, slug, name_id AS nameId, name_en AS nameEn, sort FROM categories ORDER BY sort, name_id`,
        sql`SELECT id, category_id, slug, status, version FROM services ORDER BY created_at`,
        {
          sql: `SELECT sv.*, s.slug, s.status, s.category_id, ${CHILDREN} FROM service_versions sv JOIN services s ON s.id = sv.service_id ORDER BY ROW_NUMBER() OVER (PARTITION BY sv.service_id ORDER BY sv.number DESC), s.id LIMIT 500`,
          args: [],
        },
        sql`SELECT service_id, branch_id FROM service_branches`,
      ])) as [
        unknown[],
        { id: string; category_id: string; slug: string; status: string; version: number }[],
        (Raw & { state: string; effective_at: number | null })[],
        { service_id: string; branch_id: string }[],
      ];
      return {
        categories,
        services: services.map((s) => ({
          id: s.id,
          categoryId: s.category_id,
          slug: s.slug,
          status: s.status,
          version: s.version,
          branchIds: offered.filter((o) => o.service_id === s.id).map((o) => o.branch_id),
          versions: versions
            .filter((v) => v.service_id === s.id)
            .map((raw) => {
              const v = hydrate(raw);
              return {
                ...publicService(v),
                number: v.number,
                state: raw.state,
                effectiveAt: raw.effective_at,
                aftercare: { id: v.aftercare_id, en: v.aftercare_en },
                rebookDays: v.rebook_days,
                stages: v.stages.map((x) => ({ kind: x.kind, nameId: x.name_id, nameEn: x.name_en, minutes: x.minutes, needs: x.needs })),
                optionRules: v.options,
              };
            }),
        })),
      };
    },
  });

  write(app, {
    path: '/v1/categories',
    tag: 'catalog',
    summary: 'Add a category',
    access: 'staff',
    body: () => obj({ slug: slug(), nameId: required(60), nameEn: required(60), sort: z.number().int().min(0).max(999).default(0) }),
    handler: async (ctx, { body }) => {
      needAnywhere(ctx, 'catalog.manage');
      const catId = newId('cat');
      return {
        status: 201,
        body: { id: catId },
        write: [
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM categories WHERE slug = ${body.slug})`),
          insert('categories', { id: catId, slug: body.slug, name_id: body.nameId, name_en: body.nameEn, sort: body.sort }),
        ],
        audit: { action: 'category.create', target: catId },
      };
    },
  });

  write(app, {
    path: '/v1/categories/order',
    tag: 'catalog',
    summary: 'Put the categories in the order clients see',
    access: 'staff',
    body: () => obj({ ids: z.array(id).min(1).max(100) }),
    handler: async (ctx, { body }) => {
      needAnywhere(ctx, 'catalog.manage');
      const ids = JSON.stringify([...new Set(body.ids)]);
      return {
        body: { ok: true },
        write: [
          // A category that someone else just added would otherwise lose its place without anyone noticing.
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM categories) = json_array_length(${ids}) AND NOT EXISTS (SELECT 1 FROM categories WHERE id NOT IN (SELECT value FROM json_each(${ids})))`,
          ),
          sql`UPDATE categories SET sort = (SELECT key FROM json_each(${ids}) WHERE value = categories.id)`,
        ],
        audit: { action: 'category.order', target: 'categories' },
      };
    },
  });

  write(app, {
    path: '/v1/categories/:id',
    method: 'put',
    tag: 'catalog',
    summary: 'Rename or reorder a category',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ nameId: required(60), nameEn: required(60), sort: z.number().int().min(0).max(999) }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'catalog.manage');
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM categories WHERE id = ${params.id})`),
          sql`UPDATE categories SET name_id = ${body.nameId}, name_en = ${body.nameEn}, sort = ${body.sort} WHERE id = ${params.id}`,
        ],
        audit: { action: 'category.update', target: params.id },
      };
    },
  });

  write(app, {
    path: '/v1/services',
    tag: 'catalog',
    summary: 'Add a service as a draft, or publish it right away or from a later time',
    access: 'staff',
    body: () => obj({ slug: slug(), categoryId: id, branchIds: z.array(id).max(50), content: versionInput(), publishAt: instant.nullable().default(null) }),
    handler: async (ctx, { body }) => {
      const actor = needAnywhere(ctx, 'catalog.manage');
      for (const b of new Set(body.branchIds)) need(ctx, 'catalog.manage', b);
      const serviceId = newId('svc');
      const versionId = newId('sv');
      const at = body.publishAt === null ? null : Math.max(body.publishAt, ctx.now);
      return {
        status: 201,
        body: { id: serviceId, versionId, effectiveAt: at },
        write: [
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM services WHERE slug = ${body.slug})`),
          insert('services', { id: serviceId, category_id: body.categoryId, slug: body.slug }),
          ...insertMany(
            'service_branches',
            ['service_id', 'branch_id'],
            [...new Set(body.branchIds)].map((b) => [serviceId, b]),
          ),
          ...versionWrites(serviceId, versionId, body.content, actor.userId, at),
          ...(at === null ? [] : [sql`UPDATE services SET status = 'published' WHERE id = ${serviceId}`, bumpSchedule()]),
        ],
        audit: { action: 'service.create', target: serviceId, detail: { versionId, effectiveAt: at } },
      };
    },
  });

  /** Text, price and steps are the same wherever a service is sold, so changing them takes the permission in each of those outlets. */
  const needWhereSold = async (ctx: Ctx, serviceId: string) => {
    for (const s of await ctx.db.all<{ branch_id: string }>(sql`SELECT branch_id FROM service_branches WHERE service_id = ${serviceId}`)) need(ctx, 'catalog.manage', s.branch_id);
  };

  write(app, {
    path: '/v1/services/:id/versions',
    tag: 'catalog',
    summary: 'Save a new version. Earlier versions stay attached to past visits',
    access: 'staff',
    params: () => z.object({ id }),
    body: () =>
      obj({
        content: versionInput(),
        publishAt: instant.nullable().default(null),
        /** The draft this one continues. It is taken over, so drafts do not pile up. */
        replaces: id.nullable().default(null),
        /** What the editor last saw. A change made by someone else in between is never overwritten. */
        version: version.optional(),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = needAnywhere(ctx, 'catalog.manage');
      await needWhereSold(ctx, params.id);
      const versionId = newId('sv');
      const at = body.publishAt === null ? null : Math.max(body.publishAt, ctx.now);
      return {
        status: 201,
        body: { versionId, effectiveAt: at },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM services WHERE id = ${params.id} AND status <> 'retired')`),
          ...unchanged(params.id, body.version),
          ...(body.replaces ? dropDraft(params.id, body.replaces) : []),
          ...versionWrites(params.id, versionId, body.content, actor.userId, at),
          sql`UPDATE services SET status = CASE WHEN ${at === null ? 0 : 1} THEN 'published' ELSE status END, version = version + 1 WHERE id = ${params.id}`,
          ...(at === null ? [] : [bumpSchedule()]),
        ],
        audit: { action: at === null ? 'service.draft' : 'service.publish', target: params.id, detail: { versionId, effectiveAt: at } },
      };
    },
  });

  write(app, {
    path: '/v1/services/prices',
    tag: 'catalog',
    summary: 'Give many services new prices in one step, now or from a later time. Everything else about them stays',
    access: 'staff',
    maxBody: 400_000,
    body: () =>
      obj({
        services: z
          .array(
            obj({
              id,
              /** What the list showed. A service that changed since then stops the whole step. */
              version,
              priceMin: money,
              priceMax: money,
              options: z
                .array(obj({ id, priceDelta: z.number().int().min(-100_000_000).max(100_000_000) }))
                .max(30)
                .default([]),
            }),
          )
          .min(1)
          .max(100),
        publishAt: instant.nullable().default(null),
      }),
    handler: async (ctx, { body }) => {
      const actor = needAnywhere(ctx, 'catalog.manage');
      const ids = JSON.stringify(body.services.map((s) => s.id));
      if (new Set(body.services.map((s) => s.id)).size !== body.services.length) throw invalid('invalid_input');
      const [versions, options, sold] = (await ctx.db.many([
        sql`SELECT v.id, v.service_id, v.number, v.state, v.effective_at, v.price_type, s.status, s.version AS seen FROM service_versions v JOIN services s ON s.id = v.service_id
          WHERE s.id IN (SELECT value FROM json_each(${ids})) ORDER BY v.effective_at DESC, v.number DESC`,
        sql`SELECT o.* FROM service_options o JOIN service_versions v ON v.id = o.service_version_id WHERE v.state = 'published' AND v.service_id IN (SELECT value FROM json_each(${ids}))
          AND v.id = (SELECT x.id FROM service_versions x WHERE x.service_id = v.service_id AND x.state = 'published' ORDER BY x.effective_at DESC, x.number DESC LIMIT 1)`,
        sql`SELECT DISTINCT branch_id FROM service_branches WHERE service_id IN (SELECT value FROM json_each(${ids}))`,
      ])) as [
        { id: string; service_id: string; number: number; state: string; effective_at: number | null; price_type: string; status: string; seen: number }[],
        StoredOption[],
        { branch_id: string }[],
      ];
      for (const s of sold) need(ctx, 'catalog.manage', s.branch_id);
      const at = Math.max(body.publishAt ?? 0, ctx.now);
      const copies = body.services.map((s) => {
        const mine = versions.filter((v) => v.service_id === s.id);
        const [live] = mine.filter((v) => v.state === 'published');
        if (live?.status !== 'published') throw notFound();
        if (live.seen !== s.version) throw conflict('stale_version');
        // A draft or a planned version would bring the old price back as soon as it starts.
        if (mine.some((v) => v.state === 'draft' || (v.effective_at ?? 0) > ctx.now)) throw conflict('changes_waiting');
        if (s.priceMin > s.priceMax || (live.price_type === 'fixed' && s.priceMin !== s.priceMax)) throw invalid('price_order');
        const now = options.filter((o) => o.service_version_id === live.id);
        const extras = now.map((o) => ({
          groupKey: o.group_key,
          required: o.required === 1,
          priceDelta: s.options.find((x) => x.id === o.id)?.priceDelta ?? o.price_delta,
        }));
        if (s.options.some((x) => !now.some((o) => o.id === x.id))) throw conflict('stale_version');
        if (lowestPrice({ priceMin: s.priceMin, options: extras }) < 0) throw invalid('option_price_below_zero');
        return { from: live.id, to: newId('sv'), number: Math.max(...mine.map((v) => v.number)) + 1, at, min: s.priceMin, max: s.priceMax };
      });
      const deltas = new Map(body.services.flatMap((s) => s.options.map((o) => [o.id, o.priceDelta])));
      const seen = JSON.stringify(body.services.map((s) => ({ id: s.id, version: s.version })));
      return {
        body: { changed: copies.length, effectiveAt: at },
        write: [
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM json_each(${seen}) j JOIN services s ON s.id = j.value ->> 'id' AND s.version = j.value ->> 'version' AND s.status = 'published') = ${copies.length}`,
          ),
          ...copyVersions(copies, options, (o) => deltas.get(o.id) ?? o.price_delta, actor.userId),
          sql`UPDATE services SET version = version + 1 WHERE id IN (SELECT value FROM json_each(${ids}))`,
          bumpSchedule(),
        ],
        audit: body.services.map((s, i) => ({
          action: 'service.reprice',
          target: s.id,
          detail: { versionId: copies[i]?.to ?? '', priceMin: s.priceMin, priceMax: s.priceMax, effectiveAt: at },
        })),
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/drafts/:versionId/discard',
    tag: 'catalog',
    summary: 'Throw away a draft of a service that already has a published version',
    access: 'staff',
    params: () => z.object({ id, versionId: id }),
    handler: async (ctx, { params }) => {
      needAnywhere(ctx, 'catalog.manage');
      await needWhereSold(ctx, params.id);
      return {
        body: { ok: true },
        write: [
          guard('no_published_version', sql`EXISTS (SELECT 1 FROM service_versions WHERE service_id = ${params.id} AND state = 'published')`),
          ...dropDraft(params.id, params.versionId),
          sql`UPDATE services SET version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'service.discard_draft', target: params.id, detail: { versionId: params.versionId } },
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/publish',
    tag: 'catalog',
    summary: 'Publish a draft version now or at a later time',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ versionId: id, effectiveAt: instant.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'catalog.manage');
      await needWhereSold(ctx, params.id);
      const at = Math.max(body.effectiveAt ?? ctx.now, ctx.now);
      return {
        body: { effectiveAt: at },
        write: [
          guard(
            'not_found',
            sql`EXISTS (SELECT 1 FROM service_versions v JOIN services s ON s.id = v.service_id WHERE v.id = ${body.versionId} AND s.id = ${params.id} AND s.status <> 'retired')`,
          ),
          sql`UPDATE service_versions SET state = 'published', effective_at = ${at} WHERE id = ${body.versionId}`,
          sql`UPDATE services SET status = 'published', version = version + 1 WHERE id = ${params.id}`,
          bumpSchedule(),
        ],
        audit: { action: 'service.publish', target: params.id, detail: { versionId: body.versionId, effectiveAt: at } },
      };
    },
  });

  write(app, {
    path: '/v1/services/:id',
    method: 'patch',
    tag: 'catalog',
    summary: 'Change category, outlets or visibility. Retiring stops new sales and keeps history',
    access: 'staff',
    params: () => z.object({ id }),
    body: () =>
      obj({ categoryId: id.optional(), branchIds: z.array(id).max(50).optional(), status: z.enum(['draft', 'published', 'retired']).optional(), version: version.optional() }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'catalog.manage');
      const row = await ctx.db.one<{ sold: string }>(
        sql`SELECT (SELECT json_group_array(branch_id) FROM service_branches WHERE service_id = s.id) AS sold FROM services s WHERE s.id = ${params.id}`,
      );
      if (!row) throw notFound();
      // The menu is shared, but where a service is sold is decided by whoever manages that outlet.
      const sold = json<string[]>(row.sold, []);
      const wanted = [...new Set(body.branchIds ?? sold)];
      const added = wanted.filter((b) => !sold.includes(b));
      const removed = sold.filter((b) => !wanted.includes(b));
      // Category and visibility are the same in every outlet that sells it.
      const shared = body.categoryId !== undefined || body.status !== undefined;
      for (const b of [...added, ...removed, ...(shared ? sold : [])]) need(ctx, 'catalog.manage', b);
      return {
        body: { ok: true },
        write: [
          ...unchanged(params.id, body.version),
          ...(body.categoryId ? [sql`UPDATE services SET category_id = ${body.categoryId} WHERE id = ${params.id}`] : []),
          ...removed.map((b) => sql`DELETE FROM service_branches WHERE service_id = ${params.id} AND branch_id = ${b}`),
          ...added.map((b) => sql`INSERT INTO service_branches (service_id, branch_id) VALUES (${params.id}, ${b}) ON CONFLICT DO NOTHING`),
          ...(body.status === 'published'
            ? [guard('no_published_version', sql`EXISTS (SELECT 1 FROM service_versions WHERE service_id = ${params.id} AND state = 'published')`)]
            : []),
          sql`UPDATE services SET status = COALESCE(${body.status ?? null}, status), version = version + 1 WHERE id = ${params.id}`,
          bumpSchedule(),
        ],
        audit: { action: 'service.update', target: params.id, detail: { status: body.status ?? null } },
      };
    },
  });
}
