import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, ok, openDay, pass, work } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
const base = () => `/v1/branches/${w.branch}`;
const id: Record<string, string> = {};
beforeAll(async () => {
  openDay();
  w = await world();
  const product = async (sku: string, name: string, kind = 'backbar') => {
    id[sku] = ok(await w.stock.post('/v1/stock/products', { sku, barcode: '', name, kind, baseUnit: 'ml', packSize: 1000, price: kind === 'retail' ? 50_000 : null })).id;
    ok(await w.manager.post(`${base()}/stock/products/${id[sku]}/opening`, { lotCode: `${sku}-1`, qty: 1000, cost: 200_000 }));
  };
  await product('TINT', 'Pewarna');
  await product('GLOSS', 'Cairan kilau');
  await product('SHAMPOO', 'Sampo', 'retail');
  ok(
    await w.stock.post(`/v1/services/${w.service.colour}/recipes`, {
      basedOn: 0,
      lines: [
        { productId: id.TINT, qty: 35, stageKind: 'hands_on' },
        { productId: id.TINT, qty: 15, stageKind: 'hands_on', optionId: w.option.long },
        { productId: id.GLOSS, qty: 20, stageKind: 'rinse', optionId: w.option.gloss },
      ],
    }),
  );
  ok(await w.stock.post(`/v1/services/${w.service.cut}/recipes`, { basedOn: 0, lines: [{ productId: id.GLOSS, qty: 5, stageKind: 'hands_on' }] }));
});

describe('TBL-058 the material of an extra', () => {
  it('is quoted with price and time, changes nothing when declined, and is planned once accepted', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    let s = await begin(w, w.rani, v);
    const planned = async () => {
      const sheet = ok(await w.rani.get(`${base()}/usage/${v.id}`));
      return Object.fromEntries(
        ['TINT', 'GLOSS'].map((k) => [k, sheet.items.flatMap((i: any) => i.lines).reduce((a: number, l: any) => a + (l.productId === id[k] ? l.expected : 0), 0)]),
      );
    };
    const facts = async () =>
      Promise.all([
        planned(),
        sql('SELECT quote_total, starts, ends, version FROM visits WHERE id = ?', v.id),
        sql('SELECT price, options, starts, ends FROM visit_items WHERE visit_id = ?', v.id),
        sql('SELECT resource_id, starts, ends FROM claims WHERE visit_id = ? ORDER BY starts, resource_id', v.id),
        sql('SELECT product_id, qty FROM stock_levels ORDER BY product_id'),
      ]);
    const offer = async (body: object) => {
      s = await work(w.rani, v);
      return w.rani.post(`${v.care}/changes`, { version: s.version, note: '', ...body });
    };
    const seen = async (changeId: string) => ok(await v.client.get(v.own)).changes.find((c: any) => c.id === changeId);
    const decide = async (changeId: string, decision: string) => ok(await v.client.post(`${v.own}/changes/${changeId}`, { decision }));

    const before = await facts();
    expect(before[0]).toEqual({ TINT: 35, GLOSS: 0 });
    const long = { type: 'option', itemId: s.items[0].id, optionId: w.option.long };
    const no = ok(await offer(long));
    expect(await seen(no.id)).toMatchObject({ state: 'proposed', priceDelta: 50_000, minutesDelta: 15, materials: [{ name: 'Pewarna', unit: 'ml', qty: 15 }] });
    await decide(no.id, 'decline');
    expect(await facts()).toEqual(before);

    await decide(ok(await offer(long)).id, 'accept');
    expect(await planned()).toEqual({ TINT: 50, GLOSS: 0 });

    // Thick hair: the practitioner names the extra product and amount.
    const more = { type: 'price', itemId: s.items[0].id, price: 400_000, minutes: 0, note: 'Rambut tebal' };
    const extra = (productId: string, qty = 25) => offer({ ...more, materials: [{ productId, qty }] });
    expect((await extra(id.SHAMPOO ?? '')).body.code).toBe('product_retired');
    expect((await extra('prd_unknown')).body.code).toBe('product_retired');
    const declined = ok(await extra(id.TINT ?? ''));
    expect((await seen(declined.id)).materials).toEqual([{ name: 'Pewarna', unit: 'ml', qty: 25 }]);
    await decide(declined.id, 'decline');
    expect(await planned()).toEqual({ TINT: 50, GLOSS: 0 });
    await decide(ok(await extra(id.TINT ?? '')).id, 'accept');
    expect(await planned()).toEqual({ TINT: 75, GLOSS: 0 });

    // Material alone, at the same price, is an offer too. Nothing at all is not.
    const same = { type: 'price', itemId: s.items[0].id, price: 400_000, minutes: 0, note: 'Tanpa biaya' };
    expect((await offer(same)).body.code).toBe('nothing_changed');
    const free = ok(await offer({ ...same, materials: [{ productId: id.GLOSS, qty: 1 }] }));
    ok(await w.rani.post(`${v.care}/changes/${free.id}/withdraw`));
    expect(await planned()).toEqual({ TINT: 75, GLOSS: 0 });

    // Another service brings the material of its own recipe.
    const cut = ok(await offer({ type: 'service', selection: pick(w.service.cut) }));
    expect((await seen(cut.id)).materials).toEqual([{ name: 'Cairan kilau', unit: 'ml', qty: 5 }]);
    await decide(cut.id, 'accept');
    expect(await planned()).toEqual({ TINT: 75, GLOSS: 5 });

    pass(200);
    await finish(w.rani, v);
    await drain(now() + 5);
    expect(Object.fromEntries((await sql('SELECT product_id, qty FROM stock_levels')).map((r) => [r.product_id, r.qty]))).toMatchObject({
      [id.TINT ?? '']: 925,
      [id.GLOSS ?? '']: 995,
    });
  });

  it('the practitioner can pick from products of the treatment room only', async () => {
    const { products } = ok(await w.rani.get(`${base()}/care/services`));
    expect(products.map((p: any) => p.name)).toEqual(['Cairan kilau', 'Pewarna']);
    expect(Object.keys(products[0]).sort()).toEqual(['id', 'name', 'unit']);
  });
});
