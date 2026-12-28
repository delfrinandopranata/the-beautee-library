import { dayBounds, daysBetween, isLocalDate, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, localDate, obj, read, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice, settled, tellManagers } from '../notices.ts';
import { affectedVisits, bumpSchedule } from '../scheduling-writes.ts';
import { selfStaff } from './attendance.ts';
import { datesBetween, flagResource, loadRosters, settle } from './cover.ts';
import { entriesOn, plannedMinutes } from './hours.ts';
import { branchParam, oneParam } from './products.ts';

interface LeaveRow {
  id: string;
  staff_id: string;
  date_from: string;
  date_to: string;
  state: 'requested' | 'approved' | 'declined' | 'cancelled';
  kind: string;
  days: number;
  days_next: number;
  block_id: string | null;
  user_id: string | null;
}

const find = (branchId: string, leaveId: string) =>
  sql`SELECT l.id, l.staff_id, l.date_from, l.date_to, l.state, l.kind, l.days, l.days_next, l.block_id, s.user_id FROM leave_requests l JOIN staff s ON s.id = l.staff_id WHERE l.id = ${leaveId} AND l.branch_id = ${branchId}`;

/** The request as managers see it in their notices, until it is answered or withdrawn. */
const asked = (leaveId: string) => `absence:${leaveId}:asked`;

/** Working days in a span. Days off in the roster cost no leave. Without a roster every day counts. */
async function workingDays(ctx: Ctx, staffId: string, from: string, to: string): Promise<{ days: number; daysNext: number }> {
  if (!isLocalDate(from) || !isLocalDate(to)) throw invalid('invalid_date');
  if (from > to) throw invalid('date_order');
  if (daysBetween(from, to) > 180) throw invalid('period_too_long');
  const r = await loadRosters(ctx, [staffId], from, to);
  const dates = datesBetween(from, to);
  const rostered = r.rules.length + r.exceptions.length > 0;
  const counted = rostered ? dates.filter((d) => [...r.zones.keys()].some((o) => plannedMinutes(entriesOn(r.rules, r.exceptions, staffId, o, d).rows) > 0)) : dates;
  // Leave across New Year takes each day from the year it falls in. It is never longer than 181 days, so two years at most.
  return { days: counted.length, daysNext: counted.filter((d) => d.slice(0, 4) !== from.slice(0, 4)).length };
}

const noOverlap = (staffId: string, from: string, to: string) =>
  guard(
    'leave_overlap',
    sql`NOT EXISTS (SELECT 1 FROM leave_requests WHERE staff_id = ${staffId} AND state IN ('requested','approved') AND date_from <= ${to} AND date_to >= ${from})`,
  );

/** Close the calendar for someone who is away, and put their visits on the list to decide. */
function closeCalendar(ctx: Ctx, l: { id: string; staffId: string; branchId: string; from: number; to: number; by: string }): { blockId: string; write: (Statement | Guard)[] } {
  const blockId = newId('blk');
  return {
    blockId,
    write: [
      insert('blocks', {
        id: blockId,
        branch_id: l.branchId,
        resource_id: l.staffId,
        kind: 'leave',
        starts: l.from,
        ends: l.to,
        // The type of leave stays in the request. The calendar only shows that someone is away.
        reason: 'leave',
        source: `leave:${l.id}`,
        created_by: l.by,
      }),
      flagResource({ resourceId: l.staffId, from: Math.max(l.from, ctx.now), to: l.to, reason: 'leave', source: blockId }),
      bumpSchedule(),
    ],
  };
}

export function leaveRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/leave',
    tag: 'time',
    summary: 'Ask for time off. Only the broad type is stored, never a medical reason',
    access: 'staff',
    params: branchParam,
    body: () => obj({ kind: z.enum(['annual', 'sick', 'unpaid', 'other']), from: localDate, to: localDate }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.own', params.branchId);
      const staffId = selfStaff(actor);
      const { days, daysNext } = await workingDays(ctx, staffId, body.from, body.to);
      const b = await getBranch(ctx, params.branchId);
      if (body.kind !== 'sick' && body.from < toLocal(ctx.now, b.time_zone).date) throw invalid('date_past');
      const leaveId = newId('lve');
      return {
        status: 201,
        body: { id: leaveId, days },
        write: [
          noOverlap(staffId, body.from, body.to),
          insert('leave_requests', {
            id: leaveId,
            staff_id: staffId,
            branch_id: b.id,
            date_from: body.from,
            date_to: body.to,
            kind: body.kind,
            days,
            days_next: daysNext,
            created_at: ctx.now,
          }),
          ...(await tellManagers(ctx, { kind: 'absence_asked', key: asked(leaveId), branchId: b.id, params: { staffId, from: body.from, to: body.to } }, actor.userId)),
        ],
        audit: { action: 'leave.request', target: leaveId, branchId: b.id, detail: { from: body.from, to: body.to, days } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/absences',
    tag: 'time',
    summary: 'Record that someone else is away, for example when they call in sick. It counts as approved leave at once and lists affected visits',
    access: 'staff',
    params: branchParam,
    body: () => obj({ staffId: id, kind: z.enum(['annual', 'sick', 'unpaid', 'other']), from: localDate, to: localDate }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      if (body.staffId === actor.staffId) throw conflict('needs_other_person');
      const [b, who, { days, daysNext }] = await Promise.all([
        getBranch(ctx, params.branchId),
        ctx.db.one<{ user_id: string | null }>(
          sql`SELECT s.user_id FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.active = 1 WHERE s.id = ${body.staffId} AND s.status = 'active' AND a.branch_id = ${params.branchId}`,
        ),
        workingDays(ctx, body.staffId, body.from, body.to),
      ]);
      if (!who) throw notFound();
      if (body.kind !== 'sick' && body.from < toLocal(ctx.now, b.time_zone).date) throw invalid('date_past');
      const from = dayBounds(body.from, b.time_zone).start;
      const to = dayBounds(body.to, b.time_zone).end;
      const affected = await affectedVisits(ctx, { branchId: null, resourceId: body.staffId, from, to });
      const leaveId = newId('lve');
      const closed = closeCalendar(ctx, { id: leaveId, staffId: body.staffId, branchId: b.id, from, to, by: actor.userId });
      return {
        status: 201,
        body: { id: leaveId, days, affected },
        write: [
          noOverlap(body.staffId, body.from, body.to),
          ...closed.write,
          insert('leave_requests', {
            id: leaveId,
            staff_id: body.staffId,
            branch_id: b.id,
            date_from: body.from,
            date_to: body.to,
            kind: body.kind,
            state: 'approved',
            block_id: closed.blockId,
            decided_by: actor.userId,
            decided_at: ctx.now,
            days,
            days_next: daysNext,
            created_at: ctx.now,
          }),
          ...(who.user_id
            ? [
                notice(
                  ctx,
                  { audience: 'staff', userId: who.user_id },
                  { kind: 'leave_recorded', key: `leave:${leaveId}`, branchId: b.id, params: { from: body.from, to: body.to } },
                ),
              ]
            : []),
        ],
        audit: { action: 'leave.record', target: leaveId, branchId: b.id, detail: { from: body.from, to: body.to, days, affected: affected.length } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/leave/:id/affected',
    tag: 'time',
    summary: 'What to weigh before answering: visits that would need a decision, who else is away on those days and the leave days that are left',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      need(ctx, 'time.manage', params.branchId);
      const [b, l] = await Promise.all([getBranch(ctx, params.branchId), ctx.db.one<LeaveRow>(find(params.branchId, params.id))]);
      if (!l) throw notFound();
      const year = Number(l.date_from.slice(0, 4));
      const [visits, away, days] = await Promise.all([
        affectedVisits(ctx, {
          branchId: null,
          resourceId: l.staff_id,
          from: dayBounds(l.date_from, b.time_zone).start,
          to: dayBounds(l.date_to, b.time_zone).end,
        }),
        ctx.db.all(sql`SELECT o.id, s.name, o.date_from AS dateFrom, o.date_to AS dateTo, o.state FROM assignments a JOIN staff s ON s.id = a.resource_id AND s.status = 'active'
          JOIN leave_requests o ON o.staff_id = s.id AND o.state IN ('requested','approved') AND o.date_from <= ${l.date_to} AND o.date_to >= ${l.date_from}
          WHERE a.branch_id = ${b.id} AND a.active = 1 AND s.id <> ${l.staff_id} ORDER BY o.state, o.date_from, s.name LIMIT 20`),
        ctx.db.one<{ allowance: number | null; taken: number }>(sql`SELECT (SELECT days FROM leave_allowances WHERE staff_id = ${l.staff_id} AND year = ${year}) AS allowance,
          (SELECT COALESCE(SUM(CASE WHEN date_from >= ${`${year}-01-01`} THEN days - days_next ELSE days_next END), 0) FROM leave_requests
            WHERE staff_id = ${l.staff_id} AND kind = 'annual' AND state = 'approved' AND id <> ${l.id} AND date_from <= ${`${year}-12-31`} AND date_to >= ${`${year}-01-01`}) AS taken`),
      ]);
      const allowance = days?.allowance ?? null;
      return {
        visits,
        away,
        // Only annual leave comes out of the days for the year. Days after New Year count for the next one.
        balance: l.kind === 'annual' ? { year, allowance, left: allowance === null ? null : allowance - (days?.taken ?? 0) - (l.days - l.days_next) } : null,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/leave/:id/decide',
    tag: 'time',
    summary: 'Approve or decline leave of someone else. Approval closes the calendar and lists affected visits',
    access: 'staff',
    params: oneParam,
    body: () => obj({ approve: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      const [b, l] = await Promise.all([getBranch(ctx, params.branchId), ctx.db.one<LeaveRow>(find(params.branchId, params.id))]);
      if (!l) throw notFound();
      if (l.staff_id === actor.staffId) throw conflict('needs_other_person');
      const from = dayBounds(l.date_from, b.time_zone).start;
      const to = dayBounds(l.date_to, b.time_zone).end;
      const affected = body.approve ? await affectedVisits(ctx, { branchId: null, resourceId: l.staff_id, from, to }) : [];
      const closed = closeCalendar(ctx, { id: l.id, staffId: l.staff_id, branchId: b.id, from, to, by: actor.userId });
      return {
        body: { affected },
        write: [
          guard('already_decided', sql`(SELECT state FROM leave_requests WHERE id = ${l.id}) = 'requested'`),
          ...(body.approve ? closed.write : []),
          sql`UPDATE leave_requests SET state = ${body.approve ? 'approved' : 'declined'}, block_id = ${body.approve ? closed.blockId : null}, decided_by = ${actor.userId}, decided_at = ${ctx.now} WHERE id = ${l.id}`,
          settled(ctx, asked(l.id)),
          ...(l.user_id
            ? [
                notice(
                  ctx,
                  { audience: 'staff', userId: l.user_id },
                  { kind: body.approve ? 'leave_approved' : 'leave_declined', key: `leave:${l.id}`, branchId: b.id, params: { from: l.date_from, to: l.date_to } },
                ),
              ]
            : []),
        ],
        audit: { action: body.approve ? 'leave.approve' : 'leave.decline', target: l.id, branchId: b.id, detail: { affected: affected.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/leave/:id/cancel',
    tag: 'time',
    summary: 'Withdraw a request, or cancel approved leave before it starts. The calendar opens again',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      const manager = can(ctx, 'time.manage', params.branchId);
      const actor = manager ? need(ctx, 'time.manage', params.branchId) : need(ctx, 'time.own', params.branchId);
      const [b, l] = await Promise.all([getBranch(ctx, params.branchId), ctx.db.one<LeaveRow>(find(params.branchId, params.id))]);
      if (!l || (!manager && l.staff_id !== actor.staffId)) throw notFound();
      const own = l.staff_id === actor.staffId;
      const dates = { from: l.date_from, to: l.date_to };
      // Days already taken are given back by someone else, whatever the person's own role.
      if ((!manager || own) && l.state === 'approved' && l.date_from <= toLocal(ctx.now, b.time_zone).date) throw forbidden();
      return {
        body: { ok: true },
        write: [
          // The state read above decides what has to be undone, so an answer given in the meantime stops this.
          guard('already_decided', sql`${l.state} IN ('requested','approved') AND (SELECT state FROM leave_requests WHERE id = ${l.id}) = ${l.state}`),
          sql`UPDATE leave_requests SET state = 'cancelled' WHERE id = ${l.id}`,
          ...(l.block_id
            ? [
                sql`UPDATE blocks SET released_at = ${ctx.now} WHERE id = ${l.block_id} AND released_at IS NULL`,
                settle(ctx, 'leave_cancelled', sql`source = ${l.block_id}`),
                bumpSchedule(),
              ]
            : []),
          settled(ctx, asked(l.id)),
          // Managers planned around approved leave. A request that is withdrawn before an answer changes nothing for them.
          ...(own && l.state === 'approved'
            ? await tellManagers(ctx, { kind: 'absence_withdrawn', key: `absence:${l.id}:withdrawn`, branchId: b.id, params: { staffId: l.staff_id, ...dates } }, actor.userId)
            : []),
          ...(!own && l.user_id
            ? [notice(ctx, { audience: 'staff', userId: l.user_id }, { kind: 'leave_cancelled', key: `leave:${l.id}:cancelled`, branchId: b.id, params: dates })]
            : []),
        ],
        audit: { action: 'leave.cancel', target: l.id, branchId: b.id },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/leave-days',
    method: 'put',
    tag: 'time',
    summary: 'Set the paid leave days of one person for a year',
    access: 'staff',
    params: oneParam,
    body: () => obj({ year: z.number().int().min(2020).max(2100), days: z.number().int().min(0).max(366) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'time.manage', params.branchId);
      if (params.id === actor.staffId) throw conflict('needs_other_person');
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${params.branchId} WHERE s.id = ${params.id})`),
          sql`INSERT INTO leave_allowances (staff_id, year, days, set_by) VALUES (${params.id}, ${body.year}, ${body.days}, ${actor.userId}) ON CONFLICT DO UPDATE SET days = excluded.days, set_by = excluded.set_by`,
        ],
        audit: { action: 'leave.allowance', target: params.id, branchId: params.branchId, detail: body },
      };
    },
  });
}
