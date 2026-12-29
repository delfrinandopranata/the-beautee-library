import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type Statement, sql } from '../../core/db.ts';
import { forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, localDate, obj, read, required, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { notice, settled } from '../notices.ts';
import { TEAM } from './board.ts';
import { branchParam, oneParam } from './products.ts';

/** A longer list is no longer worked through. */
const MOST = 100;
/** Done tasks stay in sight, and can be opened again, for this many days. */
const KEPT_DAYS = 7;

type Repeats = 'no' | 'day' | 'week' | 'month';
interface TaskRow {
  id: string;
  body: string;
  due: string;
  repeats: Repeats;
  firstDue: string;
  assignee: string | null;
  assigneeName: string | null;
  createdBy: string;
  by: string;
  doneAt: number | null;
  doneBy: string | null;
  doneName: string | null;
}

/** The day of the month of `first`, `months` later, or the last day of a month that is too short for it. */
function monthsAfter(first: string, months: number): string {
  const [y = 0, m = 1, d = 1] = first.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  return `${last.toISOString().slice(0, 8)}${String(Math.min(d, last.getUTCDate())).padStart(2, '0')}`;
}
/** The first turn after this one that is still to come. Turns that passed while the task waited are not made up for. */
export function nextDue(t: { due: string; firstDue: string; repeats: Repeats }, today: string): string | null {
  if (t.repeats === 'no') return null;
  const after = t.due > today ? t.due : today;
  if (t.repeats === 'month') {
    let n = 1;
    while (monthsAfter(t.firstDue, n) <= after) n++;
    return monthsAfter(t.firstDue, n);
  }
  const step = t.repeats === 'day' ? 1 : 7;
  let next = addDays(t.due, step);
  while (next <= after) next = addDays(next, step);
  return next;
}

const todayAt = async (ctx: Ctx, branchId: string) => toLocal(ctx.now, (await getBranch(ctx, branchId)).time_zone).date;
const FIELDS = `t.id, t.body, t.due, t.repeats, t.first_due AS firstDue, t.assignee, a.name AS assigneeName, t.created_by AS createdBy, c.name AS by, t.done_at AS doneAt, t.done_by AS doneBy, d.name AS doneName
  FROM team_tasks t JOIN users c ON c.id = t.created_by LEFT JOIN users a ON a.id = t.assignee LEFT JOIN users d ON d.id = t.done_by`;

/** The task, for someone it concerns: who has it, anyone when it has no name, and whoever manages the team. */
async function taskFor(ctx: Ctx, branchId: string, taskId: string) {
  const me = need(ctx, 'branch.read', branchId);
  const task = await ctx.db.one<TaskRow>({ sql: `SELECT ${FIELDS} WHERE t.id = ? AND t.branch_id = ? AND t.removed_at IS NULL`, args: [taskId, branchId] });
  const manages = can(ctx, 'staff.manage', branchId);
  if (!task || !(manages || task.assignee === null || task.assignee === me.userId)) throw notFound();
  return { me, task, manages };
}

export function taskRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/tasks',
    tag: 'team',
    summary: 'What is to be done and what was done lately: your own tasks and those for anyone. Whoever manages the team sees all',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params: p }) => {
      const me = need(ctx, 'branch.read', p.branchId);
      const manages = can(ctx, 'staff.manage', p.branchId);
      const today = await todayAt(ctx, p.branchId);
      const seen = `(${manages ? 1 : 0} = 1 OR t.assignee IS NULL OR t.assignee = ?)`;
      const [open, done, team] = (await ctx.db.many([
        {
          sql: `SELECT ${FIELDS} WHERE t.branch_id = ? AND t.done_at IS NULL AND t.removed_at IS NULL AND ${seen} ORDER BY t.due, t.created_at, t.id LIMIT ${MOST}`,
          args: [p.branchId, me.userId],
        },
        {
          sql: `SELECT ${FIELDS} WHERE t.branch_id = ? AND t.done_at IS NOT NULL AND t.done_at >= ? AND ${seen} ORDER BY t.done_at DESC, t.id LIMIT 30`,
          args: [p.branchId, ctx.now - KEPT_DAYS * 86_400, me.userId],
        },
        { sql: `${TEAM} AND ? = 1 ORDER BY u.name LIMIT 200`, args: [p.branchId, manages ? 1 : 0] },
      ])) as [TaskRow[], TaskRow[], { id: string; name: string }[]];
      const shown = ({ firstDue: _, createdBy: __, assigneeName, doneName, doneBy, ...t }: TaskRow) => ({
        ...t,
        assignee: t.assignee && { id: t.assignee, name: assigneeName },
        mine: t.assignee === me.userId,
        doneBy: doneName,
        reopens: doneBy !== null && t.repeats === 'no' && (manages || doneBy === me.userId),
      });
      return { today, open: open.map(shown), done: done.map(shown), team };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/tasks',
    tag: 'team',
    summary: 'Give someone, or whoever gets to it first, a task with a day. It can return every day, week or month',
    access: 'staff',
    params: branchParam,
    body: () => obj({ body: required(300), due: localDate, assignee: id.nullable(), repeats: z.enum(['no', 'day', 'week', 'month']) }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'staff.manage', p.branchId);
      const today = await todayAt(ctx, p.branchId);
      if (body.due < today || body.due > addDays(today, 366)) throw invalid('invalid_date');
      if (body.assignee && !(await ctx.db.one({ sql: `${TEAM} AND u.id = ?`, args: [p.branchId, body.assignee] }))) throw notFound();
      const taskId = newId('tsk');
      return {
        status: 201,
        body: { id: taskId },
        write: [
          guard('tasks_full', sql`(SELECT COUNT(*) FROM team_tasks WHERE branch_id = ${p.branchId} AND done_at IS NULL AND removed_at IS NULL) < ${MOST}`),
          insert('team_tasks', {
            id: taskId,
            branch_id: p.branchId,
            body: body.body,
            due: body.due,
            first_due: body.due,
            assignee: body.assignee,
            repeats: body.repeats,
            created_by: me.userId,
            created_at: ctx.now,
          }),
          ...(body.assignee && body.assignee !== me.userId
            ? [notice(ctx, { audience: 'staff', userId: body.assignee }, { kind: 'task_new', key: `task:${taskId}:${body.assignee}`, branchId: p.branchId })]
            : []),
        ],
        audit: { action: 'task.add', target: taskId, branchId: p.branchId, detail: { due: body.due, repeats: body.repeats } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/tasks/:id/done',
    tag: 'team',
    summary: 'Tick a task off. One that repeats comes back for its next day',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const { me, task } = await taskFor(ctx, p.branchId, p.id);
      const next = nextDue(task, await todayAt(ctx, p.branchId));
      const again: Statement[] = next
        ? [
            sql`INSERT INTO team_tasks (id, branch_id, body, due, first_due, assignee, repeats, created_by, created_at)
              SELECT ${newId('tsk')}, branch_id, body, ${next}, first_due, assignee, repeats, created_by, ${ctx.now} FROM team_tasks WHERE id = ${p.id}`,
          ]
        : [];
      return {
        body: { next },
        write: [
          guard('task_done', sql`EXISTS (SELECT 1 FROM team_tasks WHERE id = ${p.id} AND done_at IS NULL AND removed_at IS NULL)`),
          sql`UPDATE team_tasks SET done_at = ${ctx.now}, done_by = ${me.userId} WHERE id = ${p.id}`,
          ...again,
          settled(ctx, `task:${p.id}`),
        ],
        audit: { action: 'task.done', target: p.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/tasks/:id/reopen',
    tag: 'team',
    summary: 'Put a task back on the list that was ticked off by mistake',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const { me, task, manages } = await taskFor(ctx, p.branchId, p.id);
      if (!manages && task.doneBy !== me.userId) throw forbidden();
      // A repeated one is on the list again already.
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM team_tasks WHERE id = ${p.id} AND done_at >= ${ctx.now - KEPT_DAYS * 86_400} AND repeats = 'no' AND removed_at IS NULL)`),
          sql`UPDATE team_tasks SET done_at = NULL, done_by = NULL WHERE id = ${p.id}`,
        ],
        audit: { action: 'task.reopen', target: p.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/tasks/:id/remove',
    tag: 'team',
    summary: 'Take a task off the list without doing it. One that repeats does not come back',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      const me = need(ctx, 'staff.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM team_tasks WHERE id = ${p.id} AND branch_id = ${p.branchId} AND done_at IS NULL AND removed_at IS NULL)`),
          sql`UPDATE team_tasks SET removed_at = ${ctx.now}, removed_by = ${me.userId} WHERE id = ${p.id}`,
          settled(ctx, `task:${p.id}`),
        ],
        audit: { action: 'task.remove', target: p.id, branchId: p.branchId },
      };
    },
  });
}
