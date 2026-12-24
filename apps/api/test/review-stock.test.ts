import { beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../src/core/context.ts';
import { returnWrites, sellWrites } from '../src/modules/operations/stock.ts';
import { drain } from './desk-helpers.ts';
import { at, bookDesk, day, key, member, now, pick, type Reply, sql, type World, world } from './helpers.ts';
import { system } from './insight-helpers.ts';

let w: World;
let supplier: string;
let other: Awaited<ReturnType<typeof member>>;
beforeAll(async () => {
  w = await world();
  supplier = (await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).body.id;
  other = await member('ubud', [{ role: 'stock', branchId: w.other }]);
});

const done = <T = any>(r: Reply): T => {
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const path = (p: string, branch = w.branch) => `/v1/branches/${branch}/stock/${p}`;
let n = 0;
const shape = (extra: object = {}) => ({ sku: `R-${n}`, barcode: '', name: `Item ${n}`, kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null, ...extra });
const product = async (extra: object = {}) => {
  n++;
  return done(await w.stock.post('/v1/stock/products', shape(extra))).id as string;
};
const opening = async (productId: string, code: string, qty: number, cost: number | null = 100_000, expiresOn: string | null = null) =>
  done(await w.manager.post(path(`products/${productId}/opening`), { lotCode: code, qty, cost, expiresOn })).lotId as string;
const level = async (lot: string, branch = w.branch) => (await sql('SELECT qty FROM stock_levels WHERE lot_id = ? AND branch_id = ?', lot, branch))[0]?.qty ?? 0;

let slot = 0;
async function serving() {
  const start = at(3 + Math.floor(slot / 4), ['09:00', '11:00', '13:00', '15:00'][slot % 4] ?? '09:00');
  slot++;
  const visitId = done(await bookDesk(w, start, [pick(w.service.colour, w.staff.rani)])).visitId as string;
  const item = (await sql('SELECT id FROM visit_items WHERE visit_id = ?', visitId))[0].id as string;
  await sql("UPDATE visits SET state = 'arrived' WHERE id = ?", visitId);
  await sql("UPDATE visits SET state = 'in_service', started_at = ? WHERE id = ?", now(), visitId);
  await sql(
    "INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, staff_id) VALUES (?, ?, ?, ?, 0, 'hands_on', 'x', 'x', 10, ?)",
    `${item}-0`,
    visitId,
    w.branch,
    item,
    w.staff.rani,
  );
  const url = `/v1/branches/${w.branch}/usage/${visitId}/items/${item}`;
  return { visitId, item, save: (version: number, lines: object[]) => w.stock.put(url, { version, lines: lines.map((l) => ({ stageId: `${item}-0`, ...l })) }) };
}
const balance = async (item: string, account: string) =>
  (
    await sql(
      "SELECT COALESCE(SUM(debit - credit), 0) AS n FROM entries e JOIN journals j ON j.id = e.journal_id WHERE j.source_type = 'usage' AND j.source_id LIKE ? AND account = ?",
      `${item}:%`,
      account,
    )
  )[0].n;

describe('a usage sheet corrected later', () => {
  it('gives product back to the lot it emptied as less use, not as a loss', async () => {
    const p = await product();
    const lot = await opening(p, 'A', 100);
    const v = await serving();
    done(await v.save(0, [{ productId: p, actual: 100 }]));
    expect(await level(lot)).toBe(0);
    done(await v.save(1, [{ productId: p, actual: 60 }]));
    expect(await level(lot)).toBe(40);
    expect(await sql("SELECT kind, qty FROM stock_moves WHERE lot_id = ? AND source LIKE 'usage:%' ORDER BY rowid", lot)).toEqual([
      { kind: 'consume', qty: -100 },
      { kind: 'consume', qty: 40 },
    ]);
    expect([await balance(v.item, '5100'), await balance(v.item, '5400')]).toEqual([60_000, 0]);
  });

  it('lets someone write down more than the emptied lot held, from the next lot', async () => {
    const p = await product();
    const first = await opening(p, 'A', 30, 100_000, day(20));
    const second = await opening(p, 'B', 100, 100_000, day(40));
    const v = await serving();
    done(await v.save(0, [{ productId: p, actual: 30 }]));
    const line = async () => done(await w.stock.get(`/v1/branches/${w.branch}/usage/${v.visitId}`)).items[0].lines.find((l: any) => l.productId === p);
    // The form sends back the lot it was given. A lot that is empty is no longer one to choose.
    const { lotId } = await line();
    done(await v.save(1, [{ productId: p, lotId, actual: 45 }]));
    expect([await level(first), await level(second)]).toEqual([0, 85]);
  });

  it('takes the cost of product given back to a recalled lot out of the account that carried it', async () => {
    const p = await product();
    const lot = await opening(p, 'A', 100);
    const v = await serving();
    done(await v.save(0, [{ productId: p, actual: 50 }]));
    await sql("UPDATE lots SET state = 'recalled' WHERE id = ?", lot);
    done(await v.save(1, [{ productId: p, actual: 20 }]));
    expect(await level(lot)).toBe(80);
    expect([await balance(v.item, '5100'), await balance(v.item, '5400')]).toEqual([20_000, 0]);
  });

  it('counts waste that turned out smaller at its smaller cost in the reports', async () => {
    const p = await product();
    await opening(p, 'A', 1000);
    const v = await serving();
    done(await v.save(0, [{ productId: p, actual: 0, waste: 100, wasteReason: 'Spilled' }]));
    done(await v.save(1, [{ productId: p, actual: 0, waste: 40, wasteReason: 'Spilled' }]));
    const report = done(
      await w.owner.ask('/v1/reports/custom', {
        dataset: 'products',
        dimensions: ['movement', 'item'],
        measures: ['moved', 'cost'],
        from: day(0),
        to: day(0),
        branchIds: [w.branch],
      }),
    );
    expect(report.rows.find((r: any) => r.keys[0] === 'waste' && r.keys[1] === `Item ${n}`)?.values).toEqual([-40, 4000]);
    const margin = done(await w.owner.get(`/v1/branches/${w.branch}/reports/margin?from=${day(0)}&to=${day(0)}`));
    expect(JSON.stringify(margin)).toContain('"waste":40,"wasteCost":4000');
    // The same sheets carry the cost shown next to the recipe.
    await sql("UPDATE visits SET state = 'completed', completed_at = ? WHERE id = ?", now(), v.visitId);
    done(await v.save(2, [{ productId: p, actual: 10, waste: 40, wasteReason: 'Spilled' }]));
    const before = done(await w.stock.get(path('recipes'))).services.find((s: any) => s.id === w.service.colour).actual.waste;
    done(await v.save(3, [{ productId: p, actual: 10, waste: 30, wasteReason: 'Spilled' }]));
    const after = done(await w.stock.get(path('recipes'))).services.find((s: any) => s.id === w.service.colour).actual.waste;
    expect(before - after).toBe(1000);
  });
});

describe('the unit of a product', () => {
  it('stays while an open order or a recipe holds amounts in it', async () => {
    const p = await product();
    const order = done(await w.stock.post(path('orders'), { supplierId: supplier, lines: [{ productId: p, qty: 12_000, cost: 1_200_000 }] })).id;
    const change = (extra: object, version: number) => w.stock.put(`/v1/stock/products/${p}`, { product: shape(extra), status: 'active', version });
    expect((await change({ baseUnit: 'pc', packSize: 1 }, 1)).body.code).toBe('product_in_use');
    done(await w.stock.post(path(`orders/${order}/finish`), { version: 1, reason: 'Wrong item' }));
    done(await change({ baseUnit: 'g' }, 1));
    done(await w.stock.post(`/v1/services/${w.service.colour}/recipes`, { basedOn: 0, lines: [{ productId: p, qty: 35, stageKind: 'hands_on' }] }));
    expect((await change({ baseUnit: 'pc' }, 2)).body.code).toBe('product_in_use');
    done(await change({ baseUnit: 'g', packSize: 500 }, 2));
    done(await w.stock.post(`/v1/services/${w.service.colour}/recipes`, { basedOn: 1, lines: [] }));
    done(await change({ baseUnit: 'pc', packSize: 500 }, 3));
  });
});

/** The same sequence on every run. */
function dice(seed: number) {
  let s = seed;
  const next = () => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    return s / 4_294_967_296;
  };
  return { int: (max: number) => Math.floor(next() * max), of: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T };
}

describe('any mix of work on the same shelf', () => {
  it('keeps every level equal to its movements and never below zero', { timeout: 30_000 }, async () => {
    const d = dice(20_261_224);
    const products = [await product({ kind: 'retail', packSize: 10, price: 50_000 }), await product({ kind: 'retail', packSize: 25, price: 80_000 })];
    const lots: string[] = [];
    for (const [i, p] of products.entries())
      for (const [code, expires] of [
        ['A', day(40)],
        ['B', null],
        ['OLD', day(-5)],
      ] as const)
        lots.push(await opening(p, code, 60 + 10 * i, 60_000, expires));
    const ids = JSON.stringify(products);
    const sheets = [await serving(), await serving()].map((v) => ({ ...v, version: 0 }));
    const sales: string[] = [];
    const orders: { id: string; productId: string; version: number }[] = [];
    let calls = 0;
    let refused = 0;

    /** Sales and returns are parts of checkout, so they are written the way checkout writes them. */
    const sale = async (make: (ctx: Ctx) => ReturnType<typeof sellWrites>) => {
      const ctx = system();
      try {
        await ctx.db.write(await make(ctx));
        return { status: 200, body: {} } as Reply;
      } catch (e: any) {
        return { status: e.status ?? 500, body: { code: e.code ?? e.message } } as Reply;
      }
    };
    const actions: (() => Promise<Reply>)[] = [
      () => w.stock.post(path(`lots/${d.of(lots)}/remove`), { kind: d.of(['waste', 'sample', 'supplier_return']), qty: 1 + d.int(30), reason: 'x' }),
      async () => {
        const v = d.of(sheets);
        const r = await v.save(v.version, [{ productId: d.of(products), actual: d.int(50), waste: d.int(15), wasteReason: 'x' }]);
        if (r.status < 300) v.version = r.body.version;
        return r;
      },
      () => w.stock.post(path('transfers'), { toBranchId: w.other, lines: [{ lotId: d.of(lots), qty: 1 + d.int(25) }] }),
      () => other.post(path('transfers', w.other), { toBranchId: w.branch, lines: [{ lotId: d.of(lots), qty: 1 + d.int(25) }] }),
      async () => {
        const t = (await sql("SELECT id, to_branch, lines FROM transfers WHERE state = 'in_transit' ORDER BY id LIMIT 1"))[0];
        if (!t) return { status: 404, body: { code: 'none' } } as Reply;
        const lines = JSON.parse(t.lines).map((l: any) => ({ lotId: l.lotId, received: Math.max(0, l.sent - d.int(3)) }));
        return (t.to_branch === w.branch ? w.stock : other).post(path(`transfers/${t.id}/receive`, t.to_branch), { reason: 'x', lines });
      },
      async () => {
        const lot = d.of(lots);
        return w.stock.post(path('counts'), { lines: [{ lotId: lot, counted: Math.max(0, (await level(lot)) + d.int(9) - 4) }] });
      },
      async () => {
        const c = (await sql("SELECT id FROM stock_counts WHERE state = 'submitted' ORDER BY id LIMIT 1"))[0];
        return c ? w.manager.post(path(`counts/${c.id}/decide`), { approve: d.int(4) > 0, reason: 'x' }) : ({ status: 404, body: { code: 'none' } } as Reply);
      },
      async () => {
        const id = key();
        const r = await sale((ctx) => sellWrites(ctx, w.branch, [{ productId: d.of(products), quantity: 1 + d.int(2) }], { kind: 'invoice', id }));
        if (r.status < 300) sales.push(id);
        return r;
      },
      () =>
        sale((ctx) =>
          returnWrites(ctx, w.branch, [{ productId: d.of(products), quantity: 1 }], { kind: 'refund', id: key(), sale: { kind: 'invoice', id: d.of(sales) ?? 'none' } }),
        ),
      async () => {
        const productId = d.of(products);
        const id = done(await w.stock.post(path('orders'), { supplierId: supplier, lines: [{ productId, qty: 50, cost: 50_000 }] })).id;
        const r = await w.manager.post(path(`orders/${id}/approve`), { version: 1 });
        orders.push({ id, productId, version: 2 });
        return r;
      },
      async () => {
        const o = orders[0];
        if (!o) return { status: 404, body: { code: 'none' } } as Reply;
        const r = await w.stock.post(path(`orders/${o.id}/receive`), {
          reference: key(),
          version: o.version,
          lines: [{ productId: o.productId, qty: 10 + d.int(20), cost: 9000, lotCode: 'B' }],
        });
        if (r.status < 300) o.version = r.body.version;
        if (r.body.state === 'received' || r.status >= 300) orders.shift();
        return r;
      },
    ];

    const check = async () => {
      expect(
        await sql(
          `SELECT * FROM (SELECT m.branch_id, m.lot_id, SUM(m.qty) AS moved, (SELECT qty FROM stock_levels s WHERE s.branch_id = m.branch_id AND s.lot_id = m.lot_id) AS level
             FROM stock_moves m WHERE m.product_id IN (SELECT value FROM json_each(?)) GROUP BY m.branch_id, m.lot_id) WHERE level IS NOT moved OR level < 0`,
          ids,
        ),
      ).toEqual([]);
    };
    for (let round = 0; round < 60; round++) {
      // Several people at the same moment, each with an own request.
      const replies = await Promise.all(Array.from({ length: 1 + d.int(4) }, () => d.of(actions)()));
      calls += replies.length;
      for (const r of replies) {
        expect(r.status, JSON.stringify(r.body)).toBeLessThan(500);
        if (r.status >= 300) refused++;
      }
      await check();
    }
    // The mix really did both: work that went through and work that was refused.
    expect(calls - refused).toBeGreaterThan(40);
    expect(refused).toBeGreaterThan(5);
    // What the sheets say was used and thrown away is what left the shelf for them.
    for (const v of sheets) {
      const moved = (await sql("SELECT COALESCE(-SUM(qty), 0) AS q FROM stock_moves WHERE source LIKE 'usage:' || ? || ':%'", v.item))[0].q;
      const used = (await sql('SELECT COALESCE(SUM(actual), 0) AS q FROM consumptions WHERE visit_id = ?', v.visitId))[0].q;
      const sheet = (await sql('SELECT waste FROM usage_sheets WHERE item_id = ?', v.item))[0];
      expect(moved).toBe(used + JSON.parse(sheet?.waste ?? '[]').reduce((a: number, x: any) => a + x.qty, 0));
    }
    // Everything received is on a shelf, on the road or accounted for.
    const road = (await sql("SELECT COALESCE(SUM(json_extract(j.value, '$.sent')), 0) AS q FROM transfers t, json_each(t.lines) j WHERE t.state = 'in_transit'"))[0].q;
    const sent = (await sql("SELECT COALESCE(-SUM(qty), 0) AS q FROM stock_moves WHERE kind IN ('transfer_out','transfer_in')"))[0].q;
    expect(sent).toBe(road);
    await drain(now() + 5);
    await check();
  });
});
