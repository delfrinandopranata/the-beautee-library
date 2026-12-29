import { exports } from 'cloudflare:workers';
import { beforeAll, expect, test } from 'vitest';
import { ok } from './care-helpers.ts';
import { day, guest, ORIGIN, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const catalog = async (slug = 'kemang') => (await (await guest()).get(`/v1/catalog?branch=${slug}`)).body;
const page = async (path = '/s/en/kemang') => (await exports.default.fetch(new Request(`${ORIGIN}${path}`))).text();

test('a message on the website shows from its first to its last day, at its own outlet', async () => {
  const put = (over: object, c = w.manager) =>
    c.put(`/v1/branches/${w.branch}/notice`, { textId: 'Libur panjang.', textEn: 'Long holiday.', from: day(0), to: day(2), version: 0, ...over });
  expect((await catalog()).notice).toBeNull();
  expect((await put({}, w.desk)).status).toBe(403);
  expect((await put({ to: day(-1) })).status).toBe(422);
  expect((await put({ textEn: ' ' })).status).toBe(422);
  expect(ok(await put({}))).toEqual({ version: 1 });
  expect((await catalog()).notice).toEqual({ id: 'Libur panjang.', en: 'Long holiday.' });
  expect((await catalog('ubud')).notice).toBeNull();
  expect(await page()).toContain('<strong>Long holiday.</strong>');
  expect((await put({})).body.code).toBe('stale_version');
  ok(await put({ from: day(1), version: 1 }));
  expect((await catalog()).notice).toBeNull();
  ok(await put({ from: day(-3), to: day(-1), version: 2 }));
  expect((await catalog()).notice).toBeNull();
  ok(await put({ from: day(-3), to: day(0), version: 3 }));
  expect((await catalog()).notice).not.toBeNull();
  ok(await put({ textId: '', textEn: '', version: 4 }));
  expect((await catalog()).notice).toBeNull();
  expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'branch.notice_removed'"))[0].n).toBe(1);
});

test('clients see a product only when the salon shows it, at an outlet that has kept it, and whether it is there', async () => {
  const body = { sku: 'SHOW', barcode: '', name: 'Serum <b>', kind: 'retail', baseUnit: 'ml', packSize: 50, price: 120_000, lotTracked: true };
  const id = ok(await w.stock.post('/v1/stock/products', { ...body, shown: true })).id as string;
  expect((await catalog()).products).toEqual([]);
  await sql("INSERT INTO lots (id, product_id, code, state) VALUES ('lot-show', ?, 'A', 'ok')", id);
  await sql("INSERT INTO stock_levels (branch_id, lot_id, product_id, qty) VALUES (?, 'lot-show', ?, 60)", w.branch, id);
  const shown = { id, name: 'Serum <b>', unit: 'ml', size: 50, price: 120_000, available: true };
  expect((await catalog()).products).toEqual([shown]);
  expect((await catalog('ubud')).products).toEqual([]);
  expect(await page()).toContain('<span>Serum &lt;b&gt;</span>');
  await sql("UPDATE stock_levels SET qty = 49 WHERE lot_id = 'lot-show'");
  expect((await catalog()).products).toEqual([{ ...shown, available: false }]);
  await sql("UPDATE stock_levels SET qty = 60 WHERE lot_id = 'lot-show'");
  await sql("UPDATE lots SET expires_on = ? WHERE id = 'lot-show'", day(-2));
  expect((await catalog()).products).toEqual([{ ...shown, available: false }]);

  // A form that does not know the choice leaves it as it is.
  const change = async (product: object, version: number, status = 'active') => ok(await w.stock.put(`/v1/stock/products/${id}`, { product, status, version }));
  await change(body, 1);
  expect((await catalog()).products).toHaveLength(1);
  await change(body, 2, 'retired');
  expect((await catalog()).products).toEqual([]);
  await change({ ...body, shown: false }, 3);
  expect((await catalog()).products).toEqual([]);
  await change({ ...body, shown: true }, 4);
  await change({ ...body, kind: 'backbar', price: null }, 5);
  expect((await sql('SELECT shown FROM products WHERE id = ?', id))[0].shown).toBe(0);
});
