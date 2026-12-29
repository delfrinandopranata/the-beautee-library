import { addDays, toLocal } from '@tbl/domain';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { branchParam, EXPIRING_DAYS } from './products.ts';
import { costOf } from './stock.ts';

/** A product that nobody sold or used for this long stands still. */
const IDLE_DAYS = 90;

interface Level {
  id: string;
  name: string;
  kind: 'retail' | 'backbar' | 'sample' | 'supply';
  baseUnit: 'ml' | 'g' | 'pc';
  packSize: number;
  qty: number;
  cost: number | null;
  expiresOn: string | null;
}

export function valueRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/stock/value',
    tag: 'stock',
    summary: 'What the stock of an outlet cost, how much of it expires soon, and what nobody sold or used for a while',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.manage', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const soon = addDays(toLocal(ctx.now, b.time_zone).date, EXPIRING_DAYS);
      const [levels, moved] = (await ctx.db.many([
        sql`SELECT p.id, p.name, p.kind, p.base_unit AS baseUnit, p.pack_size AS packSize, s.qty, l.cost_per_1000 AS cost, l.expires_on AS expiresOn
            FROM stock_levels s JOIN lots l ON l.id = s.lot_id JOIN products p ON p.id = s.product_id
            WHERE s.branch_id = ${b.id} AND s.qty > 0`,
        // The index lists the movements of a product by time, so each look stops at the first row that fits.
        sql`SELECT p.id,
              (SELECT m.at FROM stock_moves m WHERE m.branch_id = ${b.id} AND m.product_id = p.id AND m.kind IN ('sale','consume','sample') ORDER BY m.at DESC LIMIT 1) AS used,
              (SELECT m.at FROM stock_moves m WHERE m.branch_id = ${b.id} AND m.product_id = p.id ORDER BY m.at LIMIT 1) AS first
            FROM (SELECT DISTINCT product_id AS id FROM stock_levels WHERE branch_id = ${b.id} AND qty > 0) p`,
      ])) as [Level[], { id: string; used: number | null; first: number | null }[]];
      const last = new Map(moved.map((m) => [m.id, m]));
      const products = new Map<
        string,
        Omit<Level, 'cost' | 'expiresOn'> & { value: number; missing: number; expiring: number; expiringQty: number; usedAt: number | null; idle: boolean }
      >();
      for (const { cost, expiresOn, ...l } of levels) {
        const m = last.get(l.id);
        const p = products.get(l.id) ?? {
          ...l,
          qty: 0,
          value: 0,
          missing: 0,
          expiring: 0,
          expiringQty: 0,
          usedAt: m?.used ?? null,
          idle: (m?.used ?? m?.first ?? ctx.now) < ctx.now - IDLE_DAYS * 86_400,
        };
        const worth = costOf(l.qty, cost);
        p.qty += l.qty;
        p.value += worth ?? 0;
        if (worth === null) p.missing += l.qty;
        if (expiresOn !== null && expiresOn <= soon) {
          p.expiring += worth ?? 0;
          p.expiringQty += l.qty;
        }
        products.set(l.id, p);
      }
      const list = [...products.values()].sort((x, y) => y.value - x.value || x.name.localeCompare(y.name));
      const sum = (of: (p: (typeof list)[number]) => number) => list.reduce((n, p) => n + of(p), 0);
      return {
        asOf: ctx.now,
        expiringDays: EXPIRING_DAYS,
        idleDays: IDLE_DAYS,
        total: { value: sum((p) => p.value), expiring: sum((p) => p.expiring), idle: sum((p) => (p.idle ? p.value : 0)), missing: list.filter((p) => p.missing > 0).length },
        products: list,
      };
    },
  });
}
