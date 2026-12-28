import * as z from 'zod';
import { type Ctx, need, needAnywhere } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, sql } from '../../core/db.ts';
import { invalid } from '../../core/errors.ts';
import { type App, id, obj, read, write } from '../../core/router.ts';
import { branchParam, quantity } from './products.ts';

export interface RecipeLine {
  productId: string;
  qty: number;
  stageKind: 'prep' | 'hands_on' | 'processing' | 'rinse' | 'cleanup';
  /**
   * Only when this variation was chosen. Its Indonesian name is kept as well, because publishing a
   * service again gives its variations new ids.
   */
  optionId?: string | null;
  optionName?: string | null;
}
interface RecipeRow {
  id: string;
  service_id: string;
  number: number;
  lines: string;
  effective_at: number;
}

/** The recipe each service followed at one moment. */
export async function recipesAt(ctx: Ctx, serviceIds: readonly string[], at: number): Promise<Map<string, { id: string; lines: RecipeLine[] }>> {
  const rows = await ctx.db.all<RecipeRow>(sql`
    SELECT r.* FROM recipes r WHERE r.service_id IN (SELECT value FROM json_each(${JSON.stringify([...new Set(serviceIds)])}))
      AND r.number = (SELECT MAX(number) FROM recipes WHERE service_id = r.service_id AND effective_at <= ${at})`);
  return new Map(rows.map((r) => [r.service_id, { id: r.id, lines: json<RecipeLine[]>(r.lines, []) }]));
}

/** The lines that apply to a service with these variations. A republished variation is still found by its name. */
export const chosenLines = (lines: readonly RecipeLine[], ids: readonly string[], names: readonly string[]): RecipeLine[] =>
  lines.filter((l) => !l.optionName || (l.optionId && ids.includes(l.optionId)) || names.includes(l.optionName));

export function recipeRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/stock/recipes',
    tag: 'stock',
    summary: 'Services of an outlet with their recipe, the expected cost and what recent visits really used',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ days: z.coerce.number().int().min(1).max(366).default(90) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.manage', params.branchId);
      const since = ctx.now - query.days * 86_400;
      const [services, options, recipes, costs, used, waste] = (await ctx.db.many([
        sql`SELECT s.id, v.id AS versionId, v.name_id, v.name_en,
              (SELECT json_group_array(DISTINCT kind) FROM service_stages WHERE service_version_id = v.id) AS stages
            FROM services s JOIN service_branches b ON b.service_id = s.id AND b.branch_id = ${params.branchId}
            JOIN service_versions v ON v.id = (SELECT id FROM service_versions WHERE service_id = s.id AND state = 'published' ORDER BY effective_at DESC, number DESC LIMIT 1)
            WHERE s.status = 'published' ORDER BY v.name_id`,
        sql`SELECT o.id, o.service_version_id AS versionId, o.name_id, o.name_en FROM service_options o
            WHERE o.service_version_id IN (SELECT v.id FROM services s JOIN service_branches b ON b.service_id = s.id AND b.branch_id = ${params.branchId}
              JOIN service_versions v ON v.id = (SELECT id FROM service_versions WHERE service_id = s.id AND state = 'published' ORDER BY effective_at DESC, number DESC LIMIT 1)) ORDER BY o.sort`,
        sql`SELECT r.* FROM recipes r WHERE r.number = (SELECT MAX(number) FROM recipes WHERE service_id = r.service_id)`,
        // The newest known purchase cost of a product.
        sql`SELECT product_id AS productId, cost_per_1000 AS cost FROM lots l WHERE created_at = (SELECT MAX(created_at) FROM lots WHERE product_id = l.product_id) GROUP BY product_id`,
        sql`SELECT service_id AS serviceId, COUNT(DISTINCT visit_id) AS visits, SUM(cost) AS cost, SUM(cost IS NULL) AS unknown FROM consumptions
            WHERE branch_id = ${params.branchId} AND at >= ${since} GROUP BY service_id`,
        sql`SELECT i.service_id AS serviceId, SUM(-sign(m.qty) * m.cost) AS cost, SUM(m.cost IS NULL) AS unknown FROM usage_sheets u JOIN visit_items i ON i.id = u.item_id
            JOIN stock_moves m ON m.kind = 'waste' AND m.source >= 'usage:' || u.item_id || ':' AND m.source < 'usage:' || u.item_id || ';'
            WHERE u.branch_id = ${params.branchId} AND u.at >= ${since} AND u.waste <> '[]' GROUP BY i.service_id`,
      ])) as [
        { id: string; versionId: string; name_id: string; name_en: string; stages: string }[],
        { id: string; versionId: string; name_id: string; name_en: string }[],
        RecipeRow[],
        { productId: string; cost: number | null }[],
        { serviceId: string; visits: number; cost: number | null; unknown: number }[],
        { serviceId: string; cost: number | null; unknown: number }[],
      ];
      return {
        costs,
        services: services.map((s) => {
          const recipe = recipes.find((r) => r.service_id === s.id);
          const own = options.filter((o) => o.versionId === s.versionId);
          const lines = json<RecipeLine[]>(recipe?.lines, []).map((l) => {
            const option = l.optionName ? own.find((o) => o.id === l.optionId || o.name_id === l.optionName) : undefined;
            const per = costs.find((c) => c.productId === l.productId)?.cost ?? null;
            return { ...l, optionId: option?.id ?? null, optionGone: Boolean(l.optionName && !option), cost: per === null ? null : Math.round((per * l.qty) / 1000) };
          });
          // Variations add to the basic service, so the expected cost covers what every client gets.
          const base = lines.filter((l) => !l.optionName);
          const actual = used.find((u) => u.serviceId === s.id);
          const thrown = waste.find((u) => u.serviceId === s.id);
          return {
            id: s.id,
            name: { id: s.name_id, en: s.name_en },
            stages: json<string[]>(s.stages, []),
            options: own.map((o) => ({ id: o.id, name: { id: o.name_id, en: o.name_en } })),
            recipe: recipe ? { number: recipe.number, effectiveAt: recipe.effective_at, lines } : null,
            expectedCost: base.length === 0 || base.some((l) => l.cost === null) ? null : base.reduce((a, l) => a + (l.cost ?? 0), 0),
            actual: actual
              ? {
                  visits: actual.visits,
                  average: actual.unknown || thrown?.unknown ? null : Math.round(((actual.cost ?? 0) + (thrown?.cost ?? 0)) / actual.visits),
                  waste: thrown?.unknown ? null : (thrown?.cost ?? 0),
                }
              : null,
          };
        }),
      };
    },
  });

  write(app, {
    path: '/v1/services/:id/recipes',
    tag: 'stock',
    summary: 'Save a new recipe for a service. Visits already started keep the recipe they began with',
    access: 'staff',
    params: () => z.object({ id }),
    body: () =>
      obj({
        /** The recipe number this change is based on, or 0 for the first. */
        basedOn: z.number().int().min(0),
        lines: z
          .array(obj({ productId: id, qty: quantity(), stageKind: z.enum(['prep', 'hands_on', 'processing', 'rinse', 'cleanup']), optionId: id.nullable().default(null) }))
          .max(40),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = needAnywhere(ctx, 'stock.manage');
      if (new Set(body.lines.map((l) => `${l.productId}:${l.stageKind}:${l.optionId}`)).size !== body.lines.length) throw invalid('product_repeated');
      const optionIds = body.lines.flatMap((l) => (l.optionId ? [l.optionId] : []));
      const options = await ctx.db.all<{ id: string; name_id: string }>(
        sql`SELECT o.id, o.name_id FROM service_options o JOIN service_versions v ON v.id = o.service_version_id WHERE v.service_id = ${params.id} AND o.id IN (SELECT value FROM json_each(${JSON.stringify(optionIds)}))`,
      );
      const lines = body.lines.map((l): RecipeLine => {
        const option = options.find((o) => o.id === l.optionId);
        if (l.optionId && !option) throw invalid('option_unavailable');
        return { productId: l.productId, qty: l.qty, stageKind: l.stageKind, ...(option ? { optionId: option.id, optionName: option.name_id } : {}) };
      });
      const products = [...new Set(lines.map((l) => l.productId))];
      const recipeId = newId('rcp');
      return {
        status: 201,
        body: { id: recipeId, number: body.basedOn + 1 },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM services WHERE id = ${params.id})`),
          guard('stale_version', sql`(SELECT COALESCE(MAX(number), 0) FROM recipes WHERE service_id = ${params.id}) = ${body.basedOn}`),
          guard(
            'product_retired',
            sql`(SELECT COUNT(*) FROM products WHERE status = 'active' AND kind <> 'retail' AND id IN (SELECT value FROM json_each(${JSON.stringify(products)}))) = ${products.length}`,
          ),
          insert('recipes', { id: recipeId, service_id: params.id, number: body.basedOn + 1, lines: JSON.stringify(lines), effective_at: ctx.now, created_by: actor.userId }),
        ],
        audit: { action: 'recipe.save', target: params.id, detail: { number: body.basedOn + 1, lines: lines.length } },
      };
    },
  });
}
