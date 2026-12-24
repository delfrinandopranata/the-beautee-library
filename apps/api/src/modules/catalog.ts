import { z } from 'zod';
import { type Ctx, needAnywhere } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type Statement, sql } from '../core/db.ts';
import { invalid, notFound } from '../core/errors.ts';
import { type App, id, instant, money, obj, read, required, text, write } from '../core/router.ts';
import { type BranchRow, currentPolicy } from './branches.ts';
import { bumpSchedule } from './scheduling-writes.ts';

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
  if (!branch) return { salon: org?.name ?? '', branches: list, branch: null, categories: [], services: [], specialists: [], policy: null, testimonials: [] };
  const [services, policy, rest] = await Promise.all([
    publishedServices(ctx, branch.id),
    currentPolicy(ctx, branch.id),
    ctx.db.many([
      sql`SELECT id, slug, name_id, name_en FROM categories ORDER BY sort, name_id`,
      sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${branch.id} ORDER BY weekday, opens`,
      sql`SELECT date_from AS dateFrom, date_to AS dateTo, reason_id AS reasonId, reason_en AS reasonEn FROM branch_closures WHERE branch_id = ${branch.id} AND date_to >= date('now') ORDER BY date_from LIMIT 10`,
      sql`SELECT feature FROM branch_features WHERE branch_id = ${branch.id} AND enabled = 1`,
      sql`SELECT st.id, st.name, st.slug, st.title_id, st.title_en, st.bio_id, st.bio_en, st.languages, st.specialties,
            (SELECT json_group_array(service_id) FROM staff_skills k WHERE k.staff_id = st.id AND k.branch_id = ${branch.id} AND k.valid_from <= date('now') AND (k.valid_to IS NULL OR k.valid_to >= date('now'))) AS services,
            (SELECT json_group_array(DISTINCT weekday) FROM roster_rules r WHERE r.staff_id = st.id AND r.branch_id = ${branch.id} AND r.kind = 'work' AND (r.valid_to IS NULL OR r.valid_to >= date('now'))) AS days,
            (SELECT json_group_array(json_object('id', id, 'altId', alt_id, 'altEn', alt_en)) FROM photos p WHERE p.staff_id = st.id AND p.state = 'published') AS photos
          FROM staff st JOIN assignments a ON a.resource_id = st.id AND a.branch_id = ${branch.id} AND a.active = 1
          WHERE st.status = 'active' AND st.profile_state = 'published' ORDER BY st.name`,
      sql`SELECT rating, body, display_name AS name, created_at AS at FROM reviews WHERE branch_id = ${branch.id} AND state = 'approved' AND private = 0 AND body <> '' ORDER BY created_at DESC LIMIT 6`,
    ]),
  ]);
  const [categories, hours, closures, features, specialists, testimonials] = rest as [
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
  ];
  const on = features.map((f) => f.feature);
  return {
    salon: org?.name ?? '',
    branches: list,
    branch: {
      id: branch.id,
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
    testimonials,
  };
}

const needSchema = obj({ kind: z.enum(UNIT_KINDS), capability: z.string().trim().max(40).nullable().default(null) });
export const versionInput = obj({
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
    .array(obj({ kind: z.enum(STAGE_KINDS), nameId: required(80), nameEn: required(80), minutes: z.number().int().min(1).max(720), needs: z.array(needSchema).max(5) }))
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
});

function versionWrites(serviceId: string, versionId: string, v: z.output<typeof versionInput>, by: string, publishAt: number | null): (Statement | Guard)[] {
  if (v.priceMin > v.priceMax || (v.priceType === 'fixed' && v.priceMin !== v.priceMax)) throw invalid('price_order');
  if (!v.stages.some((s) => s.needs.some((n) => n.kind === 'person'))) throw invalid('stage_needs_person');
  const lead = v.stages.findIndex((s) => s.kind === 'cleanup');
  if (lead === 0 || (lead > 0 && v.stages.slice(lead).some((s) => s.kind !== 'cleanup'))) throw invalid('cleanup_last');
  const minutes = v.stages.filter((s) => s.kind !== 'cleanup').reduce((a, s) => a + s.minutes, 0);
  if (minutes < 5 || minutes > 720) throw invalid('duration_range');
  const keys = new Map(v.options.map((o) => [o.key, newId('opt')]));
  if (keys.size !== v.options.length) throw invalid('option_key_repeated');
  for (const o of v.options) if (!v.stages.some((s) => s.kind === o.stageKind) && o.minutesDelta > 0) throw invalid('option_stage_missing');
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

const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80);

export function catalogRoutes(app: App): void {
  read(app, {
    path: '/v1/catalog',
    tag: 'catalog',
    summary: 'Published services, specialists and terms of an open outlet',
    access: 'public',
    query: z.object({ branch: slug.optional() }),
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
          sql: `SELECT sv.*, s.slug, s.status, s.category_id, ${CHILDREN} FROM service_versions sv JOIN services s ON s.id = sv.service_id ORDER BY sv.number DESC LIMIT 500`,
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
    body: obj({ slug, nameId: required(60), nameEn: required(60), sort: z.number().int().min(0).max(999).default(0) }),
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
    path: '/v1/categories/:id',
    method: 'put',
    tag: 'catalog',
    summary: 'Rename or reorder a category',
    access: 'staff',
    params: z.object({ id }),
    body: obj({ nameId: required(60), nameEn: required(60), sort: z.number().int().min(0).max(999) }),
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
    summary: 'Add a service as a draft',
    access: 'staff',
    body: obj({ slug, categoryId: id, branchIds: z.array(id).max(50), content: versionInput }),
    handler: async (ctx, { body }) => {
      const actor = needAnywhere(ctx, 'catalog.manage');
      const serviceId = newId('svc');
      const versionId = newId('sv');
      return {
        status: 201,
        body: { id: serviceId, versionId },
        write: [
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM services WHERE slug = ${body.slug})`),
          insert('services', { id: serviceId, category_id: body.categoryId, slug: body.slug }),
          ...insertMany(
            'service_branches',
            ['service_id', 'branch_id'],
            [...new Set(body.branchIds)].map((b) => [serviceId, b]),
          ),
          ...versionWrites(serviceId, versionId, body.content, actor.userId, null),
        ],
        audit: { action: 'service.create', target: serviceId },
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/versions',
    tag: 'catalog',
    summary: 'Save a new version. Earlier versions stay attached to past visits',
    access: 'staff',
    params: z.object({ id }),
    body: obj({ content: versionInput, publishAt: instant.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      const actor = needAnywhere(ctx, 'catalog.manage');
      const versionId = newId('sv');
      const at = body.publishAt === null ? null : Math.max(body.publishAt, ctx.now);
      return {
        status: 201,
        body: { versionId, effectiveAt: at },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM services WHERE id = ${params.id} AND status <> 'retired')`),
          ...versionWrites(params.id, versionId, body.content, actor.userId, at),
          ...(at === null ? [] : [sql`UPDATE services SET status = 'published', version = version + 1 WHERE id = ${params.id}`]),
          bumpSchedule(),
        ],
        audit: { action: at === null ? 'service.draft' : 'service.publish', target: params.id, detail: { versionId, effectiveAt: at } },
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/publish',
    tag: 'catalog',
    summary: 'Publish a draft version now or at a later time',
    access: 'staff',
    params: z.object({ id }),
    body: obj({ versionId: id, effectiveAt: instant.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'catalog.manage');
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
    params: z.object({ id }),
    body: obj({ categoryId: id.optional(), branchIds: z.array(id).max(50).optional(), status: z.enum(['draft', 'published', 'retired']).optional() }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'catalog.manage');
      const row = await ctx.db.one(sql`SELECT 1 FROM services WHERE id = ${params.id}`);
      if (!row) throw notFound();
      return {
        body: { ok: true },
        write: [
          ...(body.categoryId ? [sql`UPDATE services SET category_id = ${body.categoryId} WHERE id = ${params.id}`] : []),
          ...(body.branchIds
            ? [
                sql`DELETE FROM service_branches WHERE service_id = ${params.id}`,
                ...insertMany(
                  'service_branches',
                  ['service_id', 'branch_id'],
                  [...new Set(body.branchIds)].map((b) => [params.id, b]),
                ),
              ]
            : []),
          ...(body.status === 'published'
            ? [guard('no_published_version', sql`EXISTS (SELECT 1 FROM service_versions WHERE service_id = ${params.id} AND state = 'published')`)]
            : []),
          ...(body.status ? [sql`UPDATE services SET status = ${body.status}, version = version + 1 WHERE id = ${params.id}`] : []),
          bumpSchedule(),
        ],
        audit: { action: 'service.update', target: params.id, detail: { status: body.status ?? null } },
      };
    },
  });
}
