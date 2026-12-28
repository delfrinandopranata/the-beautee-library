import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, obj, write } from '../../core/router.ts';
import { answer, settled, tellApprovers } from '../notices.ts';
import { itemParams, outlet, periodGuard } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { approval, isAlone, stillAlone } from './two-people.ts';

type Kind = 'journal' | 'adjustment';
type Entry = [account: string, debit: number, credit: number];

interface RequestRow {
  id: string;
  branch_id: string;
  kind: Kind;
  date: string;
  amount: number;
  staff_id: string | null;
  note: string;
  entries: string;
  state: 'pending' | 'approved' | 'declined';
  created_by: string;
}

const PERMISSION = { journal: 'ledger.manage', adjustment: 'payouts.manage' } as const;
const DONE = { journal: 'ledger.manual', adjustment: 'payout.adjust' } as const;
const ASKED = { journal: 'ledger.request', adjustment: 'payout.adjust_request' } as const;
const DECLINED = { journal: 'ledger.decline', adjustment: 'payout.adjust_decline' } as const;

export function manualWrites(ctx: Ctx, r: { id: string; branchId: string; date: string; note: string; entries: readonly Entry[] }): (Statement | Guard)[] {
  return [
    periodGuard(r.branchId, r.date),
    ...journalWrites(ctx, {
      branchId: r.branchId,
      date: r.date,
      source: { type: 'manual', id: r.id },
      memo: r.note,
      entries: r.entries.map(([account, debit, credit]) => [account, debit - credit] as const),
    }),
  ];
}

export function adjustWrites(ctx: Ctx, r: { id: string; branchId: string; date: string; staffId: string; amount: number; note: string }): Statement[] {
  return [
    insert('earnings', {
      id: newId('ern'),
      branch_id: r.branchId,
      staff_id: r.staffId,
      kind: 'adjustment',
      amount: r.amount,
      date: r.date,
      source: r.id,
      note: r.note,
      created_at: ctx.now,
    }),
    ...journalWrites(ctx, {
      branchId: r.branchId,
      date: r.date,
      source: { type: 'earning_adjustment', id: r.id },
      entries: [
        [ACCOUNT.commission, r.amount],
        [ACCOUNT.commissionDue, -r.amount],
      ],
    }),
  ];
}

interface Asked {
  branchId: string;
  kind: Kind;
  date: string;
  amount: number;
  staffId?: string;
  note: string;
  entries?: readonly Entry[];
}

/** Keep an entry until a second person approves it. Someone without a colleague posts at once, and that is marked. */
export async function ask(ctx: Ctx, r: Asked): Promise<Command> {
  const permission = PERMISSION[r.kind];
  const alone = await isAlone(ctx, permission, r.branchId);
  const requestId = newId(r.kind === 'journal' ? 'man' : 'adj');
  const me = ctx.actor.id;
  const entries = r.entries ?? [];
  const posting = r.kind === 'journal' ? manualWrites(ctx, { ...r, id: requestId, entries }) : adjustWrites(ctx, { ...r, id: requestId, staffId: r.staffId ?? '' });
  return {
    status: 201,
    body: { id: requestId, state: alone ? 'approved' : 'pending' },
    write: [
      ...(alone ? [stillAlone(ctx, permission, r.branchId)] : [periodGuard(r.branchId, r.date)]),
      insert('book_requests', {
        id: requestId,
        branch_id: r.branchId,
        kind: r.kind,
        date: r.date,
        amount: r.amount,
        staff_id: r.staffId ?? null,
        note: r.note,
        entries: JSON.stringify(entries),
        created_by: me,
        created_at: ctx.now,
        ...(alone ? { state: 'approved', alone: 1, decided_by: me, decided_at: ctx.now } : {}),
      }),
      // The amount stays out of the news: it can be somebody's pay.
      ...(alone ? posting : await tellApprovers(ctx, permission, { kind: `${r.kind}_waits`, key: `book_waits:${requestId}`, branchId: r.branchId })),
    ],
    audit: {
      action: alone ? DONE[r.kind] : ASKED[r.kind],
      target: r.staffId ?? requestId,
      branchId: r.branchId,
      detail: { amount: r.amount, date: r.date, ...(alone ? { alone: true } : {}) },
    },
  };
}

/** What waits for a second person, oldest first, and whether the viewer may approve their own. */
export async function pendingRequests(ctx: Ctx, branchId: string, kind: Kind) {
  const [rows, alone] = await Promise.all([
    ctx.db.all<{ entries: string; mine: number }>(sql`
      SELECT r.id, r.date, r.amount, s.name AS staff, r.note, r.entries, r.created_at AS at, u.name AS requestedBy, r.created_by = ${ctx.actor.id} AS mine
      FROM book_requests r LEFT JOIN staff s ON s.id = r.staff_id LEFT JOIN users u ON u.id = substr(r.created_by, 7) AND r.created_by = 'staff:' || u.id
      WHERE r.branch_id = ${branchId} AND r.kind = ${kind} AND r.state = 'pending' ORDER BY r.created_at, r.id LIMIT 100`),
    isAlone(ctx, PERMISSION[kind], branchId),
  ]);
  return {
    alone,
    requests: rows.map((r) => ({ ...r, mine: r.mine === 1, entries: json<Entry[]>(r.entries, []).map(([account, debit, credit]) => ({ account, debit, credit })) })),
  };
}

export function bookRequestRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/book-requests/:id/decide',
    tag: 'ledger',
    summary: 'A second person posts a manual journal or a change to someone’s own earnings, or declines it. Who asked may withdraw it',
    access: 'staff',
    params: itemParams,
    body: () => obj({ approve: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      const r = await ctx.db.one<RequestRow>(sql`SELECT * FROM book_requests WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!r) {
        need(ctx, 'ledger.manage', params.branchId);
        throw notFound();
      }
      const permission = PERMISSION[r.kind];
      const actor = need(ctx, permission, params.branchId);
      if (r.state !== 'pending') throw conflict('already_decided');
      // Nobody decides on their own earnings, not even when a colleague entered the change for them.
      const own = r.staff_id !== null && actor.staffId === r.staff_id;
      const by = body.approve ? await approval(ctx, permission, params.branchId, own ? actor.id : r.created_by) : { alone: 0 as const, guard: [], detail: {} };
      const base = { id: r.id, branchId: r.branch_id, note: r.note };
      const posting = !body.approve
        ? []
        : r.kind === 'journal'
          ? manualWrites(ctx, { ...base, date: r.date, entries: json<Entry[]>(r.entries, []) })
          : adjustWrites(ctx, { ...base, date: (await outlet(ctx, params.branchId)).date, staffId: r.staff_id ?? '', amount: r.amount });
      return {
        body: { id: r.id, state: body.approve ? 'approved' : 'declined' },
        write: [
          guard('already_decided', sql`(SELECT state FROM book_requests WHERE id = ${r.id}) = 'pending'`),
          ...by.guard,
          sql`UPDATE book_requests SET state = ${body.approve ? 'approved' : 'declined'}, alone = ${by.alone}, decided_by = ${actor.id}, decided_at = ${ctx.now} WHERE id = ${r.id}`,
          ...posting,
          settled(ctx, `book_waits:${r.id}`),
          ...answer(ctx, r.created_by, { kind: `${r.kind}_${body.approve ? 'approved' : 'declined'}`, key: `book:${r.id}`, branchId: r.branch_id }),
        ],
        audit: {
          action: (body.approve ? DONE : DECLINED)[r.kind],
          target: r.staff_id ?? r.id,
          branchId: r.branch_id,
          detail: { amount: r.amount, date: r.date, ...by.detail },
        },
      };
    },
  });
}
