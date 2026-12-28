import * as z from 'zod';
import { branchesFor, type Ctx, need, needAnywhere } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, type SqlValue, sql } from '../../core/db.ts';
import { forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, lazy, money, obj, read, required, write } from '../../core/router.ts';

const packagePlan = lazy(() =>
  obj({
    kind: z.literal('package'),
    nameId: required(80),
    nameEn: required(80),
    price: money.min(1),
    serviceIds: z.array(id).min(1).max(50),
    branchIds: z.array(id).min(1).max(50),
    visits: z.number().int().min(1).max(100),
    validDays: z.number().int().min(1).max(1095),
  }),
);
const membershipPlan = lazy(() =>
  obj({
    kind: z.literal('membership'),
    nameId: required(80),
    nameEn: required(80),
    price: money.min(1),
    periodDays: z.number().int().min(1).max(366),
    serviceDiscountBps: z.number().int().min(0).max(10_000),
    termsId: required(2000),
    termsEn: required(2000),
  }),
);

/** A membership counts in every outlet, so deciding about one takes the permission in all of them. */
async function everywhere(ctx: Ctx): Promise<boolean> {
  const mine = branchesFor(ctx, 'plans.manage');
  return mine === null || !(await ctx.db.one(sql`SELECT 1 FROM branches WHERE id NOT IN (SELECT value FROM json_each(${JSON.stringify(mine)})) LIMIT 1`));
}

export function planRoutes(app: App): void {
  read(app, {
    path: '/v1/plans',
    tag: 'prepaid',
    summary: 'Package and membership plans with the services they cover',
    access: 'staff',
    handler: async (ctx) => {
      needAnywhere(ctx, 'plans.manage');
      const [packages, memberships, services, branches] = await ctx.db.many([
        sql`SELECT p.id, p.name_id AS nameId, p.name_en AS nameEn, p.service_ids AS serviceIds, p.branch_ids AS branchIds, p.visits, p.price, p.valid_days AS validDays, p.state,
              (SELECT COUNT(*) FROM packages x WHERE x.plan_id = p.id) AS sold FROM package_plans p ORDER BY p.state = 'retired', p.created_at DESC LIMIT 200`,
        sql`SELECT m.id, m.name_id AS nameId, m.name_en AS nameEn, m.price, m.period_days AS periodDays, m.service_discount_bps AS serviceDiscountBps, m.terms_id AS termsId, m.terms_en AS termsEn, m.state,
              (SELECT COUNT(*) FROM memberships x WHERE x.plan_id = m.id) AS sold FROM membership_plans m ORDER BY m.state = 'retired', m.name_id LIMIT 200`,
        sql`SELECT s.id, v.name_id AS nameId, v.name_en AS nameEn, s.status = 'published' AS offered FROM services s JOIN service_versions v ON v.id = (SELECT id FROM service_versions x WHERE x.service_id = s.id AND x.state = 'published' ORDER BY x.number DESC LIMIT 1)
          ORDER BY v.name_id LIMIT 300`,
        sql`SELECT id, name FROM branches ORDER BY name`,
      ]);
      return {
        everywhere: await everywhere(ctx),
        packages: (packages as { serviceIds: string; branchIds: string }[]).map((p) => ({
          ...p,
          serviceIds: json<string[]>(p.serviceIds, []),
          branchIds: json<string[]>(p.branchIds, []),
        })),
        memberships,
        services: (services as { offered: number }[]).map((s) => ({ ...s, offered: s.offered === 1 })),
        branches,
      };
    },
  });

  const terms = () => z.discriminatedUnion('kind', [packagePlan(), membershipPlan()]);
  /** The row for a plan, once the caller may decide about every outlet where it counts. */
  const rowOf = async (ctx: Ctx, body: z.output<ReturnType<typeof terms>>): Promise<Record<string, SqlValue>> => {
    needAnywhere(ctx, 'plans.manage');
    if (body.kind === 'membership') {
      if (!(await everywhere(ctx))) throw forbidden();
      return {
        name_id: body.nameId,
        name_en: body.nameEn,
        price: body.price,
        period_days: body.periodDays,
        service_discount_bps: body.serviceDiscountBps,
        terms_id: body.termsId,
        terms_en: body.termsEn,
      };
    }
    for (const b of body.branchIds) need(ctx, 'plans.manage', b);
    const known = await ctx.db.one<{ n: number }>(sql`SELECT COUNT(*) AS n FROM services WHERE id IN (SELECT value FROM json_each(${JSON.stringify(body.serviceIds)}))`);
    if (known?.n !== new Set(body.serviceIds).size) throw invalid('invalid_reference');
    return {
      name_id: body.nameId,
      name_en: body.nameEn,
      service_ids: JSON.stringify(body.serviceIds),
      branch_ids: JSON.stringify(body.branchIds),
      visits: body.visits,
      price: body.price,
      valid_days: body.validDays,
    };
  };

  write(app, {
    path: '/v1/plans',
    tag: 'prepaid',
    summary: 'Create a package or membership plan as a draft. What a client bought keeps its own terms',
    access: 'staff',
    body: terms,
    handler: async (ctx, { body }) => {
      const row = await rowOf(ctx, body);
      const planId = newId('pln');
      return {
        status: 201,
        body: { id: planId },
        write: [body.kind === 'membership' ? insert('membership_plans', { id: planId, ...row }) : insert('package_plans', { id: planId, ...row, created_at: ctx.now })],
        audit: { action: 'plan.create', target: planId, detail: { kind: body.kind, price: body.price } },
      };
    },
  });

  write(app, {
    path: '/v1/plans/:id',
    method: 'put',
    tag: 'prepaid',
    summary: 'Change a plan that has never been on sale',
    access: 'staff',
    params: () => z.object({ id }),
    body: terms,
    handler: async (ctx, { params, body }) => {
      const row = await rowOf(ctx, body);
      const table = body.kind === 'membership' ? 'membership_plans' : 'package_plans';
      const old = await ctx.db.one<{ branch_ids?: string }>({ sql: `SELECT * FROM ${table} WHERE id = ?`, args: [params.id] });
      if (!old) throw notFound();
      // It may also have been meant for an outlet that someone else manages.
      for (const b of json<string[]>(old.branch_ids ?? '[]', [])) need(ctx, 'plans.manage', b);
      const keys = Object.keys(row);
      return {
        body: { ok: true },
        write: [
          guard('plan_on_sale', { sql: `(SELECT state FROM ${table} WHERE id = ?) = 'draft'`, args: [params.id] }),
          { sql: `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, args: [...Object.values(row), params.id] },
        ],
        audit: { action: 'plan.update', target: params.id, detail: { kind: body.kind, price: body.price } },
      };
    },
  });

  write(app, {
    path: '/v1/plans/:id/state',
    tag: 'prepaid',
    summary: 'Put a plan on sale or retire it. Retiring never touches what was already sold',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ kind: z.enum(['package', 'membership']), state: z.enum(['active', 'retired']) }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'plans.manage');
      if (body.kind === 'membership' && !(await everywhere(ctx))) throw forbidden();
      const plan = body.kind === 'package' ? await ctx.db.one<{ branch_ids: string }>(sql`SELECT branch_ids FROM package_plans WHERE id = ${params.id}`) : null;
      for (const b of json<string[]>(plan?.branch_ids ?? '[]', [])) need(ctx, 'plans.manage', b);
      const from = body.state === 'active' ? 'draft' : 'active';
      return {
        body: { state: body.state },
        write:
          body.kind === 'package'
            ? [
                guard('invalid_transition', sql`(SELECT state FROM package_plans WHERE id = ${params.id}) IN (${from}, 'draft')`),
                sql`UPDATE package_plans SET state = ${body.state} WHERE id = ${params.id}`,
              ]
            : [
                guard('invalid_transition', sql`(SELECT state FROM membership_plans WHERE id = ${params.id}) IN (${from}, 'draft')`),
                sql`UPDATE membership_plans SET state = ${body.state} WHERE id = ${params.id}`,
              ],
        audit: { action: `plan.${body.state}`, target: params.id },
      };
    },
  });
}
