import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { rangeOf, rangeQuery, ratio } from './range.ts';

export function marginRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/margin',
    tag: 'reports',
    summary: 'Contribution of each service and product use, from the costs written down when the work was done',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.margin', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 366);
      const sold = sql`SELECT l.id, l.kind, l.ref_id, l.visit_item_id, l.title_id, l.title_en, l.qty, l.earned, l.staff, i.id AS invoice_id, i.total
        FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id WHERE i.branch_id = ${b.id} AND i.business_date BETWEEN ${r.from} AND ${r.to} AND i.state NOT IN ('draft','void') AND l.kind IN ('service','product')`;
      const w = (rest: ReturnType<typeof sql>) => ({ sql: `WITH s AS (${sold.sql}) ${rest.sql}`, args: [...sold.args, ...rest.args] });
      const [lines, back, use, wages, fees, goods, products, team] = (await ctx.db.many([
        w(
          sql`SELECT kind, ref_id AS id, MAX(title_id) AS title_id, MAX(title_en) AS title_en, SUM(qty) AS qty, SUM(earned) AS net FROM s GROUP BY kind, ref_id ORDER BY net DESC LIMIT 300`,
        ),
        // Returns count on the date of the credit note, also when the sale was earlier.
        sql`SELECT l.kind, l.ref_id AS id, MAX(l.title_id) AS title_id, MAX(l.title_en) AS title_en, SUM(json_extract(x.value,'$.amount')) AS amount
            FROM refunds f JOIN json_each(f.lines) x JOIN invoice_lines l ON l.id = json_extract(x.value,'$.lineId')
            WHERE f.branch_id = ${b.id} AND f.business_date BETWEEN ${r.from} AND ${r.to} AND f.state = 'succeeded' AND l.kind IN ('service','product')
              AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = f.invoice_id AND i.state = 'void') GROUP BY l.kind, l.ref_id`,
        // Each treatment is complete only if its product use was written down with a cost for every product.
        w(sql`, u AS (SELECT s.ref_id AS id,
              (SELECT SUM(c.cost) FROM visit_stages g JOIN consumptions c ON c.stage_id = g.id WHERE g.item_id = s.visit_item_id) AS cost,
              (SELECT COUNT(*) FROM visit_stages g JOIN consumptions c ON c.stage_id = g.id WHERE g.item_id = s.visit_item_id) AS n,
              (SELECT COUNT(*) FROM visit_stages g JOIN consumptions c ON c.stage_id = g.id WHERE g.item_id = s.visit_item_id AND c.cost IS NULL) AS uncosted,
              (SELECT u.recipe_id IS NOT NULL OR u.state = 'recorded' FROM usage_sheets u WHERE u.item_id = s.visit_item_id AND u.shortages = '[]') AS sheet
              FROM s WHERE s.kind = 'service')
            SELECT id, COUNT(*) AS treatments, COALESCE(SUM(cost),0) AS cost, COALESCE(SUM(uncosted > 0 OR COALESCE(sheet, 0) = 0),0) AS unknown FROM u GROUP BY id`),
        sql`SELECT l.kind, l.ref_id AS id, SUM(e.amount) AS amount FROM earnings e JOIN invoice_lines l ON l.id = e.invoice_line_id
            WHERE e.branch_id = ${b.id} AND e.date BETWEEN ${r.from} AND ${r.to} AND e.kind IN ('commission','commission_reversal') AND l.kind IN ('service','product') GROUP BY l.kind, l.ref_id`,
        // Provider fees follow each line's share of its bill. A payment without a statement has no known fee yet.
        w(sql`, p AS (SELECT t.invoice_id, SUM(x.fee) AS fee, SUM(x.id IS NULL) AS waiting FROM tenders t LEFT JOIN settlement_lines x ON x.tender_id = t.id
                WHERE t.invoice_id IN (SELECT invoice_id FROM s) AND t.method IN ('qris','card') AND t.state IN ('verified','disputed') GROUP BY t.invoice_id)
            SELECT s.kind, s.ref_id AS id, COALESCE(SUM(CASE WHEN s.total > 0 THEN 1.0 * p.fee * s.earned / s.total END),0) AS amount, SUM(p.waiting > 0) AS waiting FROM s JOIN p ON p.invoice_id = s.invoice_id GROUP BY s.kind, s.ref_id`),
        // Sold goods keep the cost of the movement that left the shelf.
        sql`SELECT product_id AS id, SUM(CASE WHEN kind = 'sale' THEN cost ELSE -cost END) AS cost, SUM(cost IS NULL) AS unknown, COUNT(*) AS n FROM stock_moves
            WHERE branch_id = ${b.id} AND at >= ${r.start} AND at < ${r.end} AND kind IN ('sale','sale_return') GROUP BY product_id`,
        sql`SELECT p.id, p.name, p.base_unit AS unit, COALESCE(c.expected,0) AS expected, COALESCE(c.actual,0) AS actual, c.cost, COALESCE(c.unknown,0) AS unknown,
              COALESCE(m.waste,0) AS waste, m.waste_cost AS wasteCost, COALESCE(m.waste_unknown,0) AS wasteUnknown, (SELECT COALESCE(SUM(qty),0) FROM stock_levels WHERE branch_id = ${b.id} AND product_id = p.id) AS onHand
            FROM products p
            LEFT JOIN (SELECT product_id, SUM(expected) AS expected, SUM(actual) AS actual, SUM(cost) AS cost, SUM(cost IS NULL) AS unknown FROM consumptions WHERE branch_id = ${b.id} AND at >= ${r.start} AND at < ${r.end} GROUP BY product_id) c ON c.product_id = p.id
            LEFT JOIN (SELECT product_id, -SUM(qty) AS waste, SUM(-sign(qty) * cost) AS waste_cost, SUM(cost IS NULL) AS waste_unknown FROM stock_moves WHERE branch_id = ${b.id} AND at >= ${r.start} AND at < ${r.end} AND kind = 'waste' GROUP BY product_id) m ON m.product_id = p.id
            WHERE c.product_id IS NOT NULL OR m.product_id IS NOT NULL ORDER BY COALESCE(c.cost,0) + COALESCE(m.waste_cost,0) DESC, p.name LIMIT 200`,
        // Net sales split by the shares written on the bill.
        w(sql`, q AS (SELECT json_extract(x.value,'$.staffId') AS staff_id, 1.0 * s.earned * json_extract(x.value,'$.weight') / NULLIF((SELECT SUM(json_extract(y.value,'$.weight')) FROM json_each(s.staff) y),0) AS net FROM s JOIN json_each(s.staff) x)
            SELECT q.staff_id AS id, f.name, ROUND(SUM(q.net)) AS net, COUNT(*) AS lines, (SELECT COALESCE(SUM(amount),0) FROM earnings e WHERE e.branch_id = ${b.id} AND e.staff_id = q.staff_id AND e.date BETWEEN ${r.from} AND ${r.to}
              AND e.kind IN ('commission','commission_reversal')) AS commission FROM q JOIN staff f ON f.id = q.staff_id GROUP BY q.staff_id ORDER BY net DESC LIMIT 100`),
      ])) as [
        { kind: string; id: string; title_id: string; title_en: string; qty: number; net: number }[],
        { kind: string; id: string; title_id: string; title_en: string; amount: number }[],
        { id: string; treatments: number; cost: number; unknown: number }[],
        { kind: string; id: string; amount: number }[],
        { kind: string; id: string; amount: number; waiting: number }[],
        { id: string; cost: number | null; unknown: number; n: number }[],
        {
          id: string;
          name: string;
          unit: string;
          expected: number;
          actual: number;
          cost: number | null;
          unknown: number;
          waste: number;
          wasteCost: number | null;
          wasteUnknown: number;
          onHand: number;
        }[],
        { id: string; name: string; net: number; lines: number; commission: number }[],
      ];
      const same = <T extends { kind: string; id: string }>(list: readonly T[], x: { kind: string; id: string }) => list.find((y) => y.kind === x.kind && y.id === x.id);
      const only = back.filter((x) => !same(lines, x)).map((x) => ({ ...x, qty: 0, net: 0 }));
      const items = [...lines, ...only].map((l) => {
        const u = use.find((x) => x.id === l.id);
        const g = goods.find((x) => x.id === l.id);
        const net = l.net - (same(back, l)?.amount ?? 0);
        const missing = l.kind === 'service' ? (u?.unknown ?? 0) : g ? g.unknown : l.qty > 0 ? 1 : 0;
        const cost = missing ? null : l.kind === 'service' ? (u?.cost ?? 0) : (g?.cost ?? 0);
        const commission = same(wages, l)?.amount ?? 0;
        const fee = same(fees, l);
        const contribution = cost === null ? null : net - cost - commission - Math.round(fee?.amount ?? 0);
        return {
          kind: l.kind as 'service' | 'product',
          id: l.id,
          name: { id: l.title_id, en: l.title_en },
          qty: l.qty,
          net,
          cost,
          missing,
          commission,
          fees: Math.round(fee?.amount ?? 0),
          feesWaiting: fee?.waiting ?? 0,
          contribution,
          share: contribution === null ? null : ratio(contribution, net),
        };
      });
      const known = items.filter((i) => i.contribution !== null);
      const sum = (f: (i: (typeof items)[number]) => number) => items.reduce((a, i) => a + f(i), 0);
      return {
        asOf: ctx.now,
        timeZone: b.time_zone,
        currency: b.currency,
        range: { from: r.from, to: r.to },
        included: ['products', 'commission', 'payment_fees'],
        excluded: ['wages', 'rent', 'marketing', 'waste', 'other_expenses'],
        items,
        total: {
          net: sum((i) => i.net),
          commission: sum((i) => i.commission),
          fees: sum((i) => i.fees),
          // One unknown cost makes the whole total unknown, so it is never quietly too good.
          cost: items.every((i) => i.cost !== null) ? sum((i) => i.cost ?? 0) : null,
          contribution: known.length === items.length ? known.reduce((a, i) => a + (i.contribution ?? 0), 0) : null,
          unknown: items.length - known.length,
        },
        products: products.map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          expected: p.expected,
          actual: p.actual,
          cost: p.unknown ? null : (p.cost ?? 0),
          waste: p.waste,
          wasteCost: p.wasteUnknown ? null : (p.wasteCost ?? 0),
          onHand: p.onHand,
        })),
        staff: team,
      };
    },
  });
}
