import { place } from '@tbl/domain';
import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, lazy, money, obj, read, required, text, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { publicService, publishedServices, versionsById } from '../catalog.ts';
import { claimWrites, history, loadSnapshot, type PricedItem, plans, priceItem, priceSelections, revisionGuard, selection } from '../engine.ts';
import { notice } from '../notices.ts';
import { chosenLines, type RecipeLine, recipesAt } from '../operations/recipes.ts';
import { getItems, type ItemRow, localDay, type VisitRow } from '../visits.ts';
import { workVisit } from './access.ts';
import { bumpVisit, carryOffers, claimsOf, insertClaims, stretch } from './extend.ts';
import { practitionerNotices } from './intake.ts';
import { stageWrites } from './stages.ts';

interface Material {
  productId: string;
  name: string;
  unit: string;
  qty: number;
}
/** What an offer adds, kept exactly as it was quoted. */
interface Offer {
  type: 'service' | 'option' | 'price';
  selection?: z.output<ReturnType<typeof selection>>;
  versionId?: string;
  optionId?: string;
  /** New price of the service, or the price of the added one. */
  price: number;
  note: string;
  /** Extra product. Offers made before this was quoted have none. */
  materials?: Material[];
}
export interface ChangeRow {
  id: string;
  visit_id: string;
  item_id: string | null;
  kind: string;
  visit_version: number;
  title_id: string;
  title_en: string;
  price_delta: number;
  minutes_delta: number;
  selection: string;
  state: 'proposed' | 'accepted' | 'declined' | 'superseded';
  proposed_by: string;
  created_at: number;
  decided_at: number | null;
}
const offerOf = (c: ChangeRow) => json<Offer>(c.selection, { type: 'price', price: 0, note: '' });
export const changeView = (c: ChangeRow) => ({
  id: c.id,
  kind: c.kind,
  title: { id: c.title_id, en: c.title_en },
  priceDelta: c.price_delta,
  minutesDelta: c.minutes_delta,
  materials: (offerOf(c).materials ?? []).map((m) => ({ name: m.name, unit: m.unit, qty: m.qty })),
  note: offerOf(c).note,
  state: c.state,
  at: c.created_at,
  decidedAt: c.decided_at,
});
export const changesOf = (ctx: Ctx, visitId: string) =>
  ctx.db.all<ChangeRow>(sql`SELECT * FROM visit_changes WHERE visit_id = ${visitId} ORDER BY created_at DESC, rowid DESC LIMIT 30`);

const visitParams = lazy(() => z.object({ branchId: id, id }));
const proposal = lazy(() =>
  z.discriminatedUnion('type', [
    obj({ type: z.literal('service'), selection: selection(), price: money.nullable().default(null), note: text(300).default(''), version }),
    obj({ type: z.literal('option'), itemId: id, optionId: id, note: text(300).default(''), version }),
    obj({
      type: z.literal('price'),
      itemId: id,
      price: money,
      minutes: z.number().int().min(0).max(240),
      note: required(300),
      version,
      materials: z
        .array(obj({ productId: id, qty: z.number().int().min(1).max(100_000) }))
        .max(5)
        .default([]),
    }),
  ]),
);

export function changeRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/care/services',
    tag: 'care',
    summary: 'Services with options, and products, that can be offered to a client who is already here',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'changes.propose', params.branchId);
      const [services, products] = await Promise.all([
        publishedServices(ctx, params.branchId),
        ctx.db.all(sql`SELECT id, name, base_unit AS unit FROM products WHERE status = 'active' AND kind <> 'retail' ORDER BY name COLLATE NOCASE LIMIT 500`),
      ]);
      return { discounts: can(ctx, 'pos.adjust', params.branchId), services: services.map(publicService), products };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/changes',
    tag: 'care',
    summary: 'Offer an extra service, an option or a new price. Nothing changes until the client accepts',
    access: 'staff',
    params: visitParams,
    body: proposal,
    handler: async (ctx, { params, body }) => {
      need(ctx, 'changes.propose', params.branchId);
      const v = can(ctx, 'visits.write', params.branchId)
        ? await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${params.id} AND branch_id = ${params.branchId}`)
        : (await workVisit(ctx, params.branchId, params.id)).visit;
      if (!v) throw notFound();
      if (!['arrived', 'in_service'].includes(v.state)) throw conflict('visit_closed');
      if (v.version !== body.version) throw conflict('stale_version');
      const offer = await quote(ctx, v, body);
      const change: ChangeRow = {
        id: newId('chg'),
        visit_id: v.id,
        item_id: offer.item?.id ?? null,
        kind: body.type === 'price' ? 'price' : 'extra',
        visit_version: v.version,
        title_id: offer.title.id,
        title_en: offer.title.en,
        price_delta: offer.priceDelta,
        minutes_delta: offer.minutes,
        selection: JSON.stringify(offer.offer),
        state: 'proposed',
        proposed_by: ctx.actor.id,
        created_at: ctx.now,
        decided_at: null,
      };
      // Say now if there is no room, rather than after the client agreed. It is checked again on acceptance.
      await applied(ctx, v, change);
      return {
        status: 201,
        body: { id: change.id, priceDelta: change.price_delta, minutesDelta: change.minutes_delta },
        write: [
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state IN ('arrived','in_service')) = ${v.version}`),
          guard('too_many_offers', sql`(SELECT COUNT(*) FROM visit_changes WHERE visit_id = ${v.id} AND state = 'proposed') < 5`),
          insert('visit_changes', { ...change }),
          history(ctx, v.id, 'offer_made', { changeId: change.id, price: change.price_delta, minutes: change.minutes_delta }),
          ...(v.client_id
            ? [
                notice(
                  ctx,
                  { audience: 'client', clientId: v.client_id },
                  { kind: 'offer_made', key: `offer:${change.id}`, branchId: v.branch_id, visitId: v.id, params: { code: v.code } },
                ),
              ]
            : []),
        ],
        audit: { action: 'change.propose', target: v.id, branchId: v.branch_id, detail: { changeId: change.id, price: change.price_delta, minutes: change.minutes_delta } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/changes/:changeId/withdraw',
    tag: 'care',
    summary: 'Take an offer back before the client decides',
    access: 'staff',
    params: () => z.object({ branchId: id, id, changeId: id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'changes.propose', params.branchId);
      if (!can(ctx, 'visits.write', params.branchId)) await workVisit(ctx, params.branchId, params.id);
      return {
        body: { state: 'superseded' },
        write: [
          guard(
            'already_decided',
            sql`EXISTS (SELECT 1 FROM visit_changes c JOIN visits v ON v.id = c.visit_id WHERE c.id = ${params.changeId} AND v.id = ${params.id} AND v.branch_id = ${params.branchId} AND c.state = 'proposed')`,
          ),
          sql`UPDATE visit_changes SET state = 'superseded', decided_by = ${ctx.actor.id}, decided_at = ${ctx.now} WHERE id = ${params.changeId}`,
        ],
        audit: { action: 'change.withdraw', target: params.id, branchId: params.branchId, detail: { changeId: params.changeId } },
      };
    },
  });
}

/** Names and units of the products, as the client will read them. A recipe may still name a retired product. A hand-picked one has to be in use. */
async function materials(ctx: Ctx, lines: readonly Pick<RecipeLine, 'productId' | 'qty'>[], picked = false): Promise<Material[]> {
  if (!lines.length) return [];
  const ids = [...new Set(lines.map((l) => l.productId))];
  const rows = await ctx.db.all<{ id: string; name: string; unit: string; usable: number }>(
    sql`SELECT id, name, base_unit AS unit, status = 'active' AND kind <> 'retail' AS usable FROM products WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
  return ids.map((productId) => {
    const p = rows.find((r) => r.id === productId);
    if (!p || (picked && !p.usable)) throw conflict('product_retired');
    return { productId, name: p.name, unit: p.unit, qty: lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.qty, 0) };
  });
}

/** Price and time come from the catalog, material from the recipe the visit follows. Going below the listed price needs someone who may give a discount. */
async function quote(
  ctx: Ctx,
  v: VisitRow,
  p: z.output<ReturnType<typeof proposal>>,
): Promise<{ item: ItemRow | null; title: { id: string; en: string }; priceDelta: number; minutes: number; offer: Offer }> {
  const discount = (below: boolean) => {
    if (below && !can(ctx, 'pos.adjust', v.branch_id)) throw forbidden();
  };
  if (p.type === 'service') {
    const [priced] = await priceSelections(ctx, v.branch_id, [p.selection]);
    if (!priced) throw invalid('service_unavailable');
    if (priced.version.price_type !== 'fixed' && p.price === null) throw invalid('price_needed');
    const price = p.price ?? priced.price;
    discount(price < priced.price);
    const chosen = priced.version.options.filter((o) => p.selection.optionIds.includes(o.id));
    const recipe = (await recipesAt(ctx, [priced.version.service_id], v.started_at ?? ctx.now)).get(priced.version.service_id);
    const lines = chosenLines(
      recipe?.lines ?? [],
      p.selection.optionIds,
      chosen.map((o) => o.nameId),
    );
    return {
      item: null,
      title: { id: priced.version.name_id, en: priced.version.name_en },
      priceDelta: price,
      minutes: priced.minutes,
      offer: { type: 'service', selection: p.selection, versionId: priced.version.id, price, note: p.note, materials: await materials(ctx, lines) },
    };
  }
  const item = (await getItems(ctx, v.id)).find((i) => i.id === p.itemId);
  if (!item) throw notFound();
  if (p.type === 'price') {
    discount(p.price < item.price);
    if (item.price_type === 'fixed' && p.price === item.price && p.minutes === 0 && !p.materials.length) throw invalid('nothing_changed');
    return {
      item,
      title: { id: item.title_id, en: item.title_en },
      priceDelta: p.price - item.price,
      minutes: p.minutes,
      offer: { type: 'price', price: p.price, note: p.note, materials: await materials(ctx, p.materials, true) },
    };
  }
  const [ver] = await versionsById(ctx, [item.service_version_id]);
  const option = ver?.options.find((o) => o.id === p.optionId);
  if (!ver || !option) throw invalid('option_unavailable');
  const have = json<string[]>(item.options, []);
  if (have.includes(option.id)) throw invalid('nothing_changed');
  // Rejects combinations the catalog does not allow.
  priceItem(ver, { serviceId: item.service_id, optionIds: [...have, option.id], staffId: null });
  discount(option.priceDelta < 0);
  const recipe = (await recipesAt(ctx, [item.service_id], v.started_at ?? ctx.now)).get(item.service_id);
  const lines = chosenLines(recipe?.lines ?? [], [option.id], [option.nameId]).filter((l) => l.optionName);
  return {
    item,
    title: { id: option.nameId, en: option.nameEn },
    priceDelta: option.priceDelta,
    minutes: option.minutesDelta,
    offer: { type: 'option', optionId: option.id, price: item.price + option.priceDelta, note: p.note, materials: await materials(ctx, lines) },
  };
}

/** Everything that changes when an offer is accepted. Throws when time, place or people are no longer free. */
async function applied(ctx: Ctx, v: VisitRow, c: ChangeRow): Promise<Command['write']> {
  const offer = offerOf(c);
  const items = await getItems(ctx, v.id);
  const totals: Statement[] = [
    sql`UPDATE visits SET quote_total = (SELECT SUM(price) FROM visit_items WHERE visit_id = ${v.id}), quote_max = (SELECT SUM(price_max) FROM visit_items WHERE visit_id = ${v.id}),
        price_state = CASE WHEN EXISTS (SELECT 1 FROM visit_items WHERE visit_id = ${v.id} AND price_type <> 'fixed') THEN 'estimate' ELSE 'agreed' END WHERE id = ${v.id}`,
  ];
  if (offer.type === 'service') return [...(await addService(ctx, v, items, offer)), ...totals];
  const item = items.find((i) => i.id === c.item_id);
  if (!item) throw notFound();
  const minutes = c.minutes_delta;
  const work = minutes > 0 ? await stretch(ctx, v, items, item, minutes * 60) : null;
  if (work?.clashes.length) throw conflict('no_room', { until: work.ends });
  return [
    ...(work?.write ?? []),
    ...(work && v.state === 'in_service'
      ? [
          guard('stage_finished', sql`EXISTS (SELECT 1 FROM visit_stages WHERE item_id = ${item.id} AND state <> 'complete')`),
          sql`UPDATE visit_stages SET planned_minutes = planned_minutes + ${minutes}, version = version + 1
              WHERE id = (SELECT id FROM visit_stages WHERE item_id = ${item.id} AND state <> 'complete' ORDER BY hands_on DESC, seq LIMIT 1)`,
        ]
      : []),
    offer.type === 'price'
      ? sql`UPDATE visit_items SET price = ${offer.price}, price_max = ${offer.price}, price_type = 'fixed' WHERE id = ${item.id}`
      : sql`UPDATE visit_items SET price = price + ${c.price_delta}, price_max = price_max + ${c.price_delta}, options = json_insert(options, '$[#]', ${offer.optionId ?? ''}) WHERE id = ${item.id}`,
    ...totals,
  ];
}

/** Put an extra service straight after the visit, with the same person and chair when they can. */
async function addService(ctx: Ctx, v: VisitRow, items: readonly ItemRow[], offer: Offer): Promise<Command['write']> {
  const [b, [ver], claims] = await Promise.all([getBranch(ctx, v.branch_id), versionsById(ctx, [offer.versionId ?? '']), claimsOf(ctx, v.id)]);
  if (!ver || !offer.selection) throw conflict('service_unavailable');
  const sel = offer.selection;
  const start = Math.max(v.ends, ctx.now);
  const date = localDay({ starts: start }, b.time_zone);
  const snap = await loadSnapshot(ctx, b, date, date, { ignoreVisits: [v.id] });
  const current = items.at(-1)?.staff_id ?? null;
  const used = new Set(claims.filter((c) => c.kind !== 'person').map((c) => c.resource_id));
  const same = {
    ...snap,
    resources: snap.resources.filter((r) => r.kind === 'person' || used.has(r.id) || ![...used].some((u) => snap.resources.find((x) => x.id === u)?.kind === r.kind)),
  };
  const attempt = (staffId: string | null, from: typeof snap) => place(plans([priceItem(ver, { ...sel, staffId })], from), from.resources, start, 0);
  const placement = (sel.staffId ? null : attempt(current, same) || attempt(current, snap)) || attempt(sel.staffId, same) || attempt(sel.staffId, snap);
  const person = placement?.items[0];
  if (!placement || !person) throw conflict('no_room', { until: start + 60 * 60 });
  const itemId = newId('itm');
  const priced: PricedItem = priceItem(ver, sel);
  // The clean-up at the end of the first service moves to the end of the extra one when the unit is the same.
  const taken = new Set(placement.claims.map((c) => c.resource));
  const tails = claims.filter((c) => taken.has(c.resource_id) && c.ends > start);
  const item: ItemRow = {
    id: itemId,
    seq: Math.max(...items.map((i) => i.seq)) + 1,
    service_id: ver.service_id,
    service_version_id: ver.id,
    options: JSON.stringify(sel.optionIds),
    staff_id: person.person,
    preferred_staff_id: sel.staffId,
    starts: person.start,
    ends: person.end,
    price: offer.price,
    price_max: offer.price,
    price_type: 'fixed',
    title_id: ver.name_id,
    title_en: ver.name_en,
    staff_name: null,
  };
  const { staff_name: _, ...columns } = item;
  return [
    revisionGuard(snap.rev),
    ...(tails.length ? [sql`DELETE FROM claims WHERE id IN (SELECT value FROM json_each(${JSON.stringify(tails.map((c) => c.id))}))`] : []),
    ...insertClaims(
      v.branch_id,
      tails.filter((c) => c.starts < start).map((c) => ({ ...c, ends: start })),
    ),
    insert('visit_items', { ...columns, visit_id: v.id, branch_id: v.branch_id }),
    ...claimWrites(v.branch_id, v.id, [itemId], placement),
    sql`UPDATE visits SET ends = ${person.end} WHERE id = ${v.id}`,
    ...(v.state === 'in_service' ? stageWrites(v, [{ item, priced }], null) : []),
  ];
}

/** The client's answer, on their own page or on the salon's device. Declining changes nothing but the offer itself. */
export async function decideChange(ctx: Ctx, v: VisitRow, changeId: string, decision: 'accept' | 'decline'): Promise<Command> {
  const c = await ctx.db.one<ChangeRow>(sql`SELECT * FROM visit_changes WHERE id = ${changeId} AND visit_id = ${v.id}`);
  if (!c) throw notFound();
  if (c.state !== 'proposed') throw conflict('already_decided');
  const open = guard('already_decided', sql`(SELECT state FROM visit_changes WHERE id = ${c.id}) = 'proposed'`);
  const mark = (state: string) => sql`UPDATE visit_changes SET state = ${state}, decided_by = ${ctx.actor.id}, decided_at = ${ctx.now} WHERE id = ${c.id}`;
  const audit = { target: v.id, branchId: v.branch_id, detail: { changeId: c.id, price: c.price_delta, minutes: c.minutes_delta, onSalonDevice: ctx.actor.kind === 'staff' } };
  const tell = await practitionerNotices(ctx, v, decision === 'accept' ? 'offer_accepted' : 'offer_declined', `decided:${c.id}`);
  if (decision === 'decline') {
    return {
      body: { state: 'declined' },
      write: [open, mark('declined'), history(ctx, v.id, 'offer_declined', { changeId: c.id }), ...tell],
      audit: { action: 'change.decline', ...audit },
    };
  }
  if (!['arrived', 'in_service'].includes(v.state)) throw conflict('visit_closed');
  if (c.visit_version !== v.version) throw conflict('offer_outdated');
  return {
    body: { state: 'accepted', version: v.version + 1 },
    write: [
      open,
      guard('offer_outdated', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = ${v.state}) = ${c.visit_version}`),
      ...(await applied(ctx, v, c)),
      mark('accepted'),
      // Another offer about the same service was worked out from the old price.
      sql`UPDATE visit_changes SET state = 'superseded', decided_at = ${ctx.now} WHERE visit_id = ${v.id} AND state = 'proposed' AND item_id IS NOT NULL AND item_id IS ${c.item_id}`,
      bumpVisit(v.id),
      carryOffers(v.id),
      history(ctx, v.id, 'offer_accepted', { changeId: c.id, price: c.price_delta, minutes: c.minutes_delta }),
      ...tell,
    ],
    replan: true,
    audit: { action: 'change.accept', ...audit },
  };
}
