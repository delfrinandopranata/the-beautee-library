import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { invalid, notFound } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { type App, localDate, obj, read, required, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice, settled } from '../notices.ts';
import { branchParam, oneParam } from './products.ts';

/** More than this and nobody reads any of them. */
const MOST = 10;
const LONGEST = 60;

interface NoteRow {
  id: string;
  body: string;
  until: string;
  at: number;
  by: string;
  byId: string;
  read: number;
}

/** Everyone with an account at an outlet. The owner belongs to every outlet. */
export const TEAM = `SELECT DISTINCT u.id, u.name FROM grants g CROSS JOIN users u ON u.id = g.user_id AND u.kind = 'staff' AND u.status = 'active' WHERE (g.branch_id = ? OR g.branch_id IS NULL)`;

/** Until the end of its last day at the outlet, or until someone takes it down. */
const current = (branchId: string, today: string) => sql`n.branch_id = ${branchId} AND n.removed_at IS NULL AND n.last_day >= ${today}`;
const todayAt = async (ctx: Ctx, branchId: string) => toLocal(ctx.now, (await getBranch(ctx, branchId)).time_zone).date;

onEvent('board.posted', async (ctx, event) => {
  const noteId = String(event.payload.noteId);
  const n = await ctx.db.one<{ branch_id: string; created_by: string }>(sql`SELECT branch_id, created_by FROM team_notes WHERE id = ${noteId} AND removed_at IS NULL`);
  if (!n) return { suppress: 'removed' };
  const people = await ctx.db.all<{ id: string }>({
    sql: `${TEAM} AND u.id <> ? AND NOT EXISTS (SELECT 1 FROM team_note_reads r WHERE r.note_id = ? AND r.user_id = u.id) ORDER BY u.id LIMIT 80`,
    args: [n.branch_id, n.created_by, noteId],
  });
  return { write: people.map((p) => notice(ctx, { audience: 'staff', userId: p.id }, { kind: 'board_new', key: `board:${noteId}:${p.id}`, branchId: n.branch_id })) };
});

export function boardRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/board',
    tag: 'team',
    summary: 'What the team should know now. Whoever manages the team also sees who has not read a note yet',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params: p }) => {
      const me = need(ctx, 'branch.read', p.branchId);
      const on = current(p.branchId, await todayAt(ctx, p.branchId));
      const notes = await ctx.db.all<NoteRow>({
        sql: `SELECT n.id, n.body, n.last_day AS until, n.created_at AS at, u.name AS by, n.created_by AS byId,
                EXISTS (SELECT 1 FROM team_note_reads r WHERE r.note_id = n.id AND r.user_id = ?) AS read
              FROM team_notes n JOIN users u ON u.id = n.created_by WHERE ${on.sql} ORDER BY n.created_at DESC, n.id DESC LIMIT ${MOST}`,
        args: [me.userId, ...on.args],
      });
      const manages = can(ctx, 'staff.manage', p.branchId) && notes.length > 0;
      const [team, reads] = manages
        ? ((await ctx.db.many([
            { sql: `${TEAM} AND g.role <> 'owner' ORDER BY u.name LIMIT 200`, args: [p.branchId] },
            sql`SELECT note_id AS noteId, user_id AS userId FROM team_note_reads WHERE note_id IN (SELECT value FROM json_each(${JSON.stringify(notes.map((n) => n.id))}))`,
          ])) as [{ id: string; name: string }[], { noteId: string; userId: string }[]])
        : [[], []];
      return {
        notes: notes.map(({ byId, read: seen, ...n }) => {
          const others = team.filter((x) => x.id !== byId);
          const waiting = others.filter((x) => !reads.some((r) => r.noteId === n.id && r.userId === x.id));
          return {
            ...n,
            mine: byId === me.userId,
            read: seen === 1 || byId === me.userId,
            /** Names of colleagues, for those who manage the team only. */
            readers: manages ? { read: others.length - waiting.length, of: others.length, waiting: waiting.map((x) => x.name) } : null,
          };
        }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/board',
    tag: 'team',
    summary: 'Put a note on the board of the outlet until the end of a day. Everyone with an account there is told',
    access: 'staff',
    params: branchParam,
    body: () => obj({ body: required(600), until: localDate }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'staff.manage', p.branchId);
      const today = await todayAt(ctx, p.branchId);
      if (body.until < today || body.until > addDays(today, LONGEST)) throw invalid('invalid_date');
      const id = newId('tnt');
      return {
        status: 201,
        body: { id },
        write: [
          guard('board_full', sql`(SELECT COUNT(*) FROM team_notes WHERE branch_id = ${p.branchId} AND removed_at IS NULL AND last_day >= ${today}) < ${MOST}`),
          insert('team_notes', { id, branch_id: p.branchId, body: body.body.trim(), last_day: body.until, created_by: me.userId, created_at: ctx.now }),
        ],
        events: [{ topic: 'board.posted', branchId: p.branchId, payload: { noteId: id }, dedupe: `board.posted:${id}` }],
        audit: { action: 'board.post', target: id, branchId: p.branchId, detail: { until: body.until } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/board/:id/read',
    tag: 'team',
    summary: 'Say that you have read a note. Doing so twice changes nothing',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const me = need(ctx, 'branch.read', p.branchId);
      const on = current(p.branchId, await todayAt(ctx, p.branchId));
      if (!(await ctx.db.one({ sql: `SELECT 1 FROM team_notes n WHERE n.id = ? AND ${on.sql}`, args: [p.id, ...on.args] }))) throw notFound();
      return {
        body: { ok: true },
        write: [
          sql`INSERT INTO team_note_reads (note_id, user_id, at) VALUES (${p.id}, ${me.userId}, ${ctx.now}) ON CONFLICT DO NOTHING`,
          sql`UPDATE notifications SET read_at = ${ctx.now} WHERE event_id = ${`board:${p.id}:${me.userId}`} AND read_at IS NULL`,
        ],
        audit: { action: 'board.read', target: p.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/board/:id/remove',
    tag: 'team',
    summary: 'Take a note down before its last day',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const me = need(ctx, 'staff.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM team_notes WHERE id = ${p.id} AND branch_id = ${p.branchId} AND removed_at IS NULL)`),
          sql`UPDATE team_notes SET removed_at = ${ctx.now}, removed_by = ${me.userId} WHERE id = ${p.id}`,
          settled(ctx, `board:${p.id}`),
        ],
        audit: { action: 'board.remove', target: p.id, branchId: p.branchId },
      };
    },
  });
}
