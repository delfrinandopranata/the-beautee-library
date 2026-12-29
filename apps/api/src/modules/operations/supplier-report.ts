import { toLocal } from '@tbl/domain';
import { need } from '../../core/context.ts';
import { json, sql } from '../../core/db.ts';
import { type App, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { rangeOf, rangeQuery } from '../insight/range.ts';
import { branchParam } from './products.ts';

interface Delivery {
  supplierId: string;
  supplier: string;
  at: number;
  /** When the order went out, or was approved where nobody noted that. */
  asked: number | null;
  expectedOn: string | null;
  lines: string;
  differs: number;
  /** The first delivery of its order. */
  first: number;
}
type Line = { productId: string; qty: number; cost: number | null };

/** The most price changes one report names. */
const CHANGES = 20;
/** Smaller differences come from rounding a price over its quantity. */
const MATTERS = 0.01;

export function supplierReportRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/stock/suppliers-report',
    tag: 'stock',
    summary: 'What came from each supplier: its cost, how long it took, whether it was on time and complete, and which purchase prices changed',
    access: 'staff',
    params: branchParam,
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.manage', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const range = rangeOf(b, query, 366);
      const rows = await ctx.db.all<Delivery>(
        sql`SELECT s.id AS supplierId, s.name AS supplier, r.at, COALESCE(o.sent_at, o.approved_at) AS asked, o.expected_on AS expectedOn, r.lines, r.discrepancy <> '' AS differs,
            NOT EXISTS (SELECT 1 FROM receipts e WHERE e.order_id = o.id AND (e.at < r.at OR (e.at = r.at AND e.id < r.id))) AS first
          FROM purchase_orders o CROSS JOIN receipts r ON r.order_id = o.id JOIN suppliers s ON s.id = o.supplier_id
          WHERE o.branch_id = ${b.id} AND r.at >= ${range.start} AND r.at < ${range.end} ORDER BY r.at, r.id`,
      );
      const suppliers = new Map<
        string,
        { id: string; name: string; spent: number; unpriced: number; deliveries: number; waited: number[]; promised: number; late: number; differs: number }
      >();
      const prices = new Map<string, { productId: string; supplierId: string; from: number; to: number; at: number }>();
      for (const r of rows) {
        const s = suppliers.get(r.supplierId) ?? {
          id: r.supplierId,
          name: r.supplier,
          spent: 0,
          unpriced: 0,
          deliveries: 0,
          waited: [],
          promised: 0,
          late: 0,
          differs: 0,
        };
        suppliers.set(r.supplierId, s);
        s.deliveries++;
        s.differs += r.differs;
        if (r.first) {
          if (r.asked !== null) s.waited.push(Math.max(0, r.at - r.asked) / 86_400);
          if (r.expectedOn) {
            s.promised++;
            if (toLocal(r.at, b.time_zone).date > r.expectedOn) s.late++;
          }
        }
        // Two lots of a product in one delivery count as one price.
        const came = new Map<string, { qty: number; cost: number }>();
        for (const l of json<Line[]>(r.lines, [])) {
          if (l.cost === null) {
            s.unpriced++;
            continue;
          }
          s.spent += l.cost;
          const c = came.get(l.productId) ?? { qty: 0, cost: 0 };
          came.set(l.productId, { qty: c.qty + l.qty, cost: c.cost + l.cost });
        }
        for (const [productId, c] of came) {
          const key = `${r.supplierId} ${productId}`;
          const per = c.cost / c.qty;
          const p = prices.get(key);
          if (p) Object.assign(p, { to: per, at: r.at });
          else prices.set(key, { productId, supplierId: r.supplierId, from: per, to: per, at: r.at });
        }
      }
      const moved = [...prices.values()].filter((p) => p.from > 0 && Math.abs(p.to / p.from - 1) >= MATTERS).sort((x, y) => y.to / y.from - x.to / x.from || y.at - x.at);
      const ids = JSON.stringify([...new Set(moved.map((p) => p.productId))]);
      const names = moved.length
        ? await ctx.db.all<{ id: string; name: string; packSize: number }>(
            sql`SELECT id, name, pack_size AS packSize FROM products WHERE id IN (SELECT value FROM json_each(${ids}))`,
          )
        : [];
      const list = [...suppliers.values()]
        .map(({ waited, ...s }) => ({ ...s, days: waited.length ? waited.reduce((a, n) => a + n, 0) / waited.length : null }))
        .sort((x, y) => y.spent - x.spent || x.name.localeCompare(y.name));
      return {
        asOf: ctx.now,
        spent: list.reduce((n, s) => n + s.spent, 0),
        suppliers: list,
        /** The first and the last price of one pack in the period, the greatest rise first. */
        prices: moved.slice(0, CHANGES).flatMap((p) => {
          const product = names.find((n) => n.id === p.productId);
          if (!product) return [];
          const pack = (per: number) => Math.round(per * product.packSize);
          return [
            {
              productId: p.productId,
              name: product.name,
              supplier: suppliers.get(p.supplierId)?.name ?? '',
              from: pack(p.from),
              to: pack(p.to),
              change: p.to / p.from - 1,
              at: p.at,
            },
          ];
        }),
        more: Math.max(0, moved.length - CHANGES),
      };
    },
  });
}
