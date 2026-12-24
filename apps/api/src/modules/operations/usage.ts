import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, insertMany, json, type Statement, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { type App, id, lazy, obj, read, text, write } from '../../core/router.ts';
import { CONSUMED, postMoves } from './posting.ts';
import { chosenLines, type RecipeLine, recipesAt } from './recipes.ts';
import { costOf, type LotLevel, type Move, moveWrites, takeFrom, usableLots } from './stock.ts';

/** Practitioners may correct their own usage for this long after the visit. */
const EDIT_DAYS = 7;

interface VisitHead {
  id: string;
  branch_id: string;
  code: string;
  state: string;
  started_at: number | null;
  completed_at: number | null;
  time_zone: string;
}
interface Item {
  id: string;
  service_id: string;
  options: string;
  staff_id: string | null;
  title_id: string;
  title_en: string;
  option_names: string;
}
interface Stage {
  id: string;
  item_id: string;
  seq: number;
  kind: RecipeLine['stageKind'];
  name_id: string;
  name_en: string;
  staff_id: string | null;
}
interface Waste {
  stageId: string;
  productId: string;
  lotId: string;
  qty: number;
  reason: string;
}
interface Sheet {
  item_id: string;
  state: 'auto' | 'recorded';
  waste: string;
  shortages: string;
  version: number;
  at: number;
}
interface Used {
  id: string;
  stage_id: string;
  product_id: string;
  lot_id: string;
  expected: number;
  actual: number;
  cost: number | null;
}

async function loadVisit(ctx: Ctx, visitId: string, branchId?: string) {
  const [heads, items, stages, sheets, used, agreed] = (await ctx.db.many([
    sql`SELECT v.id, v.branch_id, v.code, v.state, v.started_at, v.completed_at, b.time_zone FROM visits v JOIN branches b ON b.id = v.branch_id
        WHERE v.id = ${visitId} AND (${branchId ?? null} IS NULL OR v.branch_id = ${branchId ?? null})`,
    sql`SELECT i.id, i.service_id, i.options, i.staff_id, i.title_id, i.title_en,
          (SELECT json_group_array(o.name_id) FROM service_options o WHERE o.id IN (SELECT value FROM json_each(i.options))) AS option_names
        FROM visit_items i WHERE i.visit_id = ${visitId} ORDER BY i.seq`,
    sql`SELECT id, item_id, seq, kind, name_id, name_en, staff_id FROM visit_stages WHERE visit_id = ${visitId} ORDER BY item_id, seq`,
    sql`SELECT item_id, state, waste, shortages, version, at FROM usage_sheets WHERE visit_id = ${visitId}`,
    sql`SELECT id, stage_id, product_id, lot_id, expected, actual, cost FROM consumptions WHERE visit_id = ${visitId}`,
    // Extra material the client agreed to together with a new price.
    sql`SELECT c.item_id, json_extract(m.value, '$.productId') AS productId, json_extract(m.value, '$.qty') AS qty
        FROM visit_changes c JOIN json_each(c.selection, '$.materials') m WHERE c.visit_id = ${visitId} AND c.state = 'accepted' AND c.kind = 'price'`,
  ])) as [VisitHead[], Item[], Stage[], Sheet[], Used[], { item_id: string; productId: string; qty: number }[]];
  const visit = heads[0];
  if (!visit) throw notFound();
  const recipes = await recipesAt(
    ctx,
    items.map((i) => i.service_id),
    visit.started_at ?? ctx.now,
  );
  return { visit, items, stages, sheets, used, recipes, agreed };
}
type Loaded = Awaited<ReturnType<typeof loadVisit>>;

interface Expected {
  stage: Stage;
  productId: string;
  qty: number;
}

/** What the recipe and any agreed extra ask for in one service, at the stage it belongs to. */
function expectedFor(d: Loaded, item: Item): Expected[] {
  const stages = d.stages.filter((s) => s.item_id === item.id);
  const chosen = json<string[]>(item.options, []);
  const chosenNames = json<string[]>(item.option_names, []);
  const out: Expected[] = [];
  const extra = d.agreed.filter((a) => a.item_id === item.id).map((a): RecipeLine => ({ productId: a.productId, qty: a.qty, stageKind: 'hands_on' }));
  for (const l of [...chosenLines(d.recipes.get(item.service_id)?.lines ?? [], chosen, chosenNames), ...extra]) {
    const stage = stages.find((s) => s.kind === l.stageKind) ?? stages.find((s) => s.kind === 'hands_on') ?? stages[0];
    if (!stage) continue;
    const same = out.find((e) => e.stage.id === stage.id && e.productId === l.productId);
    if (same) same.qty += l.qty;
    else out.push({ stage, productId: l.productId, qty: l.qty });
  }
  return out;
}

const consumptionColumns = ['id', 'stage_id', 'visit_id', 'branch_id', 'service_id', 'product_id', 'lot_id', 'expected', 'actual', 'cost', 'staff_id', 'at'] as const;

/** Services finished without a written sheet take the amounts of their recipe, once. */
onEvent('visit.completed', async (ctx, event) => {
  const d = await loadVisit(ctx, String(event.payload.visitId));
  const open = d.items.filter((i) => !d.sheets.some((s) => s.item_id === i.id));
  if (open.length === 0) return { suppress: 'usage_recorded' };
  const plans = open.map((item) => ({ item, lines: expectedFor(d, item) }));
  const lots = await usableLots(ctx, d.visit.branch_id, [...new Set(plans.flatMap((p) => p.lines.map((l) => l.productId)))], d.visit.time_zone);
  const moves: Move[] = [];
  const rows: (string | number | null)[][] = [];
  const sheets: Statement[] = [];
  for (const { item, lines } of plans) {
    // Without any recorded stage there is nowhere to book the products, so they are listed for review.
    const staged = d.stages.some((s) => s.item_id === item.id);
    const shortages = staged ? [] : (d.recipes.get(item.service_id)?.lines ?? []).filter((l) => !l.optionName).map((l) => ({ productId: l.productId, qty: l.qty }));
    const perLot = new Map<string, Move>();
    for (const l of lines) {
      const { takes, missing } = takeFrom(lots, l.productId, l.qty);
      if (missing) shortages.push({ productId: l.productId, qty: missing });
      for (const [n, t] of takes.entries()) {
        const cost = costOf(t.qty, t.lot.cost);
        rows.push([
          newId('use'),
          l.stage.id,
          d.visit.id,
          d.visit.branch_id,
          item.service_id,
          l.productId,
          t.lot.lotId,
          n === 0 ? l.qty : 0,
          t.qty,
          cost,
          l.stage.staff_id ?? item.staff_id,
          ctx.now,
        ]);
        const m = perLot.get(t.lot.lotId);
        if (m) {
          m.qty -= t.qty;
          m.cost = m.cost === null || cost === null ? null : m.cost + cost;
        } else
          perLot.set(t.lot.lotId, { branchId: d.visit.branch_id, productId: l.productId, lotId: t.lot.lotId, qty: -t.qty, kind: 'consume', source: `usage:${item.id}:1`, cost });
      }
    }
    moves.push(...perLot.values());
    sheets.push(
      insert('usage_sheets', {
        item_id: item.id,
        visit_id: d.visit.id,
        branch_id: d.visit.branch_id,
        recipe_id: d.recipes.get(item.service_id)?.id ?? null,
        state: 'auto',
        shortages: JSON.stringify(shortages),
        actor: ctx.actor.id,
        at: ctx.now,
      }),
    );
  }
  // The sheet comes first: a second delivery of the same event stops on its primary key.
  return {
    write: [
      ...sheets,
      ...insertMany('consumptions', consumptionColumns, rows),
      ...moveWrites(ctx, moves, toLocal(ctx.now, d.visit.time_zone).date),
      ...(await postMoves(ctx, d.visit.branch_id, { type: 'usage', id: `${d.visit.id}:completed` }, moves)),
    ],
  };
});

const visitParams = lazy(() => z.object({ branchId: id, visitId: id }));

/** Stock keepers see every sheet. Practitioners see the visits they work on. */
function mayRecord(ctx: Ctx, d: Loaded, itemId?: string): boolean {
  const branchId = d.visit.branch_id;
  if (can(ctx, 'stock.manage', branchId)) return true;
  const me = staff(ctx).staffId;
  if (!me || !can(ctx, 'stages.work', branchId)) return false;
  return d.items.some((i) => (!itemId || i.id === itemId) && (i.staff_id === me || d.stages.some((s) => s.item_id === i.id && s.staff_id === me)));
}

export function usageRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/usage/:visitId',
    tag: 'stock',
    summary: 'Products expected and used in one visit, for the practitioner who worked on it',
    access: 'staff',
    params: visitParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.read', params.branchId);
      const d = await loadVisit(ctx, params.visitId, params.branchId);
      if (!mayRecord(ctx, d)) throw notFound();
      const products = await ctx.db.all<{ id: string; name: string; sku: string; barcode: string; baseUnit: string; packSize: number }>(
        sql`SELECT id, name, sku, barcode, base_unit AS baseUnit, pack_size AS packSize FROM products WHERE (status = 'active' AND kind <> 'retail')
            OR id IN (SELECT product_id FROM consumptions WHERE visit_id = ${params.visitId}) ORDER BY name COLLATE NOCASE LIMIT 500`,
      );
      const lots = await usableLots(
        ctx,
        params.branchId,
        products.map((p) => p.id),
        d.visit.time_zone,
      );
      return {
        visit: { id: d.visit.id, code: d.visit.code, state: d.visit.state },
        products,
        lots: lots.map((l) => ({ id: l.lotId, productId: l.productId, code: l.code, expiresOn: l.expiresOn, qty: l.qty })),
        items: d.items
          .filter((i) => mayRecord(ctx, d, i.id))
          .map((i) => {
            const sheet = d.sheets.find((s) => s.item_id === i.id);
            const stages = d.stages.filter((s) => s.item_id === i.id);
            const waste = json<Waste[]>(sheet?.waste, []);
            const expected = expectedFor(d, i);
            const used = d.used.filter((u) => stages.some((s) => s.id === u.stage_id));
            const keys = new Set([
              ...expected.map((e) => `${e.stage.id} ${e.productId}`),
              ...[...used.map((u) => `${u.stage_id} ${u.product_id}`), ...waste.map((w) => `${w.stageId} ${w.productId}`)],
            ]);
            return {
              id: i.id,
              title: { id: i.title_id, en: i.title_en },
              hasRecipe: d.recipes.has(i.service_id),
              state: sheet?.state ?? 'open',
              version: sheet?.version ?? 0,
              shortages: json<{ productId: string; qty: number }[]>(sheet?.shortages, []),
              stages: stages.map((s) => ({ id: s.id, name: { id: s.name_id, en: s.name_en } })),
              lines: [...keys].map((k) => {
                const [stageId = '', productId = ''] = k.split(' ');
                const own = used.filter((u) => u.stage_id === stageId && u.product_id === productId);
                const thrown = waste.filter((w) => w.stageId === stageId && w.productId === productId);
                const want = expected.find((e) => e.stage.id === stageId && e.productId === productId)?.qty ?? 0;
                return {
                  stageId,
                  productId,
                  expected: want,
                  actual: sheet ? own.reduce((a, u) => a + u.actual, 0) : want,
                  waste: thrown.reduce((a, w) => a + w.qty, 0),
                  wasteReason: thrown[0]?.reason ?? '',
                  // A lot that is empty by now cannot be chosen again. Without one, the lots already used still come first.
                  lotId: own.length === 1 && lots.some((x) => x.lotId === own[0]?.lot_id) ? (own[0]?.lot_id ?? null) : null,
                  lots: own.map((u) => u.lot_id),
                };
              }),
            };
          }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/usage/:visitId/items/:itemId',
    method: 'put',
    tag: 'stock',
    summary: 'Write down what a service really used and what was thrown away. Saving again corrects it',
    access: 'staff',
    params: () => visitParams().extend({ itemId: id }),
    body: () =>
      obj({
        version: z.number().int().min(0),
        lines: z
          .array(
            obj({
              stageId: id,
              productId: id,
              /** Leave empty to take the lot that expires first. */
              lotId: id.nullable().default(null),
              actual: z.number().int().min(0).max(1_000_000),
              waste: z.number().int().min(0).max(1_000_000).default(0),
              wasteReason: text(200).default(''),
            }),
          )
          .max(60),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.read', params.branchId);
      const d = await loadVisit(ctx, params.visitId, params.branchId);
      const item = d.items.find((i) => i.id === params.itemId);
      if (!item || !mayRecord(ctx, d, item.id)) throw notFound();
      if (!['in_service', 'completed'].includes(d.visit.state)) throw conflict('visit_not_started');
      if (!can(ctx, 'stock.manage', params.branchId) && d.visit.completed_at !== null && ctx.now > d.visit.completed_at + EDIT_DAYS * 86_400) throw forbidden();
      const stages = d.stages.filter((s) => s.item_id === item.id);
      if (new Set(body.lines.map((l) => `${l.stageId} ${l.productId}`)).size !== body.lines.length) throw invalid('product_repeated');
      const sheet = d.sheets.find((s) => s.item_id === item.id);
      if ((sheet?.version ?? 0) !== body.version) throw conflict('stale_version', { version: sheet?.version ?? 0 });
      const oldUsed = d.used.filter((u) => stages.some((s) => s.id === u.stage_id));
      const oldWaste = json<Waste[]>(sheet?.waste, []);
      const expected = expectedFor(d, item);

      // The shelf as it was before this sheet: what is there now plus what the sheet took.
      const shelf = await usableLots(ctx, params.branchId, [...new Set(body.lines.map((l) => l.productId))], d.visit.time_zone);
      const before = new Map<string, number>();
      const give = (lotId: string, productId: string, qty: number) => {
        const lot = shelf.find((l) => l.lotId === lotId);
        if (lot) lot.qty += qty;
        else shelf.push({ lotId, productId, code: '', expiresOn: null, cost: null, qty });
      };
      for (const u of oldUsed) give(u.lot_id, u.product_id, u.actual);
      for (const w of oldWaste) give(w.lotId, w.productId, w.qty);
      for (const u of oldUsed) before.set(`consume ${u.lot_id}`, (before.get(`consume ${u.lot_id}`) ?? 0) + u.actual);
      for (const w of oldWaste) before.set(`waste ${w.lotId}`, (before.get(`waste ${w.lotId}`) ?? 0) + w.qty);
      const priced = await ctx.db.all<{ id: string; cost_per_1000: number | null; usable: number }>(
        sql`SELECT id, cost_per_1000, state = 'ok' AND (expires_on IS NULL OR expires_on >= ${toLocal(ctx.now, d.visit.time_zone).date}) AS usable FROM lots WHERE id IN (SELECT value FROM json_each(${JSON.stringify(shelf.map((l) => l.lotId))}))`,
      );
      const costPer = (lotId: string) => {
        // A correction keeps the unit cost of the first entry.
        const old = oldUsed.find((u) => u.lot_id === lotId);
        if (old) return old.cost === null ? null : (old.cost * 1000) / old.actual;
        return priced.find((p) => p.id === lotId)?.cost_per_1000 ?? null;
      };

      const rows: (string | number | null)[][] = [];
      const waste: Waste[] = [];
      const after = new Map<string, { productId: string; qty: number }>();
      const add = (kind: 'consume' | 'waste', lot: LotLevel, qty: number) => {
        const k = `${kind} ${lot.lotId}`;
        after.set(k, { productId: lot.productId, qty: (after.get(k)?.qty ?? 0) + qty });
      };
      for (const l of body.lines) {
        const stage = stages.find((s) => s.id === l.stageId);
        if (!stage) throw notFound();
        if (l.waste > 0 && !l.wasteReason) throw invalid('reason_required');
        // Lots this line already used come first, so an unchanged line moves nothing.
        const had = oldUsed.filter((u) => u.stage_id === l.stageId && u.product_id === l.productId).map((u) => u.lot_id);
        const order = l.lotId ? shelf.filter((x) => x.lotId === l.lotId) : [...shelf.filter((x) => had.includes(x.lotId)), ...shelf.filter((x) => !had.includes(x.lotId))];
        const take = (qty: number) => {
          const r = takeFrom(order, l.productId, qty);
          if (r.missing) throw conflict('stock_insufficient', { productId: l.productId, available: qty - r.missing });
          return r.takes;
        };
        for (const [n, t] of take(l.actual).entries()) {
          add('consume', t.lot, t.qty);
          const want = expected.find((e) => e.stage.id === l.stageId && e.productId === l.productId)?.qty ?? 0;
          rows.push([
            newId('use'),
            stage.id,
            d.visit.id,
            params.branchId,
            item.service_id,
            l.productId,
            t.lot.lotId,
            n === 0 ? want : 0,
            t.qty,
            costOf(t.qty, costPer(t.lot.lotId)),
            staff(ctx).staffId ?? stage.staff_id ?? item.staff_id,
            ctx.now,
          ]);
        }
        for (const t of take(l.waste)) {
          add('waste', t.lot, t.qty);
          waste.push({ stageId: l.stageId, productId: l.productId, lotId: t.lot.lotId, qty: t.qty, reason: l.wasteReason });
        }
      }
      const next = body.version + 1;
      const products = new Map([...oldUsed.map((u) => [u.lot_id, u.product_id] as const), ...oldWaste.map((w) => [w.lotId, w.productId] as const)]);
      const moves: Move[] = [];
      for (const k of new Set([...before.keys(), ...after.keys()])) {
        const [kind = '', lotId = ''] = k.split(' ');
        const net = (before.get(k) ?? 0) - (after.get(k)?.qty ?? 0);
        if (net === 0) continue;
        // Giving back to a lot that has since expired or been recalled is a plain correction of its quantity.
        const correction = net > 0 && !priced.find((p) => p.id === lotId)?.usable;
        moves.push({
          branchId: params.branchId,
          productId: after.get(k)?.productId ?? products.get(lotId) ?? '',
          lotId,
          qty: net,
          kind: correction ? 'count' : kind === 'waste' ? 'waste' : 'consume',
          source: `usage:${item.id}:${next}${correction ? `:${kind}` : ''}`,
          cost: costOf(Math.abs(net), costPer(lotId)),
          reason: kind === 'waste' ? (waste.find((w) => w.lotId === lotId)?.reason ?? '') : '',
        });
      }
      // Amounts given back go first, so moving usage between lots never dips below zero.
      moves.sort((a, b) => b.qty - a.qty);
      return {
        body: { version: next },
        write: [
          ...(sheet
            ? [
                guard('stale_version', sql`(SELECT version FROM usage_sheets WHERE item_id = ${item.id}) = ${body.version}`),
                sql`UPDATE usage_sheets SET state = 'recorded', waste = ${JSON.stringify(waste)}, shortages = '[]', actor = ${ctx.actor.id}, at = ${ctx.now}, version = version + 1 WHERE item_id = ${item.id}`,
              ]
            : [
                guard('stale_version', sql`NOT EXISTS (SELECT 1 FROM usage_sheets WHERE item_id = ${item.id})`),
                insert('usage_sheets', {
                  item_id: item.id,
                  visit_id: d.visit.id,
                  branch_id: params.branchId,
                  recipe_id: d.recipes.get(item.service_id)?.id ?? null,
                  state: 'recorded',
                  waste: JSON.stringify(waste),
                  actor: ctx.actor.id,
                  at: ctx.now,
                }),
              ]),
          sql`DELETE FROM consumptions WHERE stage_id IN (SELECT id FROM visit_stages WHERE item_id = ${item.id})`,
          ...insertMany('consumptions', consumptionColumns, rows),
          ...moveWrites(ctx, moves, toLocal(ctx.now, d.visit.time_zone).date),
          ...(await postMoves(ctx, params.branchId, { type: 'usage', id: `${item.id}:${next}` }, moves, (m) => (m.source.endsWith(':consume') ? CONSUMED : undefined))),
        ],
        audit: { action: 'usage.record', target: item.id, branchId: params.branchId, detail: { version: next, lines: rows.length } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/usage-review',
    tag: 'stock',
    summary: 'Recent services where the shelf held less than the recipe asked for',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.manage', params.branchId);
      const rows = await ctx.db.all<{ shortages: string }>(sql`
        SELECT u.visit_id AS visitId, v.code, i.title_id, i.title_en, u.shortages, u.at FROM usage_sheets u JOIN visits v ON v.id = u.visit_id JOIN visit_items i ON i.id = u.item_id
        WHERE u.branch_id = ${params.branchId} AND u.at > ${ctx.now - 30 * 86_400} AND u.shortages <> '[]' ORDER BY u.at DESC LIMIT 30`);
      return { sheets: rows.map((r) => ({ ...r, shortages: json(r.shortages, []) })) };
    },
  });
}
