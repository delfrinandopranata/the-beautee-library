import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, json, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, obj, read, required, shown, text, write } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';
import { answer, settled, tellApprovers, tellStockKeepers } from '../notices.ts';
import { postMoves } from './posting.ts';
import { branchParam, oneParam, onOrder, quantity } from './products.ts';
import { costOf, type Move, moveWrites } from './stock.ts';

interface TransferLine {
  lotId: string;
  productId: string;
  sent: number;
  /** Cost of what was sent, frozen when it left. */
  cost: number | null;
  received?: number;
}
interface Amount {
  productId: string;
  qty: number;
}
interface CountLine {
  lotId: string;
  productId: string;
  expected: number;
  counted: number;
  cost: number | null;
}
interface Named {
  id: string;
  code: string;
  name: string;
  baseUnit: string;
  packSize: number;
  expiresOn: string | null;
}

/** The news that a transfer is coming. */
const coming = (transferId: string) => `transfer:${transferId}:coming`;

const names = (lines: string) =>
  sql`SELECT l.id, l.code, l.expires_on AS expiresOn, p.name, p.base_unit AS baseUnit, p.pack_size AS packSize FROM lots l JOIN products p ON p.id = l.product_id
    WHERE l.id IN (SELECT json_extract(value, '$.lotId') FROM json_each(${lines}))`;

export function transferRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/stock/transfers',
    tag: 'stock',
    summary: 'Stock on its way to or from this outlet, and what arrived recently',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.manage', params.branchId);
      const [found, outlets] = (await ctx.db.many([
        sql`SELECT t.id, t.from_branch AS fromId, t.to_branch AS toId, a.name AS fromName, b.name AS toName, t.lines, t.state, t.returned, t.note, t.sent_at AS sentAt, t.received_at AS receivedAt,
              s.name AS sentBy, r.name AS receivedBy
            FROM transfers t JOIN branches a ON a.id = t.from_branch JOIN branches b ON b.id = t.to_branch LEFT JOIN users s ON s.id = t.sent_by LEFT JOIN users r ON r.id = t.received_by
            WHERE t.from_branch = ${params.branchId} OR t.to_branch = ${params.branchId} ORDER BY t.state = 'received', t.sent_at DESC LIMIT ${query.shown + 1}`,
        sql`SELECT id, name FROM branches WHERE id <> ${params.branchId} AND status <> 'closed' ORDER BY name`,
      ])) as [{ lines: string; returned: number }[], unknown[]];
      const { rows, more } = cut(found, query.shown);
      const lots = await ctx.db.all<Named>(names(JSON.stringify(rows.flatMap((r) => json<TransferLine[]>(r.lines, []).map((l) => ({ lotId: l.lotId }))))));
      return {
        outlets,
        more,
        transfers: rows.map((r) => ({
          ...r,
          returned: r.returned === 1,
          lines: json<TransferLine[]>(r.lines, []).map((l) => {
            const n = lots.find((x) => x.id === l.lotId);
            return {
              lotId: l.lotId,
              sent: l.sent,
              received: l.received ?? null,
              name: n?.name ?? '',
              lot: n?.code ?? '',
              expiresOn: n?.expiresOn ?? null,
              baseUnit: n?.baseUnit ?? 'pc',
              packSize: n?.packSize ?? 1,
            };
          }),
        })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/transfers/wanted',
    tag: 'stock',
    summary: 'What another outlet runs low on, with nothing on its way there, and this outlet can spare',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ to: id }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'stock.manage', params.branchId);
      if (query.to === params.branchId) throw invalid('same_outlet');
      const [here, there] = await Promise.all([getBranch(ctx, params.branchId), getBranch(ctx, query.to)]);
      const usable = (b: BranchRow) => sql`SELECT s.product_id AS productId, SUM(s.qty) AS qty FROM stock_levels s JOIN lots l ON l.id = s.lot_id
        WHERE s.branch_id = ${b.id} AND s.qty > 0 AND l.state = 'ok' AND (l.expires_on IS NULL OR l.expires_on >= ${toLocal(ctx.now, b.time_zone).date}) GROUP BY s.product_id`;
      const [watched, mine, theirs, transit, due] = (await ctx.db.many([
        sql`SELECT p.id, p.name, p.base_unit AS baseUnit, p.pack_size AS packSize, r.qty AS reorderAt, COALESCE(o.qty, 0) AS keep
            FROM reorder_points r JOIN products p ON p.id = r.product_id AND p.status = 'active' LEFT JOIN reorder_points o ON o.product_id = p.id AND o.branch_id = ${here.id}
            WHERE r.branch_id = ${there.id} ORDER BY p.name COLLATE NOCASE LIMIT 1000`,
        usable(here),
        usable(there),
        sql`SELECT json_extract(j.value, '$.productId') AS productId, SUM(json_extract(j.value, '$.sent')) AS qty
            FROM transfers t, json_each(t.lines) j WHERE t.to_branch = ${there.id} AND t.state = 'in_transit' GROUP BY 1`,
        onOrder(there.id),
      ])) as [{ id: string; name: string; baseUnit: string; packSize: number; reorderAt: number; keep: number }[], ...Amount[][]];
      const of = (list: Amount[] | undefined, productId: string) => list?.find((x) => x.productId === productId)?.qty ?? 0;
      return {
        products: watched
          // This outlet keeps what it wants to have itself.
          .filter((p) => of(theirs, p.id) + of(transit, p.id) + of(due, p.id) <= p.reorderAt && of(mine, p.id) > p.keep)
          .slice(0, 30)
          .map(({ keep: _, ...p }) => ({ ...p, there: of(theirs, p.id) })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/transfers',
    tag: 'stock',
    summary: 'Send stock to another outlet. It counts for neither shelf until it is received',
    access: 'staff',
    params: branchParam,
    body: () =>
      obj({
        toBranchId: id,
        note: text(200).default(''),
        lines: z
          .array(obj({ lotId: id, qty: quantity() }))
          .min(1)
          .max(60),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      if (body.toBranchId === params.branchId) throw invalid('same_outlet');
      if (new Set(body.lines.map((l) => l.lotId)).size !== body.lines.length) throw invalid('lot_repeated');
      const lots = await ctx.db.all<{ id: string; product_id: string; cost_per_1000: number | null }>(sql`
        SELECT l.id, l.product_id, l.cost_per_1000 FROM lots l JOIN stock_levels s ON s.lot_id = l.id AND s.branch_id = ${params.branchId}
        WHERE l.id IN (SELECT value FROM json_each(${JSON.stringify(body.lines.map((l) => l.lotId))}))`);
      const today = toLocal(ctx.now, (await getBranch(ctx, params.branchId)).time_zone).date;
      const transferId = newId('trf');
      const lines = body.lines.map((l): TransferLine => {
        const lot = lots.find((x) => x.id === l.lotId);
        if (!lot) throw notFound();
        return { lotId: l.lotId, productId: lot.product_id, sent: l.qty, cost: costOf(l.qty, lot.cost_per_1000) };
      });
      const moves = lines.map(
        (l): Move => ({ branchId: params.branchId, productId: l.productId, lotId: l.lotId, qty: -l.sent, kind: 'transfer_out', source: `transfer:${transferId}`, cost: l.cost }),
      );
      return {
        status: 201,
        body: { id: transferId },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM branches WHERE id = ${body.toBranchId} AND status <> 'closed')`),
          insert('transfers', {
            id: transferId,
            from_branch: params.branchId,
            to_branch: body.toBranchId,
            lines: JSON.stringify(lines),
            sent_by: actor.userId,
            sent_at: ctx.now,
            note: body.note,
          }),
          ...moveWrites(ctx, moves, today),
          ...(await postMoves(ctx, params.branchId, { type: 'transfer_out', id: transferId }, moves)),
          ...(await tellStockKeepers(ctx, { kind: 'transfer_coming', key: coming(transferId), branchId: body.toBranchId })),
        ],
        audit: { action: 'transfer.send', target: transferId, branchId: params.branchId, detail: { to: body.toBranchId, lines: lines.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/transfers/:id/receive',
    tag: 'stock',
    summary: 'Confirm what arrived. Anything missing is written off here with its reason, so both outlets add up',
    access: 'staff',
    params: oneParam,
    body: () =>
      obj({
        reason: text(200).default(''),
        lines: z
          .array(obj({ lotId: id, received: z.number().int().min(0).max(10_000_000) }))
          .min(1)
          .max(60),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'stock.manage', params.branchId);
      const t = await ctx.db.one<{ lines: string; state: string; returned: number; from_branch: string; sent_by: string }>(
        sql`SELECT lines, state, returned, from_branch, sent_by FROM transfers WHERE id = ${params.id} AND to_branch = ${params.branchId}`,
      );
      if (!t) throw notFound();
      if (t.state !== 'in_transit') throw conflict(t.returned ? 'transfer_returned' : 'transfer_received');
      const lines = json<TransferLine[]>(t.lines, []).map((l) => {
        const got = body.lines.find((x) => x.lotId === l.lotId);
        if (!got) throw invalid('count_every_line');
        if (got.received > l.sent) throw invalid('more_than_sent', { lotId: l.lotId });
        return { ...l, received: got.received };
      });
      const missing = lines.filter((l) => l.received < l.sent);
      if (missing.length && !body.reason) throw invalid('reason_required');
      const source = `transfer:${params.id}`;
      const move = (l: TransferLine, kind: Move['kind'], qty: number, reason = ''): Move => ({
        branchId: params.branchId,
        productId: l.productId,
        lotId: l.lotId,
        qty,
        kind,
        source,
        cost: l.cost === null ? null : Math.round((l.cost * Math.abs(qty)) / l.sent),
        reason,
      });
      const moves = [...lines.map((l) => move(l, 'transfer_in', l.sent)), ...missing.map((l) => move(l, 'waste', l.received - l.sent, body.reason))];
      return {
        body: { ok: true, missing: missing.length },
        write: [
          guard('transfer_received', sql`(SELECT state FROM transfers WHERE id = ${params.id}) = 'in_transit'`),
          ...moveWrites(ctx, moves),
          ...(await postMoves(ctx, params.branchId, { type: 'transfer_in', id: params.id }, moves)),
          sql`UPDATE transfers SET state = 'received', lines = ${JSON.stringify(lines)}, received_by = ${staff(ctx).userId}, received_at = ${ctx.now},
            note = trim(note || char(10) || ${body.reason}, char(10) || ' ') WHERE id = ${params.id}`,
          settled(ctx, coming(params.id)),
          ...(missing.length ? answer(ctx, `staff:${t.sent_by}`, { kind: 'transfer_short', key: `transfer:${params.id}:short`, branchId: t.from_branch }) : []),
        ],
        audit: { action: 'transfer.receive', target: params.id, branchId: params.branchId, detail: { missing: missing.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/transfers/:id/take-back',
    tag: 'stock',
    summary: 'Take back stock that has not arrived yet. All of it returns to the shelf it left',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const t = await ctx.db.one<{ lines: string; state: string; returned: number }>(
        sql`SELECT lines, state, returned FROM transfers WHERE id = ${params.id} AND from_branch = ${params.branchId}`,
      );
      if (!t) throw notFound();
      if (t.state !== 'in_transit') throw conflict(t.returned ? 'transfer_returned' : 'transfer_received');
      const moves = json<TransferLine[]>(t.lines, []).map(
        (l): Move => ({ branchId: params.branchId, productId: l.productId, lotId: l.lotId, qty: l.sent, kind: 'transfer_in', source: `transfer:${params.id}`, cost: l.cost }),
      );
      return {
        body: { ok: true },
        write: [
          guard('transfer_received', sql`(SELECT state FROM transfers WHERE id = ${params.id}) = 'in_transit'`),
          ...moveWrites(ctx, moves),
          ...(await postMoves(ctx, params.branchId, { type: 'transfer_in', id: params.id }, moves)),
          sql`UPDATE transfers SET state = 'received', returned = 1, received_by = ${actor.userId}, received_at = ${ctx.now} WHERE id = ${params.id}`,
          settled(ctx, coming(params.id)),
        ],
        audit: { action: 'transfer.take_back', target: params.id, branchId: params.branchId },
      };
    },
  });

  // ---- Counts ----
  read(app, {
    path: '/v1/branches/:branchId/stock/count-sheet',
    tag: 'stock',
    summary: 'What to count, without the quantity the system expects',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'stock.manage', params.branchId);
      const lots = await ctx.db.all(sql`
        SELECT l.id AS lotId, l.code, l.expires_on AS expiresOn, p.id AS productId, p.name, p.sku, p.barcode, p.kind, p.base_unit AS baseUnit, p.pack_size AS packSize
        FROM stock_levels s JOIN lots l ON l.id = s.lot_id JOIN products p ON p.id = s.product_id
        WHERE s.branch_id = ${params.branchId} AND (s.qty > 0 OR (p.status = 'active' AND EXISTS (
          SELECT 1 FROM stock_moves m WHERE m.branch_id = s.branch_id AND m.product_id = s.product_id AND m.at > ${ctx.now - 30 * 86_400} AND m.lot_id = s.lot_id)))
        ORDER BY p.name COLLATE NOCASE, l.expires_on LIMIT 600`);
      return { lots };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stock/counts',
    tag: 'stock',
    summary: 'Recent counts and their differences',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const approves = can(ctx, 'stock.approve', params.branchId);
      const rows = await ctx.db.all<{ state: string; lines: string; countedById: string }>(sql`
        SELECT c.id, c.state, c.reason, c.lines, c.created_at AS createdAt, c.decided_at AS decidedAt, c.counted_by AS countedById, u.name AS countedBy, d.name AS decidedBy
        FROM stock_counts c LEFT JOIN users u ON u.id = c.counted_by LEFT JOIN users d ON d.id = c.decided_by
        WHERE c.branch_id = ${params.branchId} ORDER BY c.state = 'submitted' DESC, c.created_at DESC LIMIT 20`);
      const diffs = rows.map((r) => json<CountLine[]>(r.lines, []).filter((l) => l.counted !== l.expected));
      const lots = await ctx.db.all<Named>(names(JSON.stringify(diffs.flat().map((l) => ({ lotId: l.lotId })))));
      return {
        counts: rows.map(({ lines, countedById, ...r }, i) => ({
          ...r,
          counted: json<CountLine[]>(lines, []).length,
          mine: countedById === actor.userId,
          different: diffs[i]?.length ?? 0,
          // Counting is blind: who counted, or may have to count again, does not learn here what was expected.
          differences: (r.state === 'approved' || (approves && (r.state === 'rejected' || countedById !== actor.userId)) ? (diffs[i] ?? []) : []).map((l) => {
            const n = lots.find((x) => x.id === l.lotId);
            return { ...l, name: n?.name ?? '', lot: n?.code ?? '', baseUnit: n?.baseUnit ?? 'pc', packSize: n?.packSize ?? 1 };
          }),
        })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/counts',
    tag: 'stock',
    summary: 'Hand in a count. Differences wait for approval by someone else',
    access: 'staff',
    params: branchParam,
    body: () =>
      obj({
        reason: text(300).default(''),
        lines: z
          // When this lot was counted. Someone may walk along the shelves for hours before handing in.
          .array(obj({ lotId: id, counted: z.number().int().min(0).max(10_000_000), at: z.number().int().min(0).optional() }))
          .min(1)
          .max(600),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.manage', params.branchId);
      const wanted = JSON.stringify(body.lines.map((l) => ({ lotId: l.lotId, at: Math.max(ctx.now - 43_200, Math.min(ctx.now, l.at ?? ctx.now)) })));
      if (new Set(body.lines.map((l) => l.lotId)).size !== body.lines.length) throw invalid('lot_repeated');
      // What the shelf held when each lot was counted. What was sold or used since then is no difference.
      const levels = await ctx.db.all<{ lot_id: string; product_id: string; qty: number; cost_per_1000: number | null }>(sql`
        SELECT s.lot_id, s.product_id, l.cost_per_1000,
          s.qty - COALESCE((SELECT SUM(m.qty) FROM stock_moves m
            WHERE m.branch_id = s.branch_id AND m.product_id = s.product_id AND m.lot_id = s.lot_id AND m.kind <> 'count' AND m.at > j.value ->> 'at'), 0) AS qty
        FROM json_each(${wanted}) j JOIN stock_levels s ON s.lot_id = j.value ->> 'lotId' AND s.branch_id = ${params.branchId} JOIN lots l ON l.id = s.lot_id`);
      const lines = body.lines.map((l): CountLine => {
        const s = levels.find((x) => x.lot_id === l.lotId);
        if (!s) throw notFound();
        return { lotId: l.lotId, productId: s.product_id, expected: s.qty, counted: l.counted, cost: costOf(Math.abs(l.counted - s.qty), s.cost_per_1000) };
      });
      const differences = lines.filter((l) => l.counted !== l.expected).length;
      const countId = newId('cnt');
      return {
        status: 201,
        body: { id: countId, differences },
        write: [
          insert('stock_counts', {
            id: countId,
            branch_id: params.branchId,
            lines: JSON.stringify(lines),
            // A count that matches needs no decision.
            state: differences ? 'submitted' : 'approved',
            reason: body.reason,
            counted_by: actor.userId,
            created_at: ctx.now,
            decided_at: differences ? null : ctx.now,
          }),
          ...(differences ? await tellApprovers(ctx, 'stock.approve', { kind: 'count_waits', key: `count_waits:${countId}`, branchId: params.branchId }) : []),
        ],
        audit: { action: 'count.submit', target: countId, branchId: params.branchId, detail: { lines: lines.length, differences } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/stock/counts/:id/decide',
    tag: 'stock',
    summary: 'Accept the differences of a count made by someone else, or ask for a new count',
    access: 'staff',
    params: oneParam,
    body: () => obj({ approve: z.boolean(), reason: required(300) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'stock.approve', params.branchId);
      const c = await ctx.db.one<{ lines: string; state: string; counted_by: string }>(
        sql`SELECT lines, state, counted_by FROM stock_counts WHERE id = ${params.id} AND branch_id = ${params.branchId}`,
      );
      if (!c) throw notFound();
      if (c.counted_by === actor.userId) throw conflict('needs_other_person');
      const moves = json<CountLine[]>(c.lines, [])
        .filter((l) => l.counted !== l.expected)
        .map(
          (l): Move => ({
            branchId: params.branchId,
            productId: l.productId,
            lotId: l.lotId,
            // The difference, not the counted total, so sales made since the count stay counted.
            qty: l.counted - l.expected,
            kind: 'count',
            source: `count:${params.id}`,
            cost: l.cost,
            reason: body.reason,
          }),
        );
      return {
        body: { ok: true },
        write: [
          guard('already_decided', sql`(SELECT state FROM stock_counts WHERE id = ${params.id}) = 'submitted'`),
          // A difference approved after this count was taken is already on the shelf. The same lots have to be counted again.
          ...(body.approve
            ? [
                guard(
                  'stale_version',
                  sql`NOT EXISTS (SELECT 1 FROM stock_moves WHERE branch_id = ${params.branchId} AND kind = 'count' AND source LIKE 'count:%' AND substr(id, 5) > substr(${params.id}, 5)
                    AND lot_id IN (SELECT value FROM json_each(${JSON.stringify(moves.map((m) => m.lotId))})))`,
                ),
              ]
            : []),
          sql`UPDATE stock_counts SET state = ${body.approve ? 'approved' : 'rejected'}, decided_by = ${actor.userId}, decided_at = ${ctx.now}, reason = trim(reason || char(10) || ${body.reason}, char(10) || ' ') WHERE id = ${params.id}`,
          ...(body.approve ? [...moveWrites(ctx, moves), ...(await postMoves(ctx, params.branchId, { type: 'stock_count', id: params.id }, moves))] : []),
          settled(ctx, `count_waits:${params.id}`),
          ...answer(ctx, `staff:${c.counted_by}`, { kind: body.approve ? 'count_approved' : 'count_rejected', key: `count:${params.id}`, branchId: params.branchId }),
        ],
        audit: { action: body.approve ? 'count.approve' : 'count.reject', target: params.id, branchId: params.branchId, detail: { differences: moves.length } },
      };
    },
  });
}
