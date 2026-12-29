import { addDays, isLocalDate, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { type App, localDate, obj, read, text, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice, settled, tellApprovers } from '../notices.ts';
import { selfStaff } from './attendance.ts';
import { loadRosters, type Rosters } from './cover.ts';
import { entriesOn } from './hours.ts';
import { branchParam, oneParam } from './products.ts';
import { tradeHours } from './roster.ts';
import { hoursOf } from './roster-news.ts';

/** Nobody plans a swap further ahead than this. */
const AHEAD_DAYS = 60;
/** More shifts than this without cover are a matter for the roster itself. */
const MOST = 50;

interface CoverRow {
  id: string;
  staffId: string;
  name: string;
  userId: string | null;
  date: string;
  note: string;
  state: 'open' | 'offered' | 'approved' | 'declined' | 'withdrawn';
  takerId: string | null;
  taker: string | null;
  takerUserId: string | null;
}
const FIELDS = `c.id, c.staff_id AS staffId, s.name, s.user_id AS userId, c.date, c.note, c.state, c.taker_id AS takerId, t.name AS taker, t.user_id AS takerUserId
  FROM shift_covers c JOIN staff s ON s.id = c.staff_id LEFT JOIN staff t ON t.id = c.taker_id`;

const asked = (id: string) => `cover:${id}:asked`;
const waits = (id: string) => `cover:${id}:waits`;

/** Whether someone has nothing planned on a date, in any outlet, is not on leave and still works here. */
interface Colleague {
  id: string;
  lastDay: string | null;
  away: number;
}
const isFree = (r: Rosters, p: Colleague, date: string) =>
  !p.away && !(p.lastDay && p.lastDay < date) && [...r.zones.keys()].every((outlet) => entriesOn(r.rules, r.exceptions, p.id, outlet, date).rows.every((e) => e.kind === 'off'));

const works = (r: Rosters, staffId: string, branchId: string, date: string) => entriesOn(r.rules, r.exceptions, staffId, branchId, date).rows.some((e) => e.kind === 'work');

/** The colleagues of an outlet who could take a shift on a date. Whoever is asked for one person passes their id. */
async function freeOn(ctx: Ctx, branchId: string, date: string, except: string, only: string | null = null) {
  const people = await ctx.db.all<Colleague & { userId: string | null }>(
    sql`SELECT s.id, s.last_day AS lastDay, CASE WHEN u.status = 'active' THEN u.id END AS userId,
        EXISTS (SELECT 1 FROM leave_requests l WHERE l.staff_id = s.id AND l.state = 'approved' AND l.date_from <= ${date} AND l.date_to >= ${date}) AS away
      FROM assignments a JOIN staff s ON s.id = a.resource_id AND s.status = 'active' LEFT JOIN users u ON u.id = s.user_id
      WHERE a.branch_id = ${branchId} AND a.active = 1 AND s.id <> ${except} AND (${only} IS NULL OR s.id = ${only}) ORDER BY s.name, s.id LIMIT 80`,
  );
  const rosters = await loadRosters(
    ctx,
    people.map((p) => p.id),
    date,
    date,
  );
  return people.filter((p) => isFree(rosters, p, date));
}

onEvent('cover.asked', async (ctx, event) => {
  const c = await ctx.db.one<CoverRow & { branchId: string }>({
    sql: `SELECT c.branch_id AS branchId, ${FIELDS} WHERE c.id = ? AND c.state = 'open'`,
    args: [String(event.payload.coverId)],
  });
  if (!c) return { suppress: 'answered' };
  const free = await freeOn(ctx, c.branchId, c.date, c.staffId);
  return {
    write: free.flatMap((p) =>
      p.userId
        ? [
            notice(
              ctx,
              { audience: 'staff', userId: p.userId },
              { kind: 'cover_asked', key: `${asked(c.id)}:${p.userId}`, branchId: c.branchId, params: { staffId: c.staffId, from: c.date, to: c.date } },
            ),
          ]
        : [],
    ),
  };
});

export function shiftCoverRoutes(app: App): void {
  const find = (ctx: Ctx, branchId: string, id: string) => ctx.db.one<CoverRow>({ sql: `SELECT ${FIELDS} WHERE c.id = ? AND c.branch_id = ?`, args: [id, branchId] });
  /** Nobody else answered since this was read. */
  const still = (c: CoverRow) => guard('cover_answered', sql`EXISTS (SELECT 1 FROM shift_covers WHERE id = ${c.id} AND state = ${c.state} AND taker_id IS ${c.takerId})`);

  read(app, {
    path: '/v1/branches/:branchId/shift-covers',
    tag: 'time',
    summary: 'Shifts that need someone else: your own, those you could take and, for whoever plans the roster, all of them',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params: p }) => {
      const manages = can(ctx, 'roster.manage', p.branchId);
      if (!manages && !can(ctx, 'time.own', p.branchId)) throw forbidden();
      const me = need(ctx, 'branch.read', p.branchId).staffId;
      const today = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date;
      const rows = await ctx.db.all<CoverRow>({
        sql: `SELECT ${FIELDS} WHERE c.branch_id = ? AND c.state IN ('open','offered') AND c.date >= ? ORDER BY c.date, c.created_at, c.id LIMIT ${MOST}`,
        args: [p.branchId, today],
      });
      const last = rows.at(-1)?.date;
      if (!last) return { covers: [] };
      const [self, away] = me
        ? ((await ctx.db.many([
            sql`SELECT s.last_day AS lastDay FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.branch_id = ${p.branchId} AND a.active = 1 WHERE s.id = ${me} AND s.status = 'active'`,
            sql`SELECT date_from AS dateFrom, date_to AS dateTo FROM leave_requests WHERE staff_id = ${me} AND state = 'approved' AND date_to >= ${today} AND date_from <= ${last}`,
          ])) as [{ lastDay: string | null }[], { dateFrom: string; dateTo: string }[]])
        : [[], []];
      const r = await loadRosters(ctx, [...new Set([...rows.map((c) => c.staffId), ...(me ? [me] : [])])], today, last);
      const own = self[0];
      return {
        covers: rows.flatMap((c) => {
          const mine = c.staffId === me;
          const offered = me !== null && c.takerId === me;
          const takes =
            c.state === 'open' &&
            !mine &&
            me !== null &&
            own !== undefined &&
            works(r, c.staffId, p.branchId, c.date) &&
            isFree(r, { id: me, lastDay: own.lastDay, away: Number(away.some((a) => a.dateFrom <= c.date && c.date <= a.dateTo)) }, c.date);
          if (!(mine || offered || takes || manages)) return [];
          const entries = entriesOn(r.rules, r.exceptions, c.staffId, p.branchId, c.date).rows.filter((e) => e.kind !== 'off');
          return [
            {
              id: c.id,
              date: c.date,
              name: c.name,
              note: c.note,
              taker: c.taker,
              mine,
              offered,
              takes,
              entries: entries.map(({ kind, starts, ends }) => ({ kind, starts, ends })).sort((a, b) => a.starts - b.starts),
            },
          ];
        }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/shift-covers',
    tag: 'time',
    summary: 'Ask for someone to take over one of your shifts. Colleagues who are free that day are told',
    access: 'staff',
    params: branchParam,
    body: () => obj({ date: localDate, note: text(200) }),
    handler: async (ctx, { params: p, body }) => {
      const staffId = selfStaff(need(ctx, 'time.own', p.branchId));
      const today = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date;
      if (!isLocalDate(body.date) || body.date < today || body.date > addDays(today, AHEAD_DAYS)) throw invalid('invalid_date');
      const r = await loadRosters(ctx, [staffId], body.date, body.date);
      if (!works(r, staffId, p.branchId, body.date)) throw conflict('cover_no_shift');
      const id = newId('cov');
      return {
        status: 201,
        body: { id },
        write: [
          guard(
            'cover_asked',
            sql`NOT EXISTS (SELECT 1 FROM shift_covers WHERE branch_id = ${p.branchId} AND date = ${body.date} AND staff_id = ${staffId} AND state IN ('open','offered'))`,
          ),
          insert('shift_covers', { id, branch_id: p.branchId, staff_id: staffId, date: body.date, note: body.note.trim(), created_at: ctx.now }),
        ],
        events: [{ topic: 'cover.asked', branchId: p.branchId, payload: { coverId: id }, dedupe: `cover.asked:${id}` }],
        audit: { action: 'cover.ask', target: id, branchId: p.branchId, detail: { date: body.date } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/shift-covers/:id/offer',
    tag: 'time',
    summary: 'Offer to take over the shift of a colleague. The hours move once a manager agrees',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const me = selfStaff(need(ctx, 'time.own', p.branchId));
      const c = await find(ctx, p.branchId, p.id);
      if (!c) throw notFound();
      if (c.staffId === me) throw forbidden();
      if (c.state !== 'open') throw conflict('cover_answered');
      const today = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date;
      if (c.date < today) throw invalid('date_past');
      const [free, r] = await Promise.all([freeOn(ctx, p.branchId, c.date, c.staffId, me), loadRosters(ctx, [c.staffId], c.date, c.date)]);
      if (free.length === 0) throw conflict('cover_not_free');
      if (!works(r, c.staffId, p.branchId, c.date)) throw conflict('cover_changed');
      return {
        body: { ok: true },
        write: [
          still(c),
          sql`UPDATE shift_covers SET state = 'offered', taker_id = ${me}, hours = ${hoursOf(r, c.staffId, p.branchId, c.date)} WHERE id = ${c.id}`,
          settled(ctx, asked(c.id)),
          ...(await tellApprovers(ctx, 'roster.manage', {
            kind: 'swap_waits',
            // Another offer for the same shift is news again.
            key: `${waits(c.id)}:${newId('nws')}`,
            branchId: p.branchId,
            params: { staffId: me, from: c.date, to: c.date },
          })),
        ],
        audit: { action: 'cover.offer', target: c.id, branchId: p.branchId, detail: { date: c.date } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/shift-covers/:id/withdraw',
    tag: 'time',
    summary: 'Whoever asked no longer needs cover, or whoever offered takes the offer back and the shift is open again',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const me = selfStaff(need(ctx, 'time.own', p.branchId));
      const c = await find(ctx, p.branchId, p.id);
      if (!c || (c.staffId !== me && c.takerId !== me)) throw notFound();
      if (c.state !== 'open' && c.state !== 'offered') throw conflict('cover_answered');
      const own = c.staffId === me;
      return {
        body: { ok: true },
        write: [
          still(c),
          own ? sql`UPDATE shift_covers SET state = 'withdrawn' WHERE id = ${c.id}` : sql`UPDATE shift_covers SET state = 'open', taker_id = NULL, hours = '' WHERE id = ${c.id}`,
          settled(ctx, asked(c.id)),
          settled(ctx, waits(c.id)),
        ],
        audit: { action: own ? 'cover.withdraw' : 'cover.take_back', target: c.id, branchId: p.branchId, detail: { date: c.date } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/shift-covers/:id/decide',
    tag: 'team',
    summary: 'Agree that a colleague takes over the shift, which moves the hours in the roster, or decline',
    access: 'staff',
    params: oneParam,
    body: () => obj({ approve: z.boolean() }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'roster.manage', p.branchId);
      const [b, c] = await Promise.all([getBranch(ctx, p.branchId), find(ctx, p.branchId, p.id)]);
      if (!c) throw notFound();
      if (c.state !== 'offered' && (body.approve || c.state !== 'open')) throw conflict('cover_answered');
      const trade =
        body.approve && c.takerId
          ? await tradeHours(ctx, b, {
              date: c.date,
              first: c.staffId,
              second: c.takerId,
              back: null,
              agreed: (await ctx.db.one<{ hours: string }>(sql`SELECT hours FROM shift_covers WHERE id = ${c.id}`))?.hours ?? '',
            })
          : { visits: [], write: [] };
      // Both hear of new hours from the roster itself.
      const refused = body.approve ? [] : [c.userId, c.takerUserId].filter((u): u is string => u !== null && u !== me.userId);
      return {
        body: { affected: trade.visits },
        write: [
          still(c),
          sql`UPDATE shift_covers SET state = ${body.approve ? 'approved' : 'declined'}, decided_by = ${me.userId}, decided_at = ${ctx.now} WHERE id = ${c.id}`,
          ...trade.write,
          settled(ctx, asked(c.id)),
          settled(ctx, waits(c.id)),
          ...refused.map((userId) =>
            notice(
              ctx,
              { audience: 'staff', userId },
              { kind: 'cover_declined', key: `cover:${c.id}:declined:${userId}`, branchId: b.id, params: { staffId: c.staffId, from: c.date, to: c.date } },
            ),
          ),
        ],
        audit: { action: body.approve ? 'cover.approve' : 'cover.decline', target: c.id, branchId: b.id, detail: { date: c.date, affected: trade.visits.length } },
      };
    },
  });
}
