import { beforeAll, describe, expect, it } from 'vitest';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, key, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let tint: string;
let gloss: string;
let lot: string;
beforeAll(async () => {
  w = await world();
  const add = async (sku: string, name: string, cost: number | null) => {
    const id = (await w.stock.post('/v1/stock/products', { sku, barcode: '', name, kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null })).body.id;
    const l = await w.manager.post(`/v1/branches/${w.branch}/stock/products/${id}/opening`, { lotCode: `${sku}-1`, qty: 1000, cost });
    return [id, l.body.lotId] as const;
  };
  [tint, lot] = await add('TINT', 'Tint', 200_000);
  [gloss] = await add('GLOSS', 'Gloss', null);
});

let slot = 0;
/** A visit in service with its stages, as the care area leaves it. */
async function serving(options: string[] = []) {
  const start = at(3 + Math.floor(slot / 4), ['09:00', '11:00', '13:00', '15:00'][slot % 4] ?? '09:00');
  slot++;
  const b = await bookDesk(w, start, [pick(w.service.colour, w.staff.rani, options)]);
  expect(b.status).toBe(201);
  const visitId = b.body.visitId ?? b.body.id;
  const item = (await sql('SELECT id FROM visit_items WHERE visit_id = ?', visitId))[0].id as string;
  await sql("UPDATE visits SET state = 'arrived' WHERE id = ?", visitId);
  await sql("UPDATE visits SET state = 'in_service', started_at = ? WHERE id = ?", now(), visitId);
  for (const [i, kind] of ['hands_on', 'processing', 'rinse'].entries())
    await sql(
      'INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 10, ?)',
      `${item}-${i}`,
      visitId,
      w.branch,
      item,
      i,
      kind,
      kind,
      kind,
      w.staff.rani,
    );
  return { visitId, item, stage: `${item}-0` };
}
async function complete(visitId: string, times = 1) {
  await sql("UPDATE visits SET state = 'completed', completed_at = ? WHERE id = ?", now(), visitId);
  for (let i = 0; i < times; i++)
    await sql("INSERT INTO outbox (id, topic, branch_id, payload, dedupe) VALUES (?, 'visit.completed', ?, ?, ?)", key(), w.branch, JSON.stringify({ visitId, version: 5 }), key());
  await drain(now() + 5);
}
const shelf = async (id: string) => (await sql('SELECT SUM(qty) AS q FROM stock_levels WHERE product_id = ? AND branch_id = ?', id, w.branch))[0].q;
const recipe = async (qty: number, basedOn: number) =>
  w.stock.post(`/v1/services/${w.service.colour}/recipes`, {
    basedOn,
    lines: [
      { productId: tint, qty, stageKind: 'hands_on' },
      { productId: gloss, qty: 20, stageKind: 'rinse', optionId: w.option.gloss },
    ],
  });
const usage = (visitId: string) => `/v1/branches/${w.branch}/usage/${visitId}`;

describe('service recipes', () => {
  it('a bottle of 1 L minus 35 mL leaves 965 mL at this outlet, and a repeated completion consumes one dose', async () => {
    expect((await recipe(35, 0)).status).toBe(201);
    expect((await recipe(35, 0)).body.code).toBe('stale_version');
    const v = await serving();
    await complete(v.visitId, 3);
    expect(await shelf(tint)).toBe(965);
    expect(await shelf(gloss)).toBe(1000);
    const rows = await sql('SELECT stage_id, lot_id, expected, actual, cost, staff_id FROM consumptions WHERE visit_id = ?', v.visitId);
    expect(rows).toEqual([{ stage_id: v.stage, lot_id: lot, expected: 35, actual: 35, cost: 7000, staff_id: w.staff.rani }]);
    // The ledger carries the same cost once.
    expect(
      await sql(
        "SELECT account, debit, credit FROM entries e JOIN journals j ON j.id = e.journal_id WHERE j.source_type = 'usage' AND j.source_id = ? ORDER BY account",
        `${v.visitId}:completed`,
      ),
    ).toEqual([
      { account: '1200', debit: 0, credit: 7000 },
      { account: '5100', debit: 7000, credit: 0 },
    ]);
  });
  it('adds products of a chosen variation and keeps an unknown cost unknown', async () => {
    const v = await serving([w.option.gloss as string]);
    await complete(v.visitId);
    expect(await shelf(gloss)).toBe(980);
    expect(await sql('SELECT cost FROM consumptions WHERE visit_id = ? AND product_id = ?', v.visitId, gloss)).toEqual([{ cost: null }]);
    const list = (await w.stock.get(`/v1/branches/${w.branch}/stock/recipes`)).body.services.find((s: any) => s.id === w.service.colour);
    expect(list.expectedCost).toBe(7000);
    expect(list.actual).toMatchObject({ visits: 2, average: null });
  });
  it('a visit follows the recipe it began with', async () => {
    const v = await serving();
    await new Promise((r) => setTimeout(r, 1100));
    expect((await recipe(90, 1)).status).toBe(201);
    const before = await shelf(tint);
    await complete(v.visitId);
    expect(before - (await shelf(tint))).toBe(35);
    await expect(sql("UPDATE recipes SET lines = '[]'")).rejects.toThrow(/version_immutable/);
  });
});

describe('actual usage', () => {
  it('the practitioner writes down use and waste, corrects it, and completion does not add the recipe on top', async () => {
    const v = await serving();
    const before = await shelf(tint);
    const sheet = (await w.rani.get(usage(v.visitId))).body;
    expect(sheet.items[0]).toMatchObject({ state: 'open', version: 0, lines: [{ productId: tint, expected: 90, actual: 90 }] });
    const line = { stageId: v.stage, productId: tint, actual: 40, waste: 5, wasteReason: 'Mixed too much' };
    const put = (body: object, k = key()) => w.rani.put(`${usage(v.visitId)}/items/${v.item}`, body, k);
    expect((await put({ version: 0, lines: [{ ...line, wasteReason: '' }] })).body.code).toBe('reason_required');
    const k = key();
    expect((await put({ version: 0, lines: [line] }, k)).body.version).toBe(1);
    expect((await put({ version: 0, lines: [line] }, k)).body.version).toBe(1);
    expect(before - (await shelf(tint))).toBe(45);
    expect((await put({ version: 0, lines: [line] })).body.code).toBe('stale_version');
    expect((await put({ version: 1, lines: [{ ...line, actual: 30, lotId: lot }] })).status).toBe(200);
    expect(before - (await shelf(tint))).toBe(35);
    await complete(v.visitId);
    expect(before - (await shelf(tint))).toBe(35);
    // Every step stays in the movement history.
    expect(await sql('SELECT kind, qty FROM stock_moves WHERE source LIKE ? ORDER BY rowid', `usage:${v.item}:%`)).toEqual([
      { kind: 'waste', qty: -5 },
      { kind: 'consume', qty: -40 },
      { kind: 'consume', qty: 10 },
    ]);
  });
  it('is closed to colleagues, the desk and other outlets, and refuses more than the shelf holds', async () => {
    const v = await serving();
    expect((await w.mira.get(usage(v.visitId))).status).toBe(404);
    expect((await w.desk.get(usage(v.visitId))).status).toBe(404);
    expect((await w.finance.get(usage(v.visitId))).status).toBe(403);
    expect((await w.owner.get(`/v1/branches/${w.other}/usage/${v.visitId}`)).status).toBe(404);
    const r = await w.rani.put(`${usage(v.visitId)}/items/${v.item}`, { version: 0, lines: [{ stageId: v.stage, productId: tint, actual: 5000 }] });
    expect(r.body.code).toBe('stock_insufficient');
  });
  it('a service that used nothing stays at nothing, and a short shelf is listed for review', async () => {
    const none = await serving();
    const before = await shelf(tint);
    expect((await w.rani.put(`${usage(none.visitId)}/items/${none.item}`, { version: 0, lines: [] })).status).toBe(200);
    await complete(none.visitId);
    expect(await shelf(tint)).toBe(before);
    await w.stock.post(`/v1/branches/${w.branch}/stock/lots/${lot}/remove`, { kind: 'waste', qty: before - 60, reason: 'Dropped' });
    const short = await serving();
    await complete(short.visitId);
    expect(await shelf(tint)).toBe(0);
    const review = (await w.stock.get(`/v1/branches/${w.branch}/stock/usage-review`)).body.sheets;
    expect(review[0]).toMatchObject({ visitId: short.visitId, shortages: [{ productId: tint, qty: 30 }] });
  });
  it('a refund after treatment never puts an opened product back', async () => {
    const before = await shelf(tint);
    const v = await sql("SELECT id FROM visits WHERE state = 'completed' LIMIT 1");
    await sql(
      "INSERT INTO outbox (id, topic, branch_id, payload, dedupe) VALUES ('rf1', 'refund.settled', ?, ?, 'rf1')",
      w.branch,
      JSON.stringify({ refundId: 'x', invoiceId: 'y', visitId: v[0].id, clientId: null }),
    );
    await drain(now() + 5);
    expect(await shelf(tint)).toBe(before);
    expect((await sql("SELECT COUNT(*) AS n FROM stock_moves WHERE kind = 'sale_return'"))[0].n).toBe(0);
    // A consumable cannot be returned through a sale either.
    const { returnWrites } = await import('../src/modules/operations/stock.ts');
    const { Db } = await import('../src/core/db.ts');
    const { env } = await import('cloudflare:workers');
    await expect(
      returnWrites({ db: new Db(env.DB), now: now(), actor: { id: 'x' } } as any, w.branch, [{ productId: tint, quantity: 1 }], { kind: 'refund', id: 'x' }),
    ).rejects.toMatchObject({
      code: 'return_exceeds_sale',
    });
  });
});
