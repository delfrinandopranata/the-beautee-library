import * as z from 'zod';
import { type Ctx, need, needAnywhere, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, lazy, localDate, money, obj, read, required, shown, text, version, write } from '../../core/router.ts';
import { notExpensed } from '../finance/expenses.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { postMoves } from './posting.ts';
import { branchParam, oneParam, quantity } from './products.ts';
import { type Move, moveWrites } from './stock.ts';

export interface OrderLine {
  productId: string;
  /** Base units. */
  qty: number;
  /** Amount for the whole line. */
  cost: number;
}
interface OrderRow {
  id: string;
  number: string;
  state: 'draft' | 'approved' | 'partial' | 'received' | 'cancelled';
  lines: string;
  total: number;
  supplier_id: string;
  created_by: string;
  version: number;
}
interface ReceiptLine extends Omit<OrderLine, 'cost'> {
  /** Amount for the whole line, or null while it is not known. */
  cost: number | null;
  lotId: string;
  lotCode: string;
}

async function getOrder(ctx: Ctx, branchId: string, orderId: string): Promise<OrderRow> {
  const row = await ctx.db.one<OrderRow>(sql`SELECT * FROM purchase_orders WHERE id = ${orderId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

const orderBody = lazy(() =>
  obj({
    supplierId: id,
    expectedOn: localDate.nullable().default(null),
    note: text(300).default(''),
    lines: z
      .array(obj({ productId: id, qty: quantity(), cost: money }))
      .min(1)
      .max(60),
  }),
);

function checkLines(lines: readonly OrderLine[]): number {
  if (new Set(lines.map((l) => l.productId)).size !== lines.length) throw invalid('product_repeated');
  return lines.reduce((a, l) => a + l.cost, 0);
}

const productsExist = (lines: readonly OrderLine[]) =>
  guard(
    'product_retired',
    sql`(SELECT COUNT(*) FROM products WHERE status = 'active' AND id IN (SELECT value FROM json_each(${JSON.stringify(lines.map((l) => l.productId))}))) = ${lines.length}`,
  );

/** The news that an order waits for approval. */
const waiting = (orderId: string) => `order_waits:${orderId}`;
/** An owner approves their own orders, so nobody else has to look at them. */
const tellWaiting = async (ctx: Ctx, branchId: string, o: { id: string; version: number; total: number }) =>
  ctx.actor.kind === 'staff' && ctx.actor.grants.some((g) => g.role === 'owner')
    ? []
    : tellApprovers(ctx, 'stock.approve', { kind: 'order_waits', key: `${waiting(o.id)}:${o.version}`, branchId, params: { amount: o.total, orderId: o.id } });

export function purchaseRoutes(app: App): void {
  read(app, {
    path: '/v1/stock/suppliers',
    tag: 'stock',
    summary: 'Suppliers shared by all outlets',
    access: 'staff',
    handler: async (ctx) => {
      needAnywhere(ctx, 'stock.manage');
      return { suppliers: await ctx.db.all(sql`SELECT id, name, contact, terms, status FROM suppliers ORDER BY status, name COLLATE NOCASE LIMIT 300`) };
    },
  });

  const supplier = lazy(() => obj({ name: required(120), contact: text(200).default(''), terms: text(300).default('') }));
  write(app, {
    path: '/v1/stock/suppliers',
    tag: 'stock',
    summary: 'Add a supplier',
    access: 'staff',
    body: supplier,
    handler: async (ctx, { body }) => {
      needAnywhere(ctx, 'stock.manage');
      const supplierId = newId('sup');
      return { status: 201, body: { id: supplierId }, write: [insert('suppliers', { id: supplierId, ...body })], audit: { action: 'supplier.create', target: supplierId } };
    },
  });
  write(app, {
    path: '/v1/stock/suppliers/:id',
    method: 'put',
    tag: 'stock',
    summary: 'Change a supplier or stop using it',
    access: 'staff',
    params: () => z.object({ id }),
    body: () => obj({ supplier: supplier(), status: z.enum(['active', 'retired']) }),
    handler: async (ctx, { params, body }) => {
      needAnywhere(ctx, 'stock.manage');
      const s = body.supplier;
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM suppliers WHERE id = ${params.id})`),
          sql`UPDATE suppliers SET name = ${s.name}, contact = ${s.contact}, terms = ${s.terms}, status = ${body.status} WHERE id = ${params.id}`,
        ],
        audit: { action: 'supplier.update', target: params.id, detail: { status: body.status } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/orders',
    tag: 'stock',
    summary: 'Purchase orders of an outlet, open ones first',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.manage', params.branchId);
      const found = await ctx.db.all(sql`
        SELECT o.id, o.number, o.state, o.total, o.created_at AS createdAt, o.expected_on AS expectedOn, o.sent_at AS sentAt, s.name AS supplier, json_array_length(o.lines) AS items
        FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.branch_id = ${params.branchId}
        ORDER BY o.state IN ('received','cancelled'), o.created_at DESC LIMIT ${query.shown + 1}`);
      const { rows, more } = cut(found, query.shown);
      return { orders: rows, more };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/orders/:id',
    tag: 'stock',
    summary: 'One order with its deliveries and what is still due',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      const lines = json<OrderLine[]>(o.lines, []);
      const [supplierRows, products, receipts, names, extra] = (await ctx.db.many([
        sql`SELECT id, name, contact, terms FROM suppliers WHERE id = ${o.supplier_id}`,
        sql`SELECT id, name, sku, base_unit AS baseUnit, pack_size AS packSize, lot_tracked AS lotTracked FROM products WHERE id IN (SELECT json_extract(value, '$.productId') FROM json_each(${o.lines}))`,
        sql`SELECT r.id, r.reference, r.invoice_reference AS invoiceReference, r.lines, r.discrepancy, r.total, r.at, u.name AS receivedBy
            FROM receipts r LEFT JOIN users u ON u.id = r.received_by WHERE r.order_id = ${o.id} ORDER BY r.at`,
        sql`SELECT (SELECT name FROM users WHERE id = p.created_by) AS createdBy, (SELECT name FROM users WHERE id = p.approved_by) AS approvedBy FROM purchase_orders p WHERE p.id = ${o.id}`,
        sql`SELECT p.expected_on AS expectedOn, p.note, p.created_at AS createdAt, p.approved_at AS approvedAt, p.sent_at AS sentAt, b.address FROM purchase_orders p JOIN branches b ON b.id = p.branch_id WHERE p.id = ${o.id}`,
      ])) as [unknown[], { id: string; lotTracked: number }[], { lines: string }[], object[], object[]];
      const got = receipts.map((r) => ({ ...r, lines: json<ReceiptLine[]>(r.lines, []) }));
      return {
        id: o.id,
        number: o.number,
        state: o.state,
        total: o.total,
        version: o.version,
        supplier: supplierRows[0],
        ...names[0],
        ...extra[0],
        mayApprove: o.created_by !== actor.userId || actor.grants.some((g) => g.role === 'owner'),
        lines: lines.map((l) => {
          const p = products.find((x) => x.id === l.productId);
          const received = got.flatMap((r) => r.lines).reduce((a, r) => a + (r.productId === l.productId ? r.qty : 0), 0);
          return { ...l, product: p ? { ...p, lotTracked: p.lotTracked === 1 } : null, received, due: l.qty - received };
        }),
        receipts: got,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/last-orders',
    tag: 'stock',
    summary: 'What was ordered of each product the last time, from whom and for how much',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.manage', params.branchId);
      // The other columns of a row with MAX() come from the row that holds it.
      const last = await ctx.db.all(sql`
        SELECT json_extract(l.value, '$.productId') AS productId, json_extract(l.value, '$.qty') AS qty, json_extract(l.value, '$.cost') AS cost,
          o.supplier_id AS supplierId, s.name AS supplier, MAX(o.created_at) AS at
        FROM (SELECT * FROM purchase_orders WHERE branch_id = ${params.branchId} AND state IN ('approved','partial','received') ORDER BY created_at DESC LIMIT 150) o
          JOIN suppliers s ON s.id = o.supplier_id, json_each(o.lines) l GROUP BY 1`);
      return { last };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders',
    tag: 'stock',
    summary: 'Draft a purchase order. Nothing can be received until it is approved',
    access: 'staff',
    params: branchParam,
    body: orderBody,
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const total = checkLines(body.lines);
      const orderId = newId('po');
      return {
        status: 201,
        body: { id: orderId },
        write: [
          guard('supplier_retired', sql`EXISTS (SELECT 1 FROM suppliers WHERE id = ${body.supplierId} AND status = 'active')`),
          productsExist(body.lines),
          sql`INSERT INTO counters (branch_id, name, value) VALUES (${params.branchId}, 'purchase_order', 1) ON CONFLICT DO UPDATE SET value = value + 1`,
          sql`INSERT INTO purchase_orders (id, branch_id, supplier_id, number, lines, total, created_by, created_at, expected_on, note)
            SELECT ${orderId}, ${params.branchId}, ${body.supplierId}, printf('PO-%04d', value), ${JSON.stringify(body.lines)}, ${total}, ${actor.userId}, ${ctx.now}, ${body.expectedOn}, ${body.note}
            FROM counters WHERE branch_id = ${params.branchId} AND name = 'purchase_order'`,
          ...(await tellWaiting(ctx, params.branchId, { id: orderId, version: 1, total })),
        ],
        audit: { action: 'order.draft', target: orderId, branchId: params.branchId, detail: { total } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders/:id',
    method: 'put',
    tag: 'stock',
    summary: 'Change a draft order',
    access: 'staff',
    params: oneParam,
    body: () => obj({ order: orderBody(), version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      if (o.state !== 'draft') throw conflict('order_approved');
      const total = checkLines(body.order.lines);
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM purchase_orders WHERE id = ${o.id} AND state = 'draft') = ${body.version}`),
          guard('supplier_retired', sql`EXISTS (SELECT 1 FROM suppliers WHERE id = ${body.order.supplierId} AND status = 'active')`),
          productsExist(body.order.lines),
          // Whoever last wrote the figures is the author, so approval still comes from someone else.
          sql`UPDATE purchase_orders SET supplier_id = ${body.order.supplierId}, lines = ${JSON.stringify(body.order.lines)}, total = ${total}, expected_on = ${body.order.expectedOn},
            note = ${body.order.note}, created_by = ${actor.userId}, version = version + 1 WHERE id = ${o.id}`,
          // Someone else's figures now wait, so the previous author may be the one to approve them.
          ...(o.created_by === actor.userId ? [] : [settled(ctx, waiting(o.id)), ...(await tellWaiting(ctx, params.branchId, { id: o.id, version: body.version + 1, total }))]),
        ],
        audit: { action: 'order.change', target: o.id, branchId: params.branchId, detail: { total } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders/:id/approve',
    tag: 'stock',
    summary: 'Approve an order written by someone else. Owners may approve their own',
    access: 'staff',
    params: oneParam,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.approve', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      if (o.state !== 'draft') throw conflict('order_approved');
      if (o.created_by === actor.userId && !actor.grants.some((g) => g.role === 'owner')) throw conflict('needs_other_person');
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM purchase_orders WHERE id = ${o.id} AND state = 'draft' AND created_by = ${o.created_by}) = ${body.version}`),
          sql`UPDATE purchase_orders SET state = 'approved', approved_by = ${actor.userId}, approved_at = ${ctx.now}, version = version + 1 WHERE id = ${o.id}`,
          settled(ctx, waiting(o.id)),
          ...answer(ctx, `staff:${o.created_by}`, {
            kind: 'order_approved',
            key: `order:${o.id}:approved`,
            branchId: params.branchId,
            params: { number: o.number, orderId: o.id },
          }),
        ],
        audit: { action: 'order.approve', target: o.id, branchId: params.branchId, detail: { total: o.total } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders/:id/sent',
    tag: 'stock',
    summary: 'Note that an approved order went to its supplier. The first time counts',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.manage', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      if (!['approved', 'partial'].includes(o.state)) throw conflict(o.state === 'draft' ? 'order_not_approved' : 'order_finished');
      return {
        body: { ok: true },
        write: [
          guard('order_finished', sql`(SELECT state FROM purchase_orders WHERE id = ${o.id}) IN ('approved','partial')`),
          sql`UPDATE purchase_orders SET sent_at = ${ctx.now} WHERE id = ${o.id} AND sent_at IS NULL`,
        ],
        audit: { action: 'order.sent', target: o.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders/:id/finish',
    tag: 'stock',
    summary: 'Cancel an order nothing arrived for, or close a partly delivered one without waiting for the rest',
    access: 'staff',
    params: oneParam,
    body: () => obj({ version, reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      if (!['draft', 'approved', 'partial'].includes(o.state)) throw conflict('order_finished');
      const state = o.state === 'partial' ? 'received' : 'cancelled';
      return {
        body: { state },
        write: [
          guard('stale_version', sql`(SELECT version FROM purchase_orders WHERE id = ${o.id}) = ${body.version}`),
          sql`UPDATE purchase_orders SET state = ${state}, note = trim(note || char(10) || ${body.reason}, char(10) || ' '), version = version + 1 WHERE id = ${o.id}`,
          settled(ctx, waiting(o.id)),
          ...(state === 'cancelled'
            ? answer(ctx, `staff:${o.created_by}`, {
                kind: 'order_cancelled',
                key: `order:${o.id}:cancelled`,
                branchId: params.branchId,
                params: { number: o.number, orderId: o.id },
              })
            : []),
        ],
        audit: { action: 'order.finish', target: o.id, branchId: params.branchId, detail: { state } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/orders/:id/receive',
    tag: 'stock',
    summary: 'Record a delivery with its lots. The same delivery note counts once and never more than was ordered',
    access: 'staff',
    params: oneParam,
    body: () =>
      obj({
        reference: required(60),
        invoiceReference: text(60).default(''),
        discrepancy: text(300).default(''),
        version,
        lines: z
          // An empty cost means it is not known yet, which is not the same as free.
          .array(obj({ productId: id, qty: quantity(), cost: money.nullable(), lotCode: text(60).default(''), expiresOn: localDate.nullable().default(null) }))
          .min(1)
          .max(80),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      const o = await getOrder(ctx, params.branchId, params.id);
      const [before, known, products] = (await ctx.db.many([
        sql`SELECT reference, lines FROM receipts WHERE order_id = ${o.id}`,
        sql`SELECT l.id, l.product_id, l.code, l.expires_on FROM lots l JOIN json_each(${JSON.stringify(body.lines)}) j ON l.product_id = json_extract(j.value, '$.productId') AND l.code = json_extract(j.value, '$.lotCode')`,
        sql`SELECT id, lot_tracked FROM products WHERE id IN (SELECT json_extract(value, '$.productId') FROM json_each(${o.lines}))`,
      ])) as [{ reference: string; lines: string }[], { id: string; product_id: string; code: string; expires_on: string | null }[], { id: string; lot_tracked: number }[]];
      if (before.some((r) => r.reference === body.reference)) throw conflict('receipt_exists');
      if (!['approved', 'partial'].includes(o.state)) throw conflict(o.state === 'draft' ? 'order_not_approved' : 'order_finished');
      const receiptId = newId('rcv');
      const received = new Map<string, number>();
      for (const r of before) for (const l of json<ReceiptLine[]>(r.lines, [])) received.set(l.productId, (received.get(l.productId) ?? 0) + l.qty);
      const writes: (Statement | Guard)[] = [];
      const moves: Move[] = [];
      const stored: ReceiptLine[] = [];
      for (const [i, l] of body.lines.entries()) {
        const tracked = products.find((p) => p.id === l.productId);
        if (!tracked) throw invalid('product_not_ordered', { productId: l.productId });
        if (tracked.lot_tracked && !l.lotCode) throw invalid('lot_code_required', { productId: l.productId });
        const code = l.lotCode || `${receiptId.slice(-8)}-${i + 1}`;
        if (stored.some((s) => s.productId === l.productId && s.lotCode === code)) throw invalid('lot_repeated', { lotCode: code });
        received.set(l.productId, (received.get(l.productId) ?? 0) + l.qty);
        const lot = known.find((k) => k.product_id === l.productId && k.code === code);
        if (lot && lot.expires_on !== l.expiresOn) throw invalid('lot_expiry_differs', { lotCode: code });
        const lotId = lot?.id ?? newId('lot');
        const per = l.cost === null ? null : Math.round((l.cost * 1000) / l.qty);
        if (lot) {
          // The lot carries the average cost of what is left, unknown as soon as one part is. Movements already written keep theirs.
          writes.push(sql`UPDATE lots SET cost_per_1000 = (SELECT CASE WHEN COALESCE(SUM(s.qty), 0) = 0 THEN ${per} WHEN lots.cost_per_1000 IS NULL OR ${per} IS NULL THEN NULL
              ELSE CAST(ROUND((SUM(s.qty) * lots.cost_per_1000 + ${(l.cost ?? 0) * 1000}) * 1.0 / (SUM(s.qty) + ${l.qty})) AS INTEGER) END FROM stock_levels s WHERE s.lot_id = lots.id) WHERE id = ${lotId}`);
        } else {
          writes.push(insert('lots', { id: lotId, product_id: l.productId, code, expires_on: l.expiresOn, cost_per_1000: per, created_at: ctx.now }));
        }
        moves.push({ branchId: params.branchId, productId: l.productId, lotId, qty: l.qty, kind: 'receive', source: `receipt:${receiptId}`, cost: l.cost, reason: body.reference });
        stored.push({ productId: l.productId, qty: l.qty, cost: l.cost, lotId, lotCode: code });
      }
      const ordered = json<OrderLine[]>(o.lines, []);
      for (const l of ordered) if ((received.get(l.productId) ?? 0) > l.qty) throw conflict('over_receipt', { productId: l.productId, ordered: l.qty });
      const complete = ordered.every((l) => received.get(l.productId) === l.qty);
      const total = stored.reduce((a, l) => a + (l.cost ?? 0), 0);
      return {
        status: 201,
        body: { id: receiptId, state: complete ? 'received' : 'partial', version: body.version + 1 },
        write: [
          notExpensed(ctx, params.branchId, o.supplier_id, { reference: body.invoiceReference.toUpperCase(), total }),
          guard('receipt_exists', sql`NOT EXISTS (SELECT 1 FROM receipts WHERE order_id = ${o.id} AND reference = ${body.reference})`),
          guard('stale_version', sql`(SELECT version FROM purchase_orders WHERE id = ${o.id} AND state IN ('approved','partial')) = ${body.version}`),
          insert('receipts', {
            id: receiptId,
            order_id: o.id,
            branch_id: params.branchId,
            reference: body.reference,
            invoice_reference: body.invoiceReference,
            lines: JSON.stringify(stored),
            discrepancy: body.discrepancy,
            total,
            received_by: staff(ctx).userId,
            at: ctx.now,
          }),
          ...writes,
          ...moveWrites(ctx, moves),
          ...(await postMoves(ctx, params.branchId, { type: 'receipt', id: receiptId }, moves)),
          sql`UPDATE purchase_orders SET state = ${complete ? 'received' : 'partial'}, version = version + 1 WHERE id = ${o.id}`,
        ],
        audit: { action: 'order.receive', target: receiptId, branchId: params.branchId, detail: { orderId: o.id, total, complete } },
      };
    },
  });
}
