import { dayBounds, isLocalDate, place, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { auditStatements } from '../../core/command.ts';
import { type Ctx, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict, databaseCode, forbidden, invalid, notFound } from '../../core/errors.ts';
import { every, onEvent } from '../../core/jobs.ts';
import { log } from '../../core/log.ts';
import { type Grant, permits } from '../../core/permissions.ts';
import { type App, cut, id, lazy, localDate, obj, read, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { loadSnapshot, plans, type Snapshot } from '../engine.ts';
import { notice } from '../notices.ts';
import { tellHands } from '../reminders.ts';
import { affectedVisits, bumpSchedule } from '../scheduling-writes.ts';
import { agreedItems, getItems, getVisit, type ItemRow, moveVisit, type VisitRow } from '../visits.ts';
import { flagResource, settle } from './cover.ts';
import { branchParam, oneParam } from './products.ts';

const FAR = 9_999_999_999;

interface Person {
  id: string;
  name: string;
  user_id: string | null;
  status: 'active' | 'ended';
  last_day: string | null;
  grants: string;
  outlets: string;
}

async function getPerson(ctx: Ctx, branchId: string, staffId: string): Promise<Person> {
  const row = await ctx.db.one<Person>(sql`
    SELECT s.id, s.name, s.user_id, s.status, s.last_day,
      (SELECT json_group_array(json_object('role', role, 'branchId', branch_id)) FROM grants WHERE user_id = s.user_id) AS grants,
      (SELECT json_group_array(branch_id) FROM assignments WHERE resource_id = s.id AND active = 1) AS outlets
    FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${branchId} WHERE s.id = ${staffId}`);
  if (!row) throw notFound();
  return row;
}

/** Managers may end front-line access in outlets they run. Anything wider is for the owner. */
function mayEnd(ctx: Ctx, grants: readonly Grant[], outlets: readonly string[]): void {
  const mine = staff(ctx).grants;
  if (permits(mine, 'access.manage', null)) return;
  for (const g of grants) if (['owner', 'manager', 'finance'].includes(g.role) || !permits(mine, 'staff.manage', g.branchId)) throw forbidden();
  // Roles and work are kept apart, so someone can be rostered in an outlet where their account has no role.
  if (outlets.some((o) => !permits(mine, 'staff.manage', o))) throw forbidden();
}

export const lastOwner = () => guard('last_owner', sql`EXISTS (SELECT 1 FROM grants g CROSS JOIN users u ON u.id = g.user_id WHERE g.role = 'owner' AND u.status = 'active')`);

/** Close accounts now. Names, visits and everything they recorded stay as they are. */
export function endAccounts(ctx: Ctx, userIds: readonly string[]): Statement[] {
  const ids = JSON.stringify(userIds);
  return [
    sql`UPDATE users SET status = 'ended' WHERE id IN (SELECT value FROM json_each(${ids}))`,
    sql`UPDATE sessions SET revoked_at = ${ctx.now} WHERE user_id IN (SELECT value FROM json_each(${ids})) AND revoked_at IS NULL`,
    sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE (user_id IN (SELECT value FROM json_each(${ids})) OR handle IN (SELECT handle FROM users WHERE id IN (SELECT value FROM json_each(${ids})))) AND used_at IS NULL AND revoked_at IS NULL`,
  ];
}
const endAccount = (ctx: Ctx, userId: string): (Statement | Guard)[] => [...endAccounts(ctx, [userId]), lastOwner()];

function endPerson(ctx: Ctx, staffId: string, userId: string | null): (Statement | Guard)[] {
  return [
    sql`UPDATE staff SET status = 'ended', ended_at = ${ctx.now}, profile_state = 'draft', version = version + 1 WHERE id = ${staffId}`,
    sql`UPDATE assignments SET active = 0 WHERE resource_id = ${staffId}`,
    sql`UPDATE invites SET revoked_at = ${ctx.now} WHERE staff_id = ${staffId} AND used_at IS NULL AND revoked_at IS NULL`,
    ...(userId ? endAccount(ctx, userId) : []),
    bumpSchedule(),
  ];
}

// People whose last day has passed lose access without anyone having to remember.
every('staff-leaving', true, async (ctx) => {
  const rows = await ctx.db.all<{ id: string; user_id: string | null; last_day: string; zone: string }>(sql`
    SELECT s.id, s.user_id, s.last_day, (SELECT b.time_zone FROM assignments a JOIN branches b ON b.id = a.branch_id WHERE a.resource_id = s.id LIMIT 1) AS zone
    FROM staff s WHERE s.last_day IS NOT NULL AND s.status = 'active' AND s.last_day <= ${new Date((ctx.now + 14 * 3600) * 1000).toISOString().slice(0, 10)} ORDER BY s.last_day LIMIT 5`);
  for (const r of rows) {
    // One record that cannot be closed must not keep the others from losing access.
    try {
      if (toLocal(ctx.now, r.zone).date <= r.last_day) continue;
      await ctx.db.write([
        guard('stale_version', sql`(SELECT last_day FROM staff WHERE id = ${r.id} AND status = 'active') = ${r.last_day}`),
        ...endPerson(ctx, r.id, r.user_id),
        ...auditStatements(ctx, [{ action: 'staff.ended', target: r.id }]),
      ]);
    } catch (error) {
      log('error', 'staff_not_ended', { staffId: r.id, requestId: ctx.requestId, reason: databaseCode(error) ?? (error instanceof Error ? error.name : 'unknown') });
    }
  }
});

// Tell the client that someone else will look after them, and the team who has the visit now. Clients without an account are contacted by the desk.
onEvent('visit.staff_changed', async (ctx, event) => {
  const visitId = String(event.payload.visitId);
  const v = await ctx.db.one<VisitRow & { user_id: string | null }>(sql`SELECT v.*, c.user_id FROM visits v LEFT JOIN clients c ON c.id = v.client_id WHERE v.id = ${visitId}`);
  if (v?.state !== 'confirmed') return { suppress: 'not_current' };
  const team = await tellHands(ctx, event, v, null);
  if (!v.client_id) return { write: team };
  const to = v.user_id ? ({ audience: 'client', clientId: v.client_id, userId: v.user_id } as const) : ({ audience: 'desk', clientId: v.client_id } as const);
  return {
    write: [notice(ctx, to, { kind: v.user_id ? 'staff_changed' : 'staff_changed_desk', key: event.id, branchId: event.branchId, visitId, params: { code: v.code } }), ...team],
  };
});

/** Qualified people who could do the work of one person in a visit, at the same time and with everything else unchanged. */
async function whoCould(ctx: Ctx, snap: Snapshot, items: readonly ItemRow[], staffId: string, start: number, transition: number): Promise<string[]> {
  const mine = items.filter((i) => i.staff_id === staffId);
  const priced = await agreedItems(ctx, items);
  const able = (snap.skills.get(mine[0]?.service_id ?? '') ?? []).filter((s) => s !== staffId && mine.every((i) => snap.skills.get(i.service_id)?.includes(s)));
  return able.filter((s) => {
    const wanted = priced.map((p, n) => ({ ...p, selection: { ...p.selection, staffId: items[n]?.staff_id === staffId ? s : (items[n]?.staff_id ?? null) } }));
    return place(plans(wanted, snap), snap.resources, start, transition) !== null;
  });
}

/** How many visits of one person are looked at together. */
const TOGETHER = 12;

export function lifecycleRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/team/:id/leaving',
    tag: 'team',
    summary: 'Set a last working day, or end access now. Later visits move to the reassignment list',
    access: 'staff',
    params: oneParam,
    body: () => obj({ lastDay: localDate, now: z.boolean().default(false) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'staff.manage', params.branchId);
      if (!isLocalDate(body.lastDay)) throw invalid('invalid_date');
      const [b, p] = await Promise.all([getBranch(ctx, params.branchId), getPerson(ctx, params.branchId, params.id)]);
      if (p.user_id === actor.userId) throw conflict('needs_other_person');
      mayEnd(ctx, json<Grant[]>(p.grants, []), json<string[]>(p.outlets, []));
      if (p.status !== 'active') throw conflict('already_ended');
      const today = toLocal(ctx.now, b.time_zone).date;
      const now = body.now || body.lastDay < today;
      const from = now ? ctx.now : dayBounds(body.lastDay, b.time_zone).end;
      const affected = await affectedVisits(ctx, { branchId: null, resourceId: p.id, from, to: FAR });
      const source = newId('lvg');
      return {
        body: { ended: now, affected },
        write: [
          guard('already_ended', sql`(SELECT status FROM staff WHERE id = ${p.id}) = 'active'`),
          // Changing the date starts over from the new one.
          sql`UPDATE blocks SET released_at = ${ctx.now} WHERE resource_id = ${p.id} AND source LIKE 'leaving:%' AND released_at IS NULL`,
          settle(ctx, 'date_changed', sql`resource_id = ${p.id} AND reason = 'staff_ended'`),
          sql`UPDATE staff SET last_day = ${body.lastDay}, version = version + 1 WHERE id = ${p.id}`,
          insert('blocks', {
            id: newId('blk'),
            branch_id: b.id,
            resource_id: p.id,
            kind: 'manual',
            starts: from,
            ends: FAR,
            reason: body.lastDay,
            source: `leaving:${source}`,
            created_by: actor.userId,
          }),
          flagResource({ resourceId: p.id, from, to: FAR, reason: 'staff_ended', source }),
          ...(now ? endPerson(ctx, p.id, p.user_id) : [bumpSchedule()]),
        ],
        audit: { action: now ? 'staff.ended' : 'staff.leaving', target: p.id, branchId: b.id, detail: { lastDay: body.lastDay, affected: affected.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/staying',
    tag: 'team',
    summary: 'Undo a planned last day, or welcome someone back. A returning person gets their roles set again',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'staff.manage', params.branchId);
      const p = await getPerson(ctx, params.branchId, params.id);
      mayEnd(ctx, json<Grant[]>(p.grants, []), json<string[]>(p.outlets, []));
      if (p.status === 'active' && !p.last_day) throw conflict('not_leaving');
      const back = p.status === 'ended';
      return {
        body: { returned: back },
        write: [
          sql`UPDATE blocks SET released_at = ${ctx.now} WHERE resource_id = ${p.id} AND source LIKE 'leaving:%' AND released_at IS NULL`,
          settle(ctx, 'staying', sql`resource_id = ${p.id} AND reason = 'staff_ended'`),
          sql`UPDATE staff SET status = 'active', ended_at = NULL, last_day = NULL, version = version + 1 WHERE id = ${p.id}`,
          ...(back
            ? [
                sql`UPDATE assignments SET active = 1 WHERE resource_id = ${p.id} AND branch_id = ${params.branchId}`,
                ...(p.user_id ? [sql`DELETE FROM grants WHERE user_id = ${p.user_id}`, sql`UPDATE users SET status = 'active' WHERE id = ${p.user_id}`] : []),
              ]
            : []),
          bumpSchedule(),
        ],
        audit: { action: back ? 'staff.returned' : 'staff.staying', target: p.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/access/users/:id/end',
    tag: 'access',
    summary: 'Close the account of someone who is not on the team list',
    access: 'staff',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'access.manage', null);
      if (params.id === actor.userId) throw conflict('needs_other_person');
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM users WHERE id = ${params.id} AND kind = 'staff' AND status = 'active')`),
          guard('on_team_list', sql`NOT EXISTS (SELECT 1 FROM staff WHERE user_id = ${params.id} AND status = 'active')`),
          ...endAccount(ctx, params.id),
        ],
        audit: { action: 'access.ended', target: params.id },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/team-accounts',
    tag: 'team',
    summary: 'Accounts working in this outlet that are not on the team list yet',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'staff.manage', params.branchId);
      return {
        accounts: await ctx.db.all(sql`SELECT DISTINCT u.id, u.name FROM users u JOIN grants g ON g.user_id = u.id
          WHERE u.kind = 'staff' AND u.status = 'active' AND g.branch_id = ${params.branchId} AND NOT EXISTS (SELECT 1 FROM staff s WHERE s.user_id = u.id) ORDER BY u.name LIMIT 100`),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team-accounts/:id',
    tag: 'team',
    summary: 'Put an existing account on the team list, so it can clock in, ask for leave and be rostered',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'staff.manage', params.branchId);
      const u = await ctx.db.one<{ name: string }>(
        sql`SELECT u.name FROM users u WHERE u.id = ${params.id} AND u.kind = 'staff' AND u.status = 'active' AND EXISTS (SELECT 1 FROM grants WHERE user_id = u.id AND branch_id = ${params.branchId})`,
      );
      if (!u) throw notFound();
      const staffId = newId('st');
      const base = u.name
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      return {
        status: 201,
        body: { id: staffId },
        write: [
          guard('already_linked', sql`NOT EXISTS (SELECT 1 FROM staff WHERE user_id = ${params.id})`),
          insert('resources', { id: staffId, kind: 'person', name: u.name }),
          insert('assignments', { branch_id: params.branchId, resource_id: staffId }),
          insert('staff', { id: staffId, user_id: params.id, name: u.name, slug: [base, staffId.slice(-6)].filter(Boolean).join('-') }),
          bumpSchedule(),
        ],
        audit: { action: 'staff.create', target: staffId, branchId: params.branchId },
      };
    },
  });

  // ---- Visits that need another person ----
  read(app, {
    path: '/v1/branches/:branchId/reassign',
    tag: 'team',
    summary: 'Visits whose practitioner left, is away, is off the roster or is no longer qualified',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.write', params.branchId);
      const visits = await ctx.db.all(sql`
        SELECT v.id, v.code, v.state, v.starts, v.ends, v.version, c.name AS client, MIN(n.reason) AS reason, r.id AS staffId, r.name AS staff,
          (SELECT json_group_array(json_object('id', i.title_id, 'en', i.title_en)) FROM visit_items i WHERE i.visit_id = v.id AND i.staff_id = r.id) AS titles
        FROM interventions n JOIN visits v ON v.id = n.visit_id JOIN resources r ON r.id = n.resource_id AND r.kind = 'person' LEFT JOIN clients c ON c.id = v.client_id
        WHERE n.branch_id = ${params.branchId} AND n.state = 'open' AND v.state IN ('confirmed','arrived','in_service') AND v.ends > ${ctx.now}
        GROUP BY v.id, r.id ORDER BY v.starts LIMIT 100`);
      return { visits: (visits as { titles: string }[]).map((v) => ({ ...v, titles: json(v.titles, []) })) };
    },
  });

  const which = lazy(() => z.object({ branchId: id, visitId: id, staffId: id }));
  read(app, {
    path: '/v1/branches/:branchId/reassign/:visitId/:staffId',
    tag: 'team',
    summary: 'Qualified people who are free at the same time',
    access: 'staff',
    params: which,
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.visitId, params.branchId);
      const [b, items] = await Promise.all([getBranch(ctx, v.branch_id), getItems(ctx, v.id)]);
      const mine = items.filter((i) => i.staff_id === params.staffId);
      if (mine.length === 0 || v.state !== 'confirmed') return { people: [] };
      const date = toLocal(v.starts, b.time_zone).date;
      const snap = await loadSnapshot(ctx, b, date, date, { ignoreVisits: [v.id] });
      const free = await whoCould(ctx, snap, items, params.staffId, v.starts, b.transition_minutes);
      return {
        people: free.length
          ? await ctx.db.all(sql`SELECT id, name FROM staff WHERE status = 'active' AND id IN (SELECT value FROM json_each(${JSON.stringify(free)})) ORDER BY name`)
          : [],
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/reassign-day/:id',
    tag: 'team',
    summary: 'All visits of one person on a day that need someone else, who is free for each, and a proposal that spreads them. Nothing is changed',
    access: 'staff',
    params: oneParam,
    query: () => z.object({ date: localDate }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'visits.write', params.branchId);
      if (!isLocalDate(query.date)) throw invalid('invalid_date');
      const b = await getBranch(ctx, params.branchId);
      const { start, end } = dayBounds(query.date, b.time_zone);
      const found = await ctx.db.all<{ id: string; starts: number; ends: number; version: number; client: string | null }>(sql`
        SELECT v.id, v.starts, v.ends, v.version, c.name AS client FROM visits v LEFT JOIN clients c ON c.id = v.client_id
        WHERE v.branch_id = ${b.id} AND v.state = 'confirmed' AND v.starts >= ${start} AND v.starts < ${end} AND v.ends > ${ctx.now}
          AND EXISTS (SELECT 1 FROM interventions n WHERE n.visit_id = v.id AND n.resource_id = ${params.id} AND n.state = 'open')
          AND EXISTS (SELECT 1 FROM visit_items i WHERE i.visit_id = v.id AND i.staff_id = ${params.id})
        ORDER BY v.starts, v.id LIMIT ${TOGETHER + 1}`);
      const { rows: visits, more } = cut(found, TOGETHER);
      if (!visits.length) return { visits: [], more };
      const ids = visits.map((v) => v.id);
      const [items, snap] = await Promise.all([
        ctx.db.all<ItemRow & { visit_id: string }>(
          sql`SELECT i.*, s.name AS staff_name FROM visit_items i LEFT JOIN staff s ON s.id = i.staff_id WHERE i.visit_id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) ORDER BY i.visit_id, i.seq`,
        ),
        // Their rooms and chairs stay theirs, so these visits do not stand in each other's way.
        loadSnapshot(ctx, b, query.date, query.date, { ignoreVisits: ids }),
      ]);
      const of = (visitId: string) => items.filter((i) => i.visit_id === visitId);
      const free = await Promise.all(visits.map((v) => whoCould(ctx, snap, of(v.id), params.id, v.starts, b.transition_minutes)));
      const names = await ctx.db.all<{ id: string; name: string }>(
        sql`SELECT id, name FROM staff WHERE status = 'active' AND id IN (SELECT value FROM json_each(${JSON.stringify([...new Set(free.flat())])})) ORDER BY name`,
      );
      const gap = b.transition_minutes * 60;
      const given: { to: string; starts: number; ends: number }[] = [];
      // The visit with the fewest people to choose from is decided first. Whoever has got least so far takes it.
      const order = visits.map((_, n) => n).sort((x, y) => (free[x]?.length ?? 0) - (free[y]?.length ?? 0) || x - y);
      const proposal = new Map<string, string>();
      for (const n of order) {
        const v = visits[n];
        if (!v) continue;
        const load = (s: string) => given.filter((g) => g.to === s).length;
        const [to] = (free[n] ?? [])
          .filter((s) => names.some((x) => x.id === s) && !given.some((g) => g.to === s && g.starts < v.ends + gap && v.starts < g.ends + gap))
          .sort((x, y) => load(x) - load(y));
        if (!to) continue;
        given.push({ to, starts: v.starts, ends: v.ends });
        proposal.set(v.id, to);
      }
      return {
        visits: visits.map((v, n) => ({
          ...v,
          titles: of(v.id)
            .filter((i) => i.staff_id === params.id)
            .map((i) => ({ id: i.title_id, en: i.title_en })),
          people: names.filter((x) => free[n]?.includes(x.id)),
          proposal: proposal.get(v.id) ?? null,
        })),
        more,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/reassign/:visitId/:staffId',
    tag: 'team',
    summary: 'Give the visit to someone else at the same time and let the client know',
    access: 'staff',
    params: which,
    body: () => obj({ toStaffId: id, version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.visitId, params.branchId);
      const items = await getItems(ctx, v.id);
      if (!items.some((i) => i.staff_id === params.staffId)) throw notFound();
      const move = await moveVisit(ctx, v, {
        start: v.starts,
        version: body.version,
        ignoreLead: true,
        reason: 'reassigned',
        staffIds: items.map((i) => (i.staff_id === params.staffId ? body.toStaffId : i.staff_id)),
      });
      return {
        body: { version: v.version + 1 },
        write: move.write,
        // The time is unchanged, so this is not announced as a move.
        events: move.events.map((e) => ({ ...e, topic: 'visit.staff_changed', dedupe: `visit.staff_changed:${v.id}:${v.version + 1}` })),
        replan: true,
        audit: { action: 'visit.reassign', target: v.id, branchId: v.branch_id, detail: { from: params.staffId, to: body.toStaffId } },
      };
    },
  });
}
