import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { permits } from '../../core/permissions.ts';
import { type App, cut, id, instant, lazy, localDate, obj, read, required, shown, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { creditWrites, tellCredit } from '../crm/credit.ts';
import { confirmWrites, history, holdWrites, nextDates, type PricedItem, placeAt, searchDay } from '../engine.ts';
import { answer, notice, settled, tellManagers } from '../notices.ts';
import { agreedItems, getItems, getVisit, newLink, visitEvent } from '../visits.ts';

interface CaseRow {
  id: string;
  branch_id: string;
  visit_id: string;
  client_id: string | null;
  summary: string;
  origin: string;
  state: 'open' | 'in_progress' | 'resolved';
  assignee_id: string | null;
  redo_visit_id: string | null;
  credit_account_id: string | null;
  outcome: string;
  due_on: string | null;
  created_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
  created_by: string;
  version: number;
}
const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const CREDIT_DAYS = 365;

async function getCase(ctx: Ctx, branchId: string, caseId: string): Promise<CaseRow> {
  const row = await ctx.db.one<CaseRow>(sql`SELECT * FROM cases WHERE id = ${caseId} AND branch_id = ${branchId}`);
  if (!row) throw notFound();
  return row;
}

/** People who may look after a complaint in this outlet. CROSS JOIN reads the few roles first, not every account. */
async function resolvers(ctx: Ctx, branchId: string): Promise<{ id: string; name: string }[]> {
  const rows = await ctx.db.all<{ id: string; name: string; role: 'owner' | 'manager'; branch_id: string | null }>(sql`
    SELECT u.id, u.name, g.role, g.branch_id FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.status = 'active' WHERE g.branch_id = ${branchId} OR g.branch_id IS NULL ORDER BY u.name LIMIT 300`);
  return [...new Map(rows.filter((r) => permits([{ role: r.role, branchId: r.branch_id }], 'cases.manage', branchId)).map((r) => [r.id, { id: r.id, name: r.name }])).values()];
}

const touch = (c: CaseRow, seen: number) => guard('stale_version', sql`(SELECT version FROM cases WHERE id = ${c.id} AND state <> 'resolved') = ${seen}`);
/** Tell whoever looks after a complaint. `step` keeps two pieces of news apart. */
const tellAssignee = (
  ctx: Ctx,
  kind: 'case_assigned' | 'case_note' | 'case_reopened',
  c: Pick<CaseRow, 'id' | 'branch_id' | 'visit_id'>,
  userId: string | null,
  step: string | number,
): Statement[] =>
  userId && userId !== staff(ctx).userId
    ? [notice(ctx, { audience: 'staff', userId }, { kind, key: `case:${c.id}:${step}:${userId}`, branchId: c.branch_id, visitId: c.visit_id, params: { caseId: c.id } })]
    : [];
/** A complaint without an owner is everyone's until somebody takes it. */
const tellNew = (ctx: Ctx, c: Pick<CaseRow, 'id' | 'branch_id' | 'visit_id'>, step: number) =>
  tellManagers(ctx, { kind: 'case_new', key: `case_new:${c.id}:${step}`, branchId: c.branch_id, visitId: c.visit_id, params: { caseId: c.id } }, staff(ctx).userId);

/** The original services at the versions the client had, free of charge. */
async function correctiveItems(ctx: Ctx, visitId: string, itemIds: readonly string[] | null, staffId: string | null): Promise<PricedItem[]> {
  const all = await getItems(ctx, visitId);
  const items = itemIds ? all.filter((i) => itemIds.includes(i.id)) : all;
  if (!items.length || (itemIds && items.length !== itemIds.length)) throw notFound();
  const priced = await agreedItems(
    ctx,
    items,
    items.map(() => staffId),
  );
  return priced.map((p) => ({ ...p, price: 0, priceMax: 0, version: { ...p.version, price_type: 'fixed' as const } }));
}
const split = (v: string | undefined) => (v ? v.split(',').filter(Boolean).slice(0, 5) : null);

export function caseRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/cases',
    tag: 'cases',
    summary: 'Complaints of an outlet with their owner and due date',
    access: 'staff',
    params: branch,
    query: () => z.object({ state: z.enum(['active', 'mine', 'resolved']).default('active'), shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'cases.open', params.branchId);
      const manage = can(ctx, 'cases.manage', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const settledOnes = query.state === 'resolved';
      const mine = query.state === 'mine';
      const found = await ctx.db.all<Record<string, unknown> & { dueOn: string | null; summary: string; outcome: string }>({
        sql: `SELECT k.id, k.summary, k.origin, k.state, k.due_on AS dueOn, k.created_at AS at, k.resolved_at AS resolvedAt, CASE WHEN k.resolved_by IS NOT NULL THEN k.outcome ELSE '' END AS outcome, v.code, v.starts, c.name AS client, u.name AS assignee, k.redo_visit_id IS NOT NULL AS redo
          FROM cases k JOIN visits v ON v.id = k.visit_id LEFT JOIN clients c ON c.id = k.client_id LEFT JOIN users u ON u.id = k.assignee_id
          WHERE k.branch_id = ? AND k.state IN (${settledOnes ? "'resolved'" : "'open','in_progress'"})${mine ? ' AND k.assignee_id = ?' : ''}
          ORDER BY ${settledOnes ? 'k.resolved_at DESC' : 'k.due_on IS NULL, k.due_on, k.created_at'} LIMIT ?`,
        args: [params.branchId, ...(mine ? [staff(ctx).userId] : []), query.shown + 1],
      });
      const { rows, more } = cut(found, query.shown);
      const today = toLocal(ctx.now, b.time_zone).date;
      return {
        today,
        timeZone: b.time_zone,
        manage,
        more,
        // Private feedback is for the people who moderate reviews. The desk learns that there is a complaint.
        cases: rows.map((r) => ({
          ...r,
          summary: manage || r.origin !== 'review' ? r.summary : '',
          // Reception reads what was agreed about complaints made at the desk, in case the client asks.
          outcome: r.state === 'resolved' && (manage || r.origin !== 'review') ? r.outcome : '',
          redo: r.redo === 1,
          overdue: !settledOnes && r.dueOn !== null && r.dueOn < today,
        })),
        people: manage ? await resolvers(ctx, params.branchId) : [],
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/cases/:id',
    tag: 'cases',
    summary: 'One complaint with its private notes, corrective visit, credit and outcome',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      const [b, items, rest] = await Promise.all([
        getBranch(ctx, c.branch_id),
        getItems(ctx, c.visit_id),
        ctx.db.many([
          sql`SELECT v.id, v.code, v.starts, v.state, c.name AS client, COALESCE(c.phone, '') AS phone, CASE WHEN c.anonymized_at IS NULL THEN c.id END AS clientId FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.id = ${c.visit_id}`,
          sql`SELECT n.id, n.body, n.at, u.name AS author FROM case_notes n LEFT JOIN users u ON u.id = substr(n.author, 7) AND n.author = 'staff:' || u.id WHERE n.case_id = ${c.id} ORDER BY n.at, n.rowid LIMIT 200`,
          sql`SELECT id, code, starts, state FROM visits WHERE id = ${c.redo_visit_id}`,
          sql`SELECT a.expires_at AS expiresAt, (SELECT COALESCE(SUM(amount), 0) FROM credit_entries e WHERE e.account_id = a.id) AS balance, (SELECT COALESCE(SUM(amount), 0) FROM credit_entries e WHERE e.account_id = a.id AND e.amount > 0) AS given FROM credit_accounts a WHERE a.id = ${c.credit_account_id}`,
          sql`SELECT (SELECT name FROM users WHERE id = ${c.assignee_id}) AS assignee, (SELECT name FROM users WHERE id = substr(${c.created_by}, 7) AND 'staff:' || id = ${c.created_by}) AS openedBy, (SELECT name FROM users WHERE id = substr(${c.resolved_by}, 7) AND 'staff:' || id = ${c.resolved_by}) AS resolvedBy`,
          sql`SELECT rating, private, state, reply FROM reviews WHERE visit_id = ${c.visit_id} AND ${c.origin} = 'review'`,
        ]),
      ]);
      const [visit, notes, redo, credit, people, review] = rest as [
        unknown[],
        unknown[],
        unknown[],
        unknown[],
        { assignee: string | null; openedBy: string | null; resolvedBy: string | null }[],
        { rating: number; private: number; state: string; reply: string }[],
      ];
      const said = review[0];
      return {
        id: c.id,
        summary: c.summary,
        origin: c.origin,
        state: c.state,
        version: c.version,
        dueOn: c.due_on,
        at: c.created_at,
        resolvedAt: c.resolved_at,
        outcome: c.outcome,
        assigneeId: c.assignee_id,
        assignee: people[0]?.assignee ?? null,
        openedBy: people[0]?.openedBy ?? null,
        resolvedBy: people[0]?.resolvedBy ?? null,
        // Where the review stands on the page that lists them, so it can be answered there.
        review: said
          ? {
              rating: said.rating,
              show: said.private ? 'private' : said.state === 'approved' ? 'published' : said.state === 'hidden' ? 'hidden' : 'waiting',
              answered: said.reply !== '',
            }
          : null,
        timeZone: b.time_zone,
        visit: visit[0],
        items: items.map((i) => ({ id: i.id, title: { id: i.title_id, en: i.title_en }, staffId: i.staff_id, staff: i.staff_name })),
        notes,
        redo: redo[0] ?? null,
        credit: credit[0] ?? null,
        people: await resolvers(ctx, c.branch_id),
        canCredit: can(ctx, 'credit.issue', c.branch_id) && c.client_id !== null,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases',
    tag: 'cases',
    summary: 'Open a complaint about a visit',
    access: 'staff',
    params: branch,
    body: () =>
      obj({
        visitCode: z.string().trim().toUpperCase().min(4).max(12),
        summary: required(1000),
        dueOn: localDate.nullable().default(null),
        assigneeId: id.nullable().default(null),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.open', params.branchId);
      const v = await ctx.db.one<{ id: string; client_id: string | null; code: string }>(
        sql`SELECT id, client_id, code FROM visits WHERE branch_id = ${params.branchId} AND code = ${body.visitCode} AND state IN ('arrived','in_service','completed','cancelled','no_show')`,
      );
      if (!v) throw notFound();
      if (body.assigneeId && !(await resolvers(ctx, params.branchId)).some((p) => p.id === body.assigneeId)) throw conflict('cannot_resolve_cases');
      const caseId = newId('cas');
      const made = { id: caseId, branch_id: params.branchId, visit_id: v.id };
      return {
        status: 201,
        body: { id: caseId },
        write: [
          insert('cases', {
            id: caseId,
            branch_id: params.branchId,
            visit_id: v.id,
            client_id: v.client_id,
            summary: body.summary,
            origin: 'desk',
            state: body.assigneeId ? 'in_progress' : 'open',
            assignee_id: body.assigneeId,
            due_on: body.dueOn,
            created_by: ctx.actor.id,
            created_at: ctx.now,
          }),
          ...(body.assigneeId ? tellAssignee(ctx, 'case_assigned', made, body.assigneeId, 0) : await tellNew(ctx, made, 0)),
        ],
        audit: { action: 'case.open', target: caseId, branchId: params.branchId, detail: { visitId: v.id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id',
    method: 'patch',
    tag: 'cases',
    summary: 'Give a complaint an owner and a due date',
    access: 'staff',
    params: one,
    body: () => obj({ assigneeId: id.nullable(), dueOn: localDate.nullable(), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      if (body.assigneeId && !(await resolvers(ctx, params.branchId)).some((p) => p.id === body.assigneeId)) throw conflict('cannot_resolve_cases');
      return {
        body: { version: body.version + 1 },
        write: [
          touch(c, body.version),
          sql`UPDATE cases SET assignee_id = ${body.assigneeId}, due_on = ${body.dueOn}, state = ${body.assigneeId ? 'in_progress' : 'open'}, version = version + 1 WHERE id = ${c.id}`,
          ...(body.assigneeId ? [settled(ctx, `case_new:${c.id}`)] : []),
          ...(body.assigneeId !== c.assignee_id ? [settled(ctx, `case:${c.id}`), ...tellAssignee(ctx, 'case_assigned', c, body.assigneeId, body.version)] : []),
        ],
        audit: { action: 'case.assign', target: c.id, branchId: c.branch_id, detail: { assigneeId: body.assigneeId } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id/notes',
    tag: 'cases',
    summary: 'Add a private note. Notes are kept in order and not edited',
    access: 'staff',
    params: one,
    body: () => obj({ body: required(2000) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      const noteId = newId('csn');
      return {
        status: 201,
        body: { ok: true },
        write: [
          insert('case_notes', { id: noteId, case_id: c.id, body: body.body, author: ctx.actor.id, at: ctx.now }),
          ...(c.state === 'resolved' ? [] : tellAssignee(ctx, 'case_note', c, c.assignee_id, noteId)),
        ],
        audit: { action: 'case.note', target: c.id, branchId: c.branch_id },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/cases/:id/times',
    tag: 'cases',
    summary: 'Real free times for a corrective visit',
    access: 'staff',
    params: one,
    query: () => z.object({ date: localDate, items: z.string().max(450).optional(), staffId: id.optional() }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      const [b, items] = await Promise.all([getBranch(ctx, c.branch_id), correctiveItems(ctx, c.visit_id, split(query.items), query.staffId ?? null)]);
      const { placements } = await searchDay(ctx, b, items, query.date, { ignoreLead: true });
      return {
        timeZone: b.time_zone,
        slots: placements.map((p) => ({ start: p.start, end: p.end })),
        next: placements.length ? [] : await nextDates(ctx, b, items, query.date, 14, { ignoreLead: true }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id/redo',
    tag: 'cases',
    summary: 'Book a corrective visit. It takes a real time, person and chair like any other, and costs the client nothing',
    access: 'staff',
    params: one,
    body: () => obj({ start: instant, itemIds: z.array(id).min(1).max(5), staffId: id.nullable().default(null), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      // A corrective visit that never took place, or did not help, leaves the salon owing one.
      const over = sql`NOT EXISTS (SELECT 1 FROM visits WHERE id = (SELECT redo_visit_id FROM cases WHERE id = ${c.id}) AND state NOT IN ('completed','cancelled','expired','no_show'))`;
      const last = c.redo_visit_id ? await getVisit(ctx, c.redo_visit_id) : null;
      if (last && !['completed', 'cancelled', 'expired', 'no_show'].includes(last.state)) throw conflict('redo_exists');
      const [b, original, items] = await Promise.all([getBranch(ctx, c.branch_id), getVisit(ctx, c.visit_id), correctiveItems(ctx, c.visit_id, body.itemIds, body.staffId)]);
      const { placement, rev } = await placeAt(ctx, b, items, body.start, { ignoreLead: true });
      const hold = holdWrites(ctx, {
        branch: b,
        items,
        placement,
        rev,
        source: 'corrective',
        holder: ctx.actor.id,
        holdSeconds: 60,
        policyId: original.policy_id,
        depositRequired: 0,
        locale: original.locale,
        clientId: c.client_id,
        extra: { corrective_of: original.id },
      });
      const link = await newLink(ctx, { id: hold.id, ends: placement.end }, false);
      return {
        status: 201,
        secret: true,
        body: { visitId: hold.id, code: hold.code, starts: placement.start, token: link.token },
        write: [
          touch(c, body.version),
          guard('redo_exists', over),
          ...hold.write,
          ...confirmWrites(ctx, hold.id, 1),
          ...link.write,
          history(ctx, original.id, 'redo_booked', { visitId: hold.id }),
          sql`UPDATE cases SET redo_visit_id = ${hold.id}, state = 'in_progress', version = version + 1 WHERE id = ${c.id}`,
        ],
        events: [visitEvent('visit.confirmed', { id: hold.id, branch_id: b.id }, 2)],
        replan: true,
        audit: { action: 'case.redo', target: c.id, branchId: c.branch_id, detail: { visitId: hold.id, original: original.id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id/credit',
    tag: 'cases',
    summary: 'Give salon credit for the inconvenience. It is posted to the books as a cost, once per case',
    access: 'staff',
    params: one,
    body: () => obj({ amount: z.number().int().min(1).max(50_000_000), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      need(ctx, 'credit.issue', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      if (!c.client_id) throw conflict('client_not_found');
      const b = await getBranch(ctx, c.branch_id);
      const them = await ctx.db.one<{ user_id: string | null }>(sql`SELECT user_id FROM clients WHERE id = ${c.client_id}`);
      const expiresAt = ctx.now + CREDIT_DAYS * 86_400;
      const credit = creditWrites(ctx, {
        branchId: b.id,
        clientId: c.client_id,
        kind: 'goodwill',
        amount: body.amount,
        source: `case:${c.id}`,
        date: toLocal(ctx.now, b.time_zone).date,
        memo: `case ${c.id}`,
        expiresAt,
      });
      return {
        status: 201,
        body: { accountId: credit.accountId },
        write: [
          touch(c, body.version),
          guard('credit_given', sql`(SELECT credit_account_id FROM cases WHERE id = ${c.id}) IS NULL`),
          ...credit.write,
          sql`UPDATE cases SET credit_account_id = ${credit.accountId}, version = version + 1 WHERE id = ${c.id}`,
          ...(await tellCredit(ctx, c.client_id, { accountId: credit.accountId, branchId: b.id, amount: body.amount, expiresAt, byHand: !them?.user_id })),
        ],
        audit: { action: 'case.credit', target: c.id, branchId: c.branch_id, detail: { amount: body.amount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id/resolve',
    tag: 'cases',
    summary: 'Close a complaint with its outcome',
    access: 'staff',
    params: one,
    body: () => obj({ outcome: required(1000), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      return {
        body: { state: 'resolved', version: body.version + 1 },
        write: [
          touch(c, body.version),
          sql`UPDATE cases SET state = 'resolved', outcome = ${body.outcome}, resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, version = version + 1 WHERE id = ${c.id}`,
          settled(ctx, `case_new:${c.id}`),
          settled(ctx, `case:${c.id}`),
          ...answer(ctx, c.created_by, { kind: 'complaint_done', key: `case:${c.id}:${body.version}`, branchId: c.branch_id, visitId: c.visit_id, params: { caseId: c.id } }),
        ],
        audit: { action: 'case.resolve', target: c.id, branchId: c.branch_id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/cases/:id/reopen',
    tag: 'cases',
    summary: 'Open a settled complaint again. The earlier outcome stays among its notes',
    access: 'staff',
    params: one,
    body: () => obj({ reason: required(1000), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'cases.manage', params.branchId);
      const c = await getCase(ctx, params.branchId, params.id);
      // Whoever had it may have left since.
      const owner = (await resolvers(ctx, c.branch_id)).some((p) => p.id === c.assignee_id) ? c.assignee_id : null;
      return {
        body: { state: owner ? 'in_progress' : 'open', version: body.version + 1 },
        write: [
          guard('stale_version', sql`(SELECT version FROM cases WHERE id = ${c.id} AND state = 'resolved') = ${body.version}`),
          ...(c.outcome ? [insert('case_notes', { id: newId('csn'), case_id: c.id, body: c.outcome, author: c.resolved_by ?? '', at: c.resolved_at ?? ctx.now })] : []),
          insert('case_notes', { id: newId('csn'), case_id: c.id, body: body.reason, author: ctx.actor.id, at: ctx.now }),
          sql`UPDATE cases SET state = ${owner ? 'in_progress' : 'open'}, assignee_id = ${owner}, due_on = NULL, outcome = '', resolved_at = NULL, resolved_by = NULL, version = version + 1 WHERE id = ${c.id}`,
          ...(owner ? tellAssignee(ctx, 'case_reopened', c, owner, body.version) : await tellNew(ctx, c, body.version)),
        ],
        audit: { action: 'case.reopen', target: c.id, branchId: c.branch_id },
      };
    },
  });
}
