import { bps, priceSale, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, json, type SqlValue, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, instant, lazy, minuteOfDay, money, obj, read, required, shown, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { DAY } from './shared.ts';

const at = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));

const terms = lazy(() => ({
  type: z.enum(['fixed', 'percent']),
  value: z.number().int().min(1).max(100_000_000),
  cap: money.min(1).nullable(),
  // An empty list would read as every service.
  serviceIds: z.array(id).min(1).max(40).nullable(),
}));
const content = lazy(() =>
  obj({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{3,20}$/),
    nameId: required(80),
    nameEn: required(80),
    ...terms(),
    minSpend: money.default(0),
    priority: z.number().int().min(1).max(999).default(100),
    stackable: z.boolean().default(false),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable(),
    minuteFrom: minuteOfDay.nullable(),
    minuteTo: minuteOfDay.nullable(),
    startsAt: instant,
    endsAt: instant,
    maxUses: z.number().int().min(1).max(100_000).nullable(),
    perClient: z.number().int().min(1).max(1000).nullable(),
  }),
);
type Content = z.output<ReturnType<typeof content>>;

function check(c: Content): void {
  if (c.startsAt >= c.endsAt) throw invalid('promo_dates');
  if (c.type === 'percent' && c.value > 10_000) throw invalid('promo_percent');
  if ((c.minuteFrom === null) !== (c.minuteTo === null) || (c.minuteFrom !== null && c.minuteTo !== null && c.minuteFrom >= c.minuteTo)) throw invalid('promo_hours');
}

const row = (branchId: string, c: Content): Record<string, SqlValue> => ({
  code: c.code,
  name_id: c.nameId,
  name_en: c.nameEn,
  branch_id: branchId,
  type: c.type,
  value: c.value,
  cap: c.type === 'percent' ? c.cap : null,
  min_spend: c.minSpend,
  priority: c.priority,
  stackable: c.stackable ? 1 : 0,
  service_ids: c.serviceIds?.length ? JSON.stringify(c.serviceIds) : null,
  weekdays: c.weekdays && c.weekdays.length < 7 ? JSON.stringify(c.weekdays) : null,
  minute_from: c.minuteFrom,
  minute_to: c.minuteTo,
  starts_at: c.startsAt,
  ends_at: c.endsAt,
  max_uses: c.maxUses,
  per_client: c.perClient,
});

interface PromoRow {
  id: string;
  code: string;
  name_id: string;
  name_en: string;
  branch_id: string | null;
  type: 'fixed' | 'percent';
  value: number;
  cap: number | null;
  min_spend: number;
  priority: number;
  stackable: number;
  service_ids: string | null;
  weekdays: string | null;
  minute_from: number | null;
  minute_to: number | null;
  starts_at: number;
  ends_at: number;
  max_uses: number | null;
  per_client: number | null;
  state: 'draft' | 'active' | 'ended';
  uses: number;
  given: number;
}

const view = (p: PromoRow, now: number) => ({
  id: p.id,
  code: p.code,
  name: { id: p.name_id, en: p.name_en },
  everywhere: p.branch_id === null,
  type: p.type,
  value: p.value,
  cap: p.cap,
  minSpend: p.min_spend,
  priority: p.priority,
  stackable: p.stackable === 1,
  serviceIds: json<string[] | null>(p.service_ids, null),
  weekdays: json<number[] | null>(p.weekdays, null),
  minuteFrom: p.minute_from,
  minuteTo: p.minute_to,
  startsAt: p.starts_at,
  endsAt: p.ends_at,
  maxUses: p.max_uses,
  perClient: p.per_client,
  state: p.state === 'active' && p.ends_at <= now ? 'ended' : p.state,
  uses: p.uses,
  given: p.given,
});

/** Someone else's code is a clear message, not a database error. */
const free = (code: string, except: string) => guard('promo_code_taken', sql`NOT EXISTS (SELECT 1 FROM promotions WHERE code = ${code} COLLATE NOCASE AND id <> ${except})`);

export function promotionRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/promotions',
    tag: 'marketing',
    summary: 'Promotion codes with their limits and use so far',
    access: 'staff',
    params: at,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const found = await ctx.db.all<PromoRow>(sql`
        SELECT p.*, (SELECT COUNT(*) FROM promo_uses u WHERE u.promotion_id = p.id AND u.released_at IS NULL) AS uses,
          (SELECT COALESCE(SUM(amount),0) FROM promo_uses u WHERE u.promotion_id = p.id AND u.released_at IS NULL) AS given
        FROM promotions p WHERE p.branch_id = ${params.branchId} OR p.branch_id IS NULL ORDER BY p.created_at DESC, p.id DESC LIMIT ${query.shown + 1}`);
      const { rows, more } = cut(found, query.shown);
      return { items: rows.map((p) => view(p, ctx.now)), more };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/promotions',
    tag: 'marketing',
    summary: 'Prepare a promotion code. It cannot be used until it is switched on',
    access: 'staff',
    params: at,
    body: content,
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      check(body);
      const promoId = newId('pro');
      const r = { id: promoId, ...row(params.branchId, body), created_by: ctx.actor.id, created_at: ctx.now };
      const keys = Object.keys(r);
      return {
        status: 201,
        body: { id: promoId },
        write: [free(body.code, promoId), { sql: `INSERT INTO promotions (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, args: Object.values(r) }],
        audit: { action: 'promotion.create', target: promoId, branchId: params.branchId, detail: { type: body.type, value: body.value } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/promotions/:id',
    method: 'put',
    tag: 'marketing',
    summary: 'Change a promotion code before it is switched on',
    access: 'staff',
    params: one,
    body: content,
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      check(body);
      const r = row(params.branchId, body);
      const keys = Object.keys(r);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM promotions WHERE id = ${params.id} AND branch_id = ${params.branchId})`),
          // Clients may already hold a live code, so its terms never change. More days or more uses take nothing from them: see /extend.
          guard('promo_live', sql`(SELECT state FROM promotions WHERE id = ${params.id}) = 'draft'`),
          free(body.code, params.id),
          { sql: `UPDATE promotions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, args: [...Object.values(r), params.id] },
        ],
        audit: { action: 'promotion.update', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/promotions/:id/state',
    tag: 'marketing',
    summary: 'Switch a promotion code on or end it for good',
    access: 'staff',
    params: one,
    body: () => obj({ to: z.enum(['active', 'ended']) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      return {
        body: { state: body.to },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM promotions WHERE id = ${params.id} AND branch_id = ${params.branchId})`),
          guard(
            'invalid_transition',
            body.to === 'active'
              ? sql`(SELECT state FROM promotions WHERE id = ${params.id}) = 'draft' AND (SELECT ends_at FROM promotions WHERE id = ${params.id}) > ${ctx.now}`
              : sql`(SELECT state FROM promotions WHERE id = ${params.id}) IN ('draft','active')`,
          ),
          sql`UPDATE promotions SET state = ${body.to} WHERE id = ${params.id}`,
        ],
        audit: { action: `promotion.${body.to}`, target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/promotions/:id/extend',
    tag: 'marketing',
    summary: 'Give a live code more days or more uses, never fewer',
    access: 'staff',
    params: one,
    body: () => obj({ endsAt: instant, maxUses: z.number().int().min(1).max(100_000).nullable() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const p = await ctx.db.one<Pick<PromoRow, 'state' | 'ends_at' | 'max_uses'>>(
        sql`SELECT state, ends_at, max_uses FROM promotions WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!p) throw notFound();
      if (p.state !== 'active' || p.ends_at <= ctx.now) throw conflict('promo_not_live');
      const fewer = p.max_uses === null ? body.maxUses !== null : body.maxUses !== null && body.maxUses < p.max_uses;
      if (fewer || body.endsAt < p.ends_at) throw invalid('promo_only_more');
      return {
        body: { ok: true },
        write: [
          guard('promo_not_live', sql`(SELECT state FROM promotions WHERE id = ${params.id}) = 'active'`),
          // Two managers may do this at once, and neither may take back what the other gave.
          guard('stale_version', sql`EXISTS (SELECT 1 FROM promotions WHERE id = ${params.id} AND ends_at = ${p.ends_at} AND max_uses IS ${p.max_uses})`),
          sql`UPDATE promotions SET ends_at = ${body.endsAt}, max_uses = ${body.maxUses} WHERE id = ${params.id}`,
        ],
        audit: { action: 'promotion.extend', target: params.id, branchId: params.branchId, detail: { endsAt: body.endsAt, maxUses: body.maxUses } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/promotions/preview',
    post: true,
    tag: 'marketing',
    summary: 'What a discount leaves for each service after product and commission',
    access: 'staff',
    params: at,
    body: () => obj(terms()),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      if (body.type === 'percent' && body.value > 10_000) throw invalid('promo_percent');
      return { items: await contribution(ctx, params.branchId, body), days: COST_DAYS };
    },
  });
}

const COST_DAYS = 180;

async function contribution(ctx: Ctx, branchId: string, d: { type: 'fixed' | 'percent'; value: number; cap: number | null; serviceIds: string[] | null }) {
  const b = await getBranch(ctx, branchId);
  const today = toLocal(ctx.now, b.time_zone).date;
  const only = d.serviceIds?.length ? JSON.stringify(d.serviceIds) : null;
  const rows = await ctx.db.all<{
    id: string;
    name_id: string;
    name_en: string;
    price: number;
    visits: number;
    cost: number | null;
    unknown: number;
    rate: number | null;
  }>(sql`
    SELECT s.id, sv.name_id, sv.name_en, sv.price_min AS price,
      (SELECT COUNT(DISTINCT visit_id) FROM consumptions c WHERE c.branch_id = ${b.id} AND c.at > ${ctx.now - COST_DAYS * DAY} AND c.service_id = s.id) AS visits,
      (SELECT SUM(cost) FROM consumptions c WHERE c.branch_id = ${b.id} AND c.at > ${ctx.now - COST_DAYS * DAY} AND c.service_id = s.id) AS cost,
      (SELECT COUNT(*) FROM consumptions c WHERE c.branch_id = ${b.id} AND c.at > ${ctx.now - COST_DAYS * DAY} AND c.service_id = s.id AND c.cost IS NULL) AS unknown,
      COALESCE((SELECT CASE WHEN r.ended = 0 THEN r.rate_bps END FROM commission_rules r WHERE r.branch_id = ${b.id} AND r.applies = 'service' AND r.staff_id IS NULL AND r.ref_id = s.id
          AND r.effective_from <= ${today} ORDER BY r.effective_from DESC, r.created_at DESC, r.rowid DESC LIMIT 1),
        (SELECT CASE WHEN r.ended = 0 THEN r.rate_bps END FROM commission_rules r WHERE r.branch_id = ${b.id} AND r.applies = 'service' AND r.staff_id IS NULL AND r.ref_id IS NULL
          AND r.effective_from <= ${today} ORDER BY r.effective_from DESC, r.created_at DESC, r.rowid DESC LIMIT 1)) AS rate
    FROM service_branches sb JOIN services s ON s.id = sb.service_id AND s.status = 'published'
      JOIN service_versions sv ON sv.id = (SELECT id FROM service_versions x WHERE x.service_id = s.id AND x.state = 'published' AND x.effective_at <= ${ctx.now} ORDER BY x.effective_at DESC, x.number DESC LIMIT 1)
    WHERE sb.branch_id = ${b.id} AND (${only} IS NULL OR s.id IN (SELECT value FROM json_each(COALESCE(${only}, '[]')))) ORDER BY sv.name_id LIMIT 40`);
  return rows.map((r) => {
    const sale = priceSale(
      [{ id: r.id, kind: 'service', amount: r.price }],
      [{ id: 'preview', priority: 1, type: d.type, value: d.value, cap: d.type === 'percent' ? d.cap : null }],
      {
        rateBps: b.tax_bps,
        inclusive: b.tax_inclusive === 1,
      },
    );
    // Without any recorded product use the cost is unknown, not zero.
    const known = r.unknown === 0 && r.visits > 0;
    const cost = known ? Math.round((r.cost ?? 0) / r.visits) : 0;
    const commission = bps(sale.earned, r.rate ?? 0);
    return {
      id: r.id,
      name: { id: r.name_id, en: r.name_en },
      price: r.price,
      discount: sale.discount,
      net: sale.earned,
      contribution: known ? sale.earned - cost - commission : null,
    };
  });
}

/** Used by campaigns: only a live code of this outlet, or one that covers every outlet, may be attached. */
/** A code may only go out with a message while it can still be used at the moment the message leaves. */
export async function livePromotion(ctx: Ctx, branchId: string, promoId: string, sendAt: number | null): Promise<void> {
  const p = await ctx.db.one<{ state: string; ends_at: number }>(
    sql`SELECT state, ends_at FROM promotions WHERE id = ${promoId} AND (branch_id = ${branchId} OR branch_id IS NULL)`,
  );
  if (!p) throw notFound();
  if (p.state !== 'active' || p.ends_at <= ctx.now) throw conflict('promo_not_live');
  if (p.ends_at <= (sendAt ?? 0)) throw conflict('promo_ends_first');
}
