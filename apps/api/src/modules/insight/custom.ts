import { toCsv, toDecimal, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { auditStatements } from '../../core/command.ts';
import { type Ctx, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, json, type Statement, sql } from '../../core/db.ts';
import { invalid, notFound } from '../../core/errors.ts';
import type { Permission } from '../../core/permissions.ts';
import { type App, id, lazy, localDate, obj, read, required, version, write } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';
import { compose } from '../crm/shared.ts';
import { type Range, rangeOf, shift } from './range.ts';

const SHOWN = 500;
const EXPORTED = 5000;

type Unit = 'money' | 'count' | 'minutes' | 'quantity';
interface Measure {
  sql: string;
  unit: Unit;
  permission?: Permission;
}
interface Dataset {
  permission: Permission;
  dimensions: Record<string, string>;
  measures: Record<string, Measure>;
  from: (b: BranchRow, r: Range, title: Title, dimensions: readonly string[]) => Statement;
}
/** The name on the bill or booking, in the language of the reader. */
type Title = 'title_id' | 'title_en';
const DAY = "strftime('%Y-%m-%d', at, 'unixepoch')";
const MONTH = "strftime('%Y-%m', at, 'unixepoch')";
const WEEKDAY = "strftime('%w', at, 'unixepoch')";

/**
 * Sales per person. A line that several people did or sold is split by the weights on the bill. What does not divide
 * goes to the first of them, so the parts always add up to the line. The line and its bill count for each of them.
 */
function perPerson(sales: Statement): Statement {
  const part = (column: string) =>
    `q.${column} * (x.value ->> 'weight') / q.whole + CASE x.key WHEN 0 THEN q.${column} - (SELECT SUM(q.${column} * (y.value ->> 'weight') / q.whole) FROM json_each(q.team) y) ELSE 0 END AS ${column}`;
  return compose(
    `SELECT q.date, q.kind, q.item, ${part('net')}, ${part('tax')}, ${part('discount')}, q.qty, q.bill, s.name AS staff FROM (
      SELECT *, (SELECT SUM(z.value ->> 'weight') FROM json_each(team) z) AS whole FROM (
        SELECT *, CASE WHEN (SELECT SUM(w.value ->> 'weight') FROM json_each(people) w) > 0 THEN people ELSE '[{"weight":1}]' END AS team FROM (`,
    sales,
    `))) q JOIN json_each(q.team) x LEFT JOIN staff s ON s.id = x.value ->> 'staffId' WHERE x.value ->> 'weight' > 0 OR x.key = 0`,
  );
}

/**
 * Everything a custom report may use. A definition only names entries of this list, so no text from a
 * request ever becomes part of a query. No client fields exist here.
 */
export const DATASETS: Record<'sales' | 'visits' | 'products', Dataset> = {
  sales: {
    permission: 'reports.sales',
    dimensions: { day: 'date', month: 'substr(date,1,7)', kind: 'kind', item: 'item', staff: "COALESCE(staff,'')" },
    measures: {
      net: { sql: 'SUM(net)', unit: 'money' },
      tax: { sql: 'SUM(tax)', unit: 'money' },
      discount: { sql: 'SUM(discount)', unit: 'money' },
      sold: { sql: 'SUM(qty)', unit: 'count' },
      bills: { sql: 'COUNT(DISTINCT bill)', unit: 'count' },
    },
    // Returns are rows of their own on the date of the credit note. A cancelled sale is left out as a whole.
    from: (b, r, title, dimensions) => {
      const sales = compose(
        `SELECT i.business_date AS date, l.kind, l.${title} AS item, `,
        sql`l.earned AS net, l.tax, l.discount, l.qty, i.id AS bill, l.staff AS people
        FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id WHERE i.branch_id = ${b.id} AND i.business_date BETWEEN ${r.from} AND ${r.to} AND i.state NOT IN ('draft','void') AND l.kind IN ('service','product')
      UNION ALL SELECT f.business_date, l.kind, `,
        `l.${title}`,
        sql`, -json_extract(x.value,'$.amount'), -json_extract(x.value,'$.tax'), 0, 0, NULL, l.staff
        FROM refunds f JOIN json_each(f.lines) x JOIN invoice_lines l ON l.id = json_extract(x.value,'$.lineId')
        WHERE f.branch_id = ${b.id} AND f.business_date BETWEEN ${r.from} AND ${r.to} AND f.state = 'succeeded' AND l.kind IN ('service','product')
          AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = f.invoice_id AND i.state = 'void')`,
      );
      return dimensions.includes('staff') ? perPerson(sales) : sales;
    },
  },
  visits: {
    permission: 'reports.capacity',
    dimensions: { day: DAY, month: MONTH, weekday: WEEKDAY, state: 'state', source: 'source', item: 'item', staff: "COALESCE(staff,'')" },
    measures: {
      visits: { sql: 'COUNT(DISTINCT visit)', unit: 'count' },
      treatments: { sql: 'COUNT(*)', unit: 'count' },
      quoted: { sql: 'SUM(price)', unit: 'money', permission: 'reports.sales' },
      minutes: { sql: 'SUM(seconds) / 60', unit: 'minutes' },
    },
    from: (b, r, title) =>
      compose(
        'SELECT ',
        shift('v.starts', r, b.time_zone),
        ` AS at, i.${title} AS item,`,
        sql` v.state, v.source, s.name AS staff, v.id AS visit, i.price, i.ends - i.starts AS seconds
          FROM visits v JOIN visit_items i ON i.visit_id = v.id LEFT JOIN staff s ON s.id = i.staff_id
          WHERE v.branch_id = ${b.id} AND v.starts >= ${r.start} AND v.starts < ${r.end} AND v.state NOT IN ('held','expired') AND v.confirmed_at IS NOT NULL`,
      ),
  },
  products: {
    permission: 'stock.manage',
    dimensions: { day: DAY, month: MONTH, movement: 'movement', item: 'item' },
    measures: {
      moved: { sql: 'SUM(qty)', unit: 'quantity' },
      moves: { sql: 'COUNT(*)', unit: 'count' },
      // Costs are stored without a sign. A movement against its usual direction is a correction and lowers the sum.
      // One movement without a known cost makes the sum unknown.
      cost: { sql: 'CASE WHEN SUM(cost IS NULL) > 0 THEN NULL ELSE SUM(cost) END', unit: 'money', permission: 'reports.margin' },
    },
    from: (b, r) =>
      compose(
        'SELECT ',
        shift('m.at', r, b.time_zone),
        sql` AS at, m.kind AS movement, p.name AS item, m.qty,
          CASE WHEN m.kind IN ('consume','sale','waste','sample','transfer_out','supplier_return') THEN -sign(m.qty) ELSE sign(m.qty) END * m.cost AS cost FROM stock_moves m JOIN products p ON p.id = m.product_id
          WHERE m.branch_id = ${b.id} AND m.at >= ${r.start} AND m.at < ${r.end}`,
      ),
  },
};

const definition = lazy(() =>
  obj({
    dataset: z.enum(['sales', 'visits', 'products']),
    dimensions: z.array(z.string().max(20)).min(1).max(2),
    measures: z.array(z.string().max(20)).min(1).max(4),
    from: localDate,
    to: localDate,
    branchIds: z.array(id).min(1).max(5),
  }),
);
export type Definition = z.output<ReturnType<typeof definition>>;
/** A saved view that follows the calendar. Its dates are those of the day that it was saved, for whoever cannot read the name. */
const follows = lazy(() => z.enum(['today', 'week', 'month', 'last_month', 'quarter', 'half', 'year']).nullable().default(null));

/** Every outlet and measure is checked again on every run, so a saved view never carries access with it. */
async function plan(ctx: Ctx, d: Definition) {
  const set = DATASETS[d.dataset];
  const measures = d.measures.map((m) => (Object.hasOwn(set.measures, m) ? set.measures[m] : undefined));
  if (new Set(d.dimensions).size !== d.dimensions.length || new Set(d.measures).size !== d.measures.length || new Set(d.branchIds).size !== d.branchIds.length) throw invalid();
  if (!d.dimensions.every((k) => Object.hasOwn(set.dimensions, k)) || !measures.every((m) => m !== undefined)) throw invalid();
  for (const b of d.branchIds) for (const p of new Set([set.permission, ...measures.flatMap((m) => m?.permission ?? [])])) need(ctx, p, b);
  const branches = await Promise.all(d.branchIds.map((b) => getBranch(ctx, b)));
  // Amounts in different currencies cannot share a column.
  if (new Set(branches.map((b) => b.currency)).size > 1) throw invalid('currencies_differ');
  return { set, measures, branches };
}

async function run(ctx: Ctx, d: Definition, limit: number) {
  const { set, branches } = await plan(ctx, d);
  const dims = d.dimensions.map((k, i) => `${set.dimensions[k]} AS d${i}`).join(', ');
  const sums = d.measures.map((k, i) => `${set.measures[k]?.sql} AS m${i}`).join(', ');
  const by = d.dimensions.map((_, i) => `d${i}`).join(', ');
  // Days and weekdays follow each other. A list of names starts with the largest, which also decides what is left out of a long one.
  const order = d.dimensions.length === 1 && !['day', 'month', 'weekday'].includes(d.dimensions[0] ?? '') ? `m0 IS NULL, m0 DESC, ${by}` : by;
  const title = ctx.locale === 'en' ? 'title_en' : 'title_id';
  const results = await ctx.db.many(
    branches.map((b) => compose(`SELECT ${dims}, ${sums} FROM (`, set.from(b, rangeOf(b, d, 366), title, d.dimensions), `) GROUP BY ${by} ORDER BY ${order} LIMIT ${limit + 1}`)),
  );
  const rows = (results as Record<string, string | number | null>[][]).flatMap((list, n) =>
    list.map((x) => ({
      branchId: branches[n]?.id ?? '',
      keys: d.dimensions.map((_, i) => String(x[`d${i}`] ?? '')),
      values: d.measures.map((_, i) => x[`m${i}`] as number | null),
    })),
  );
  return { branches, rows: rows.slice(0, limit), more: rows.length > limit, units: d.measures.map((m) => set.measures[m]?.unit ?? 'count') };
}

interface SavedRow {
  id: string;
  name: string;
  definition: string;
  version: number;
  updated_at: number | null;
  created_at: number;
}

export function customRoutes(app: App): void {
  read(app, {
    path: '/v1/reports/custom',
    tag: 'reports',
    summary: 'Run a report from the allowed groupings and figures',
    access: 'staff',
    post: true,
    body: definition,
    handler: async (ctx, { body }) => {
      const r = await run(ctx, body, SHOWN);
      return {
        asOf: ctx.now,
        rows: r.rows,
        more: r.more,
        limit: SHOWN,
        units: r.units,
        branches: r.branches.map((b) => ({ id: b.id, name: b.name, timeZone: b.time_zone, currency: b.currency })),
      };
    },
  });

  read(app, {
    path: '/v1/reports/custom/export',
    tag: 'reports',
    summary: 'The same report as a CSV file. Each download is recorded',
    access: 'staff',
    post: true,
    body: definition,
    handler: async (ctx, { body }) => {
      const r = await run(ctx, body, EXPORTED);
      const first = r.branches[0];
      if (!first) throw invalid();
      const zones = [...new Set(r.branches.map((b) => b.time_zone))].join(' ');
      const when = toLocal(ctx.now, first.time_zone);
      const made = `${when.date} ${String(Math.floor(when.minute / 60)).padStart(2, '0')}:${String(when.minute % 60).padStart(2, '0')}`;
      await ctx.db.write(
        r.branches.flatMap((b) =>
          auditStatements(ctx, [
            {
              action: 'report.export',
              target: body.dataset,
              branchId: b.id,
              detail: { from: body.from, to: body.to, dimensions: body.dimensions, measures: body.measures, rows: r.rows.length },
            },
          ]),
        ),
      );
      const name = (b: string) => r.branches.find((x) => x.id === b)?.name ?? '';
      return {
        filename: `${body.dataset}-${body.from}-${body.to}.csv`,
        rows: r.rows.length,
        more: r.more,
        // Every row carries its outlet, currency and time zone, so the file explains itself.
        csv: toCsv(
          ['outlet', ...body.dimensions, ...body.measures, 'currency', 'time_zone', 'period_from', 'period_to', 'generated_at'],
          r.rows.map((x) => {
            const b = r.branches.find((y) => y.id === x.branchId);
            const values = x.values.map((v, i) => (v !== null && r.units[i] === 'money' && b ? toDecimal(v, b.currency) : v));
            return [name(x.branchId), ...x.keys, ...values, b?.currency ?? '', b?.time_zone ?? zones, body.from, body.to, made];
          }),
        ),
      };
    },
  });

  read(app, {
    path: '/v1/reports/saved',
    tag: 'reports',
    summary: 'Saved views of the caller',
    access: 'staff',
    handler: async (ctx) => {
      const me = staff(ctx);
      const rows = await ctx.db.all<SavedRow>(
        sql`SELECT id, name, definition, version, updated_at, created_at FROM saved_reports WHERE user_id = ${me.userId} ORDER BY name COLLATE NOCASE LIMIT 50`,
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          definition: json<(Definition & { period?: string | null }) | null>(r.definition, null),
          version: r.version,
          updatedAt: r.updated_at ?? r.created_at,
        })),
      };
    },
  });

  write(app, {
    path: '/v1/reports/saved',
    tag: 'reports',
    summary: 'Save a view',
    access: 'staff',
    body: () => obj({ name: required(60), definition: definition(), period: follows() }),
    handler: async (ctx, { body }) => {
      const me = staff(ctx);
      await plan(ctx, body.definition);
      const reportId = newId('rpt');
      return {
        status: 201,
        body: { id: reportId, version: 1 },
        write: [
          guard('too_many_reports', sql`(SELECT COUNT(*) FROM saved_reports WHERE user_id = ${me.userId}) < 50`),
          sql`INSERT INTO saved_reports (id, user_id, name, definition, created_at) VALUES (${reportId}, ${me.userId}, ${body.name}, ${JSON.stringify({ ...body.definition, period: body.period })}, ${ctx.now})`,
        ],
        audit: { action: 'report.save', target: reportId, branchId: body.definition.branchIds[0] ?? null },
      };
    },
  });

  const own = async (ctx: Ctx, reportId: string) => {
    const row = await ctx.db.one<{ id: string }>(sql`SELECT id FROM saved_reports WHERE id = ${reportId} AND user_id = ${staff(ctx).userId}`);
    if (!row) throw notFound();
  };
  write(app, {
    path: '/v1/reports/saved/:id',
    method: 'put',
    tag: 'reports',
    summary: 'Change a saved view',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ name: required(60), definition: definition(), period: follows(), version }),
    handler: async (ctx, { params, body }) => {
      await own(ctx, params.id);
      await plan(ctx, body.definition);
      return {
        body: { id: params.id, version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM saved_reports WHERE id = ${params.id}) = ${body.version}`),
          sql`UPDATE saved_reports SET name = ${body.name}, definition = ${JSON.stringify({ ...body.definition, period: body.period })}, updated_at = ${ctx.now}, version = version + 1 WHERE id = ${params.id}`,
        ],
        audit: { action: 'report.save', target: params.id, branchId: body.definition.branchIds[0] ?? null },
      };
    },
  });
  write(app, {
    path: '/v1/reports/saved/:id',
    method: 'delete',
    tag: 'reports',
    summary: 'Delete a saved view',
    access: 'staff',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      await own(ctx, params.id);
      return { body: { id: params.id }, write: [sql`DELETE FROM saved_reports WHERE id = ${params.id}`], audit: { action: 'report.delete', target: params.id } };
    },
  });
}
