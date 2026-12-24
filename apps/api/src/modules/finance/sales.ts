import * as z from 'zod';
import type { Command, EventSpec } from '../../core/command.ts';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type SqlValue, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { type App, id, money, obj, read, required, version, write } from '../../core/router.ts';
import { featureOn } from '../branches.ts';
import { compose, seenAt } from '../crm/shared.ts';
import { returnWrites, sellWrites } from '../operations/stock.ts';
import { getVisit } from '../visits.ts';
import { type Cart, cartInput, checkClient, checkPeople, EMPTY_CART, type Quoted, quoteCart } from './cart.ts';
import { activateWrites, collected, depositEvents, depositPlan, getInvoice, type InvoiceRow, invoicePaid, linesOf } from './collect.ts';
import { commissionOn, rulesOn } from './commission.ts';
import { branchParams, itemParams, needAny, numberWrites, outlet, outletStaff } from './common.ts';
import { ACCOUNT, goodsCostWrites, journalWrites, reverseWrites } from './ledger.ts';
import { PACKAGE_BILLED } from './prepaid-rules.ts';
import { draftView, issuedView, type Snapshot } from './views.ts';

const REVENUE = { service: ACCOUNT.service, product: ACCOUNT.retail, package: ACCOUNT.packages, membership: ACCOUNT.membership, gift: ACCOUNT.credit } as const;
const versionGuard = (inv: Pick<InvoiceRow, 'id' | 'version'>) => guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id}) = ${inv.version}`);

function draft(inv: InvoiceRow, wanted: number): Cart {
  if (inv.state !== 'draft') throw conflict('invalid_transition');
  if (inv.version !== wanted) throw conflict('stale_version', { version: inv.version });
  return json<Cart>(inv.cart, EMPTY_CART);
}

/** Everything an issued invoice changes, for one atomic batch. */
async function issueWrites(
  ctx: Ctx,
  inv: InvoiceRow,
  cart: Cart,
  o: Awaited<ReturnType<typeof outlet>>,
  q: Quoted,
): Promise<Pick<Command, 'write' | 'body'> & { events: EventSpec[] }> {
  const { branch: b, settings: s, date } = o;
  const total = q.sale.total + q.tip;
  const payable = total - q.sale.prepaid;
  const [deposit, rules, people, salon, cashier] = await Promise.all([
    q.visit ? depositPlan(ctx, q.visit.id, payable) : null,
    rulesOn(ctx, b.id, date),
    ctx.db.all<{ id: string; name: string }>(
      sql`SELECT id, name FROM staff WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...q.lines.flatMap((l) => l.staff), ...cart.tips].map((x) => x.staffId))}))`,
    ),
    ctx.db.one<{ name: string }>(sql`SELECT name FROM org`),
    ctx.actor.kind === 'staff' ? ctx.actor.name : '',
  ]);
  const applied = deposit?.applied ?? 0;
  const state = applied === payable ? 'settled' : applied > 0 ? 'partially_paid' : 'issued';
  const lines = q.lines.map((l, i) => {
    const p = q.sale.lines[i];
    if (!p) throw invalid();
    return { ...l, rowId: newId('lin'), seq: i + 1, p };
  });
  const commissions = lines.flatMap((l) =>
    l.kind === 'service' || l.kind === 'product'
      ? commissionOn(rules, { applies: l.kind, refId: l.refId, earned: l.p.earned, staff: l.staff }).map((e) => ({ ...e, lineId: l.rowId }))
      : [],
  );
  const commissionTotal = commissions.reduce((a, c) => a + c.amount, 0);
  const snapshot: Snapshot = {
    salon: salon?.name ?? '',
    branch: { name: b.name, address: b.address, city: b.city, phone: b.phone, timeZone: b.time_zone, footer: { id: b.receipt_footer_id, en: b.receipt_footer_en } },
    visitCode: q.visit?.code ?? null,
    cashier,
    people: Object.fromEntries(people.map((p) => [p.id, p.name])),
    promo: q.promo && { code: q.promo.code, amount: q.promo.amount },
    membership: q.membership && { title: q.membership.title, bps: q.membership.bps, amount: q.membership.amount },
  };
  const products = lines.filter((l) => l.kind === 'product').map((l) => ({ productId: l.refId, quantity: l.qty }));
  const ref = { kind: 'invoice', id: inv.id };
  const stock = products.length ? await sellWrites(ctx, b.id, products, ref) : [];
  const activation =
    state === 'settled'
      ? await activateWrites(
          ctx,
          inv,
          lines.map((l) => ({ id: l.rowId, kind: l.kind, ref_id: l.refId, earned: l.p.earned })),
        )
      : { write: [], gifts: [] };
  const uses = lines.flatMap((l) => (l.packageUseId ? [l.packageUseId] : []));
  const earning = (staffId: string, kind: string, amount: number, lineId: string | null, rate: number | null, basis: number | null, source: string): SqlValue[] => [
    newId('ern'),
    b.id,
    staffId,
    kind,
    amount,
    date,
    lineId,
    rate,
    basis,
    source,
    ctx.now,
  ];
  const write: (Statement | Guard)[] = [
    versionGuard(inv),
    ...(q.visit ? [guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${q.visit.id} AND state = 'completed') = ${q.visit.version}`)] : []),
    ...(deposit?.held ? [deposit.guard] : []),
    // The package visits priced above are still exactly the ones set aside for this visit.
    ...(q.visit
      ? [
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM package_uses WHERE visit_id = ${q.visit.id} AND state <> 'released') = ${uses.length}
              AND (SELECT COUNT(*) FROM package_uses WHERE state <> 'released' AND id IN (SELECT value FROM json_each(${JSON.stringify(uses)}))) = ${uses.length}`,
          ),
        ]
      : []),
    ...insertMany(
      'invoice_lines',
      [
        'id',
        'invoice_id',
        'seq',
        'kind',
        'ref_id',
        'visit_item_id',
        'title_id',
        'title_en',
        'qty',
        'unit_price',
        'amount',
        'discount',
        'tax',
        'service_charge',
        'earned',
        'staff',
        'package_use_id',
      ],
      lines.map((l) => [
        l.rowId,
        inv.id,
        l.seq,
        l.kind,
        l.refId,
        l.visitItemId,
        l.title.id,
        l.title.en,
        l.qty,
        l.unitPrice,
        l.amount,
        l.p.discount,
        l.p.tax,
        l.p.serviceCharge,
        l.p.earned,
        JSON.stringify(l.staff),
        l.packageUseId,
      ]),
    ),
    ...numberWrites(b.id, 'INV', date, 'invoices', inv.id),
    sql`UPDATE invoices SET state = ${state}, business_date = ${date}, subtotal = ${q.sale.subtotal}, discount = ${q.sale.discount}, tax = ${q.sale.tax}, earned = ${q.sale.earned},
      tip = ${q.tip}, total = ${total}, tax_bps = ${b.tax_bps}, tax_inclusive = ${b.tax_inclusive}, service_charge = ${q.sale.serviceCharge}, service_bps = ${s.serviceBps}, prepaid = ${q.sale.prepaid},
      snapshot = ${JSON.stringify(snapshot)}, party_id = COALESCE(party_id, (SELECT party_id FROM visits WHERE id = invoices.visit_id)), cart = NULL, issued_at = ${ctx.now}, settled_at = ${state === 'settled' ? ctx.now : null}, version = version + 1 WHERE id = ${inv.id}`,
    ...(q.promo ? [insert('promo_uses', { id: newId('pru'), promotion_id: q.promo.id, invoice_id: inv.id, client_id: inv.client_id, amount: q.promo.amount, at: ctx.now })] : []),
    ...(uses.length
      ? [
          sql`UPDATE package_uses SET state = 'used', decided_at = ${ctx.now} WHERE state = 'reserved' AND id IN (SELECT value FROM json_each(${JSON.stringify(uses)}))`,
          // Another visit of the same package may have been billed at the same moment, with the same rounding.
          guard('stale_version', {
            sql: `NOT EXISTS (SELECT 1 FROM (SELECT p.price, ${PACKAGE_BILLED} FROM packages p WHERE p.id IN (SELECT package_id FROM package_uses WHERE id IN (SELECT value FROM json_each(?)))) WHERE billedValue > price)`,
            args: [JSON.stringify(uses)],
          }),
        ]
      : []),
    ...(q.visit && deposit
      ? depositEvents(ctx, q.visit.id, [
          ...deposit.parts.map((p) => ({ tenderId: p.tenderId, kind: 'applied', amount: p.amount, invoiceId: inv.id })),
          // A deposit above the bill is given back. It waits in the deposit queue.
          ...(deposit.excess > 0 ? [{ tenderId: null, kind: 'released', amount: deposit.excess }] : []),
        ])
      : []),
    ...insertMany(
      'earnings',
      ['id', 'branch_id', 'staff_id', 'kind', 'amount', 'date', 'invoice_line_id', 'rate_bps', 'basis', 'source', 'created_at'],
      [
        ...commissions.map((c) => earning(c.staffId, 'commission', c.amount, c.lineId, c.rate, c.basis, c.lineId)),
        ...cart.tips.map((t) => earning(t.staffId, 'tip', t.amount, null, null, null, inv.id)),
      ],
    ),
    ...stock,
    ...(products.length ? goodsCostWrites(ctx, b.id, date, `invoice:${inv.id}`, 'sale') : []),
    ...journalWrites(ctx, {
      branchId: b.id,
      date,
      source: { type: 'invoice', id: inv.id },
      entries: [
        [ACCOUNT.receivable, payable - applied],
        [ACCOUNT.deposits, applied],
        [ACCOUNT.packages, q.sale.prepaid],
        ...lines.map((l) => [REVENUE[l.kind], -l.p.earned] as const),
        [ACCOUNT.serviceCharge, -q.sale.serviceCharge],
        [ACCOUNT.tax, -q.sale.tax],
        [ACCOUNT.tips, -q.tip],
        [ACCOUNT.commission, commissionTotal],
        [ACCOUNT.commissionDue, -commissionTotal],
      ],
    }),
    ...activation.write,
  ];
  return {
    write,
    body: { id: inv.id, version: inv.version + 1, state, due: payable - applied, gifts: activation.gifts },
    events: state === 'settled' ? [invoicePaid(inv, inv.version + 1)] : [],
  };
}

export function saleRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/till',
    tag: 'checkout',
    summary: 'What needs payment now: finished visits, open sales and requests that wait for a second person',
    access: 'staff',
    params: branchParams,
    handler: async (ctx, { params }) => {
      needAny(ctx, ['pos.sell', 'ledger.read'], params.branchId);
      const { branch: b, settings: s, date } = await outlet(ctx, params.branchId);
      const [ready, open, recent, requests, drawers, features] = await ctx.db.many([
        sql`SELECT v.id, v.code, v.starts, v.completed_at AS completedAt, v.quote_total AS total, c.name AS client,
            (SELECT g.name FROM parties p JOIN clients g ON g.id = p.payer_client_id WHERE p.id = v.party_id) AS payer FROM visits v INDEXED BY visit_unbilled LEFT JOIN clients c ON c.id = v.client_id
          WHERE v.branch_id = ${b.id} AND v.state = 'completed' AND v.billed = 0 AND +v.starts > ${ctx.now - 14 * 86_400} AND +v.starts <= ${ctx.now + 86_400}
            AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.visit_id = v.id AND i.state <> 'void') ORDER BY v.starts DESC LIMIT 50`,
        sql`SELECT i.id, i.number, i.state, i.created_at AS at, i.total - i.prepaid AS total, c.name AS client,
            (SELECT g.name FROM parties p JOIN clients g ON g.id = p.payer_client_id WHERE p.id = v.party_id) AS payer, v.code, i.void_by IS NOT NULL AS voiding,
            (SELECT COALESCE(SUM(amount), 0) FROM tenders t WHERE t.invoice_id = i.id AND t.state IN ('verified','disputed')) + (SELECT COALESCE(SUM(amount), 0) FROM deposit_events e WHERE e.invoice_id = i.id AND e.kind = 'applied') AS paid,
            i.state = 'draft' AND EXISTS (SELECT 1 FROM json_each(i.cart, '$.discounts') d WHERE json_extract(d.value, '$.approvedBy') IS NULL) AS waiting
          FROM invoices i LEFT JOIN clients c ON c.id = i.client_id LEFT JOIN visits v ON v.id = i.visit_id
          WHERE i.branch_id = ${b.id} AND i.state IN ('draft','issued','partially_paid') ORDER BY i.created_at DESC LIMIT 50`,
        sql`SELECT i.id, i.number, i.state, i.total, i.issued_at AS at, c.name AS client,
            (SELECT g.name FROM parties p JOIN clients g ON g.id = p.payer_client_id WHERE p.id = v.party_id) AS payer, v.code FROM invoices i LEFT JOIN clients c ON c.id = i.client_id LEFT JOIN visits v ON v.id = i.visit_id
          WHERE i.branch_id = ${b.id} AND i.business_date = ${date} AND i.state IN ('settled','void') ORDER BY +i.number DESC LIMIT 100`,
        sql`SELECT COUNT(*) AS n FROM refunds WHERE branch_id = ${b.id} AND state = 'pending'`,
        sql`SELECT id, state, opening, opened_at AS openedAt FROM drawers WHERE branch_id = ${b.id} AND state <> 'closed'`,
        sql`SELECT 1 FROM branch_features WHERE branch_id = ${b.id} AND feature = 'stored_value' AND enabled = 1`,
      ]);
      return {
        asOf: ctx.now,
        date,
        ready,
        open: (open as { voiding: number; waiting: number }[]).map((o) => ({ ...o, voiding: o.voiding === 1, waiting: o.waiting === 1 })),
        recent,
        refundRequests: (requests as { n: number }[])[0]?.n ?? 0,
        drawer: drawers?.[0] ?? null,
        storedValue: (features?.length ?? 0) > 0,
        qris: { payload: s.qrisPayload, name: s.qrisName },
        bankDetails: s.bankDetails,
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/till/items',
    tag: 'checkout',
    summary: 'Products and plans that can be sold, with packs on the shelf, and the people who can be credited',
    access: 'staff',
    params: branchParams,
    handler: async (ctx, { params }) => {
      need(ctx, 'pos.sell', params.branchId);
      const stored = await featureOn(ctx, params.branchId, 'stored_value');
      const [products, packages, memberships] = await ctx.db.many([
        sql`SELECT p.id, p.sku, p.name, p.price, (SELECT COALESCE(SUM(s.qty), 0) FROM stock_levels s JOIN lots l ON l.id = s.lot_id WHERE s.product_id = p.id AND s.branch_id = ${params.branchId}
            AND l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= date('now'))) / p.pack_size AS available
          FROM products p WHERE p.kind = 'retail' AND p.status = 'active' ORDER BY p.name LIMIT 500`,
        sql`SELECT id, name_id AS nameId, name_en AS nameEn, price, visits, valid_days AS validDays FROM package_plans
          WHERE state = 'active' AND ${stored ? 1 : 0} = 1 AND EXISTS (SELECT 1 FROM json_each(branch_ids) WHERE value = ${params.branchId}) ORDER BY name_id LIMIT 100`,
        sql`SELECT id, name_id AS nameId, name_en AS nameEn, price, period_days AS periodDays FROM membership_plans WHERE state = 'active' AND ${stored ? 1 : 0} = 1 ORDER BY name_id LIMIT 100`,
      ]);
      return { products, packages, memberships, staff: await outletStaff(ctx, params.branchId), storedValue: stored };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/till/clients',
    post: true,
    tag: 'checkout',
    summary: 'Find a client to put on a sale by name or phone',
    access: 'staff',
    params: branchParams,
    body: () => obj({ search: z.string().trim().min(2).max(80) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.sell', params.branchId);
      need(ctx, 'clients.read', params.branchId);
      const digits = body.search.replace(/\D/g, '');
      const like = `%${body.search.replace(/[%_\\]/g, '\\$&')}%`;
      return {
        clients: await ctx.db.all(
          compose(
            sql`SELECT id, name, phone FROM clients WHERE merged_into IS NULL AND anonymized_at IS NULL
              AND (name LIKE ${like} ESCAPE '\\' OR (${digits.length} >= 4 AND REPLACE(REPLACE(phone, ' ', ''), '-', '') LIKE ${`%${digits}%`})) AND `,
            seenAt('clients.id', params.branchId),
            ' ORDER BY name COLLATE NOCASE LIMIT 20',
          ),
        ),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales',
    tag: 'checkout',
    summary: 'Start a sale for a finished visit or for retail only. A visit has one open sale',
    access: 'staff',
    params: branchParams,
    body: () => obj({ visitId: id.nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const { date } = await outlet(ctx, params.branchId);
      const audit = (target: string) => ({ action: 'sale.start', target, branchId: params.branchId });
      let clientId: string | null = null;
      let partyId: string | null = null;
      if (body.visitId) {
        const v = await getVisit(ctx, body.visitId, params.branchId);
        const open = await ctx.db.one<{ id: string }>(sql`SELECT id FROM invoices WHERE visit_id = ${v.id} AND state <> 'void'`);
        if (open) return { body: { id: open.id }, write: [], audit: audit(open.id) };
        if (!['arrived', 'in_service', 'completed'].includes(v.state)) throw conflict('visit_not_completed');
        clientId = v.client_id;
        partyId = v.party_id;
      }
      const saleId = newId('inv');
      return {
        status: 201,
        body: { id: saleId },
        write: [
          guard('already_exists', sql`${body.visitId} IS NULL OR NOT EXISTS (SELECT 1 FROM invoices WHERE visit_id = ${body.visitId} AND state <> 'void')`),
          insert('invoices', {
            id: saleId,
            branch_id: params.branchId,
            visit_id: body.visitId,
            client_id: clientId,
            party_id: partyId,
            business_date: date,
            cart: JSON.stringify(EMPTY_CART),
            created_by: actor.id,
            created_at: ctx.now,
          }),
        ],
        audit: audit(saleId),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/sales/:id',
    tag: 'checkout',
    summary: 'One sale: an open cart priced from current records, or an issued invoice with its payments',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      needAny(ctx, ['pos.sell', 'ledger.read'], params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (inv.state !== 'draft' && inv.snapshot) return issuedView(ctx, inv);
      if (inv.state !== 'draft') return { id: inv.id, state: 'discarded' as const, version: inv.version };
      const { branch, settings } = await outlet(ctx, inv.branch_id);
      const cart = json<Cart>(inv.cart, EMPTY_CART);
      return draftView(ctx, branch, settings.serviceBps, inv, cart, await quoteCart(ctx, branch, settings, { visitId: inv.visit_id, clientId: inv.client_id, cart }));
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/cart',
    method: 'put',
    tag: 'checkout',
    summary: 'Save the cart. Prices come from the server, and a discount stays pending until someone with authority approves it',
    access: 'staff',
    params: itemParams,
    body: () => cartInput().extend({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      const before = draft(inv, body.version);
      const { version: _, clientId: wanted, discounts, ...rest } = body;
      const clientId = inv.visit_id ? inv.client_id : wanted;
      if (Object.keys(rest.splits).length && !can(ctx, 'pos.adjust', params.branchId) && JSON.stringify(rest.splits) !== JSON.stringify(before.splits))
        throw invalid('split_needs_manager');
      const [{ branch, settings }] = await Promise.all([
        outlet(ctx, params.branchId),
        checkPeople(ctx, params.branchId, rest),
        clientId && clientId !== inv.client_id ? checkClient(ctx, clientId) : null,
      ]);
      const cart: Cart = {
        ...rest,
        discounts: discounts.map((d) => {
          const old = before.discounts.find((x) => x.id === d.id && x.type === d.type && x.value === d.value && x.lineKey === d.lineKey && x.reason === d.reason);
          return old ?? { ...d, requestedBy: actor.id, approvedBy: null, approvedAmount: 0 };
        }),
      };
      const row = { ...inv, client_id: clientId, version: inv.version + 1 };
      let q = await quoteCart(ctx, branch, settings, { visitId: inv.visit_id, clientId, cart });
      // A manager at the till approves by entering the discount.
      if (q.pendingDiscounts.length && can(ctx, 'pos.adjust', params.branchId)) {
        approve(cart, q, actor.id, true);
        q = await quoteCart(ctx, branch, settings, { visitId: inv.visit_id, clientId, cart });
      }
      return {
        body: await draftView(ctx, branch, settings.serviceBps, row, cart, q),
        write: [
          versionGuard(inv),
          sql`UPDATE invoices SET cart = ${JSON.stringify(cart)}, client_id = ${clientId}, version = version + 1 WHERE id = ${inv.id} AND state = 'draft'`,
        ],
        audit: { action: 'sale.cart', target: inv.id, branchId: inv.branch_id, detail: { lines: q.lines.length, discount: q.sale.discount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/approve-discounts',
    tag: 'checkout',
    summary: 'Approve the discounts requested on an open sale, up to their current amounts',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'pos.adjust', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      const cart = draft(inv, body.version);
      const { branch, settings } = await outlet(ctx, params.branchId);
      const q = await quoteCart(ctx, branch, settings, { visitId: inv.visit_id, clientId: inv.client_id, cart });
      const amounts = approve(cart, q, actor.id);
      return {
        body: { version: inv.version + 1 },
        write: [versionGuard(inv), sql`UPDATE invoices SET cart = ${JSON.stringify(cart)}, version = version + 1 WHERE id = ${inv.id} AND state = 'draft'`],
        audit: { action: 'sale.discount_approve', target: inv.id, branchId: inv.branch_id, detail: { amounts } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/issue',
    tag: 'checkout',
    summary: 'Issue the invoice at the total shown. Number, stock, deposit, commission and ledger commit together',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version, total: money }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      const cart = draft(inv, body.version);
      const o = await outlet(ctx, params.branchId);
      const q = await quoteCart(ctx, o.branch, o.settings, { visitId: inv.visit_id, clientId: inv.client_id, cart });
      if (q.blockers[0]) throw conflict(q.blockers[0], { blockers: q.blockers });
      if (q.sale.total + q.tip !== body.total) throw conflict('quote_changed', { total: q.sale.total + q.tip });
      const { write: parts, body: result, events } = await issueWrites(ctx, inv, cart, o, q);
      return {
        secret: true,
        body: result,
        write: [
          ...(cart.lines.some((l) => l.kind === 'membership')
            ? [guard('membership_frozen', sql`NOT EXISTS (SELECT 1 FROM memberships WHERE client_id = ${inv.client_id} AND state = 'frozen')`)]
            : []),
          ...parts,
        ],
        events,
        audit: { action: 'invoice.issue', target: inv.id, branchId: inv.branch_id, detail: { total: body.total, discount: q.sale.discount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/discard',
    tag: 'checkout',
    summary: 'Throw away an open sale that was never issued',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      draft(inv, body.version);
      return {
        body: { ok: true },
        write: [versionGuard(inv), sql`UPDATE invoices SET state = 'void', version = version + 1 WHERE id = ${inv.id}`],
        audit: { action: 'sale.discard', target: inv.id, branchId: inv.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/void-request',
    tag: 'checkout',
    summary: 'Ask to void an issued invoice that has not been paid, or withdraw that request',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version, reason: required(300).nullable() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'pos.sell', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (inv.state !== 'issued') throw conflict('void_paid');
      if (body.reason && inv.void_by) throw conflict('already_requested');
      return {
        body: { version: inv.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id} AND state = 'issued') = ${body.version}`),
          sql`UPDATE invoices SET void_reason = ${body.reason}, void_by = ${body.reason ? actor.id : null}, version = version + 1 WHERE id = ${inv.id}`,
        ],
        audit: { action: body.reason ? 'invoice.void_request' : 'invoice.void_withdraw', target: inv.id, branchId: inv.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/sales/:id/void',
    tag: 'checkout',
    summary: 'A second person voids an unpaid invoice. It keeps its number and every posting is reversed',
    access: 'staff',
    params: itemParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'refunds.approve', params.branchId);
      const inv = await getInvoice(ctx, params.id, params.branchId);
      if (inv.state !== 'issued' || !inv.void_by) throw conflict('invalid_transition');
      if (inv.void_by === actor.id) throw conflict('second_person_required');
      if ((await collected(ctx, inv.id)) > 0) throw conflict('void_paid');
      const { date } = await outlet(ctx, params.branchId);
      const products = (await linesOf(ctx, inv.id)).filter((l) => l.kind === 'product').map((l) => ({ productId: l.ref_id, quantity: l.qty }));
      const ref = { kind: 'void', id: inv.id };
      return {
        body: { version: inv.version + 1, state: 'void' },
        write: [
          guard('stale_version', sql`(SELECT version FROM invoices WHERE id = ${inv.id} AND state = 'issued') = ${body.version}`),
          sql`UPDATE invoices SET state = 'void', voided_by = ${actor.id}, version = version + 1 WHERE id = ${inv.id}`,
          sql`UPDATE tenders SET state = 'failed', note = 'invoice void' WHERE invoice_id = ${inv.id} AND state = 'pending'`,
          sql`UPDATE promo_uses SET released_at = ${ctx.now} WHERE invoice_id = ${inv.id} AND released_at IS NULL`,
          sql`INSERT INTO earnings (id, branch_id, staff_id, kind, amount, date, invoice_line_id, source, created_at)
            SELECT ${`${newId('ern')}_`} || e.rowid, e.branch_id, e.staff_id, e.kind || '_reversal', -e.amount, ${date}, e.invoice_line_id, 'void:' || e.source, ${ctx.now} FROM earnings e
            WHERE e.kind IN ('commission','tip') AND (e.source = ${inv.id} OR e.source IN (SELECT id FROM invoice_lines WHERE invoice_id = ${inv.id}))`,
          ...(products.length
            ? [
                ...(await returnWrites(ctx, inv.branch_id, products, { ...ref, sale: { kind: 'invoice', id: inv.id } })),
                ...goodsCostWrites(ctx, inv.branch_id, date, `void:${inv.id}`, 'sale_return'),
              ]
            : []),
          ...(await reverseWrites(ctx, { type: 'invoice', id: inv.id }, date, 'void')),
        ],
        audit: { action: 'invoice.void', target: inv.id, branchId: inv.branch_id, detail: { total: inv.total } },
      };
    },
  });
}

/** Approve pending discounts for exactly the amount each has now. Saving a cart only approves the person's own. */
function approve(cart: Cart, q: Quoted, actor: string, ownOnly = false): number[] {
  const amounts: number[] = [];
  for (const d of cart.discounts) {
    if (!q.pendingDiscounts.includes(d.id) || (ownOnly && d.requestedBy !== actor)) continue;
    d.approvedBy = actor;
    d.approvedAmount = q.sale.applied.find((a) => a.id === `manual:${d.id}`)?.amount ?? 0;
    amounts.push(d.approvedAmount);
  }
  return amounts;
}
