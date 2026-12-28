import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, insertMany, json, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, read, required, write } from '../../core/router.ts';
import { affectedVisits, bumpSchedule, flag } from '../scheduling-writes.ts';
import type { VisitRow } from '../visits.ts';
import { deskNotices } from './notify.ts';

interface Task {
  id: string;
  label_id: string;
  label_en: string;
}
interface DoneTask extends Task {
  done: boolean;
}
export const UNIT_KINDS = ['chair', 'basin', 'station', 'room', 'device'] as const;
const FAR = 9_999_999_999;
/** Used until an outlet writes its own list. */
const GENERAL: Task[] = [{ id: 'clean', label_id: 'Bersihkan dan siapkan untuk klien berikutnya', label_en: 'Clean and prepare for the next client' }];

interface Plan {
  tasks: Task[];
  mandatory: boolean;
}
async function plansOf(ctx: Ctx, branchId: string): Promise<Map<string, Plan>> {
  const rows = await ctx.db.all<{ kind: string; tasks: string; mandatory: number }>(sql`SELECT kind, tasks, mandatory FROM reset_plans WHERE branch_id = ${branchId}`);
  return new Map(rows.map((r) => [r.kind, { tasks: json<Task[]>(r.tasks, GENERAL), mandatory: r.mandatory === 1 }]));
}
const openTasks = (p: Plan | undefined) => JSON.stringify((p?.tasks ?? GENERAL).map((t): DoneTask => ({ ...t, done: false })));

/** One reset for every unit the visit used. A unit that is already waiting keeps its open reset. */
export async function resetWrites(ctx: Ctx, v: VisitRow): Promise<Statement[]> {
  const [units, plans] = await Promise.all([
    ctx.db.all<{ id: string; kind: string }>(
      sql`SELECT DISTINCT r.id, r.kind FROM claims c JOIN resources r ON r.id = c.resource_id AND r.kind <> 'person'
          WHERE c.visit_id = ${v.id} AND NOT EXISTS (SELECT 1 FROM resets x WHERE x.resource_id = r.id AND x.state = 'open') LIMIT 20`,
    ),
    plansOf(ctx, v.branch_id),
  ]);
  return insertMany(
    'resets',
    ['id', 'branch_id', 'resource_id', 'visit_id', 'mandatory', 'tasks', 'created_at'],
    units.map((u) => [newId('rst'), v.branch_id, u.id, v.id, plans.get(u.kind)?.mandatory === false ? 0 : 1, openTasks(plans.get(u.kind)), ctx.now]),
  );
}

const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));
const isOpen = (branchId: string, resetId: string): Guard => guard('reset_done', sql`(SELECT state FROM resets WHERE id = ${resetId} AND branch_id = ${branchId}) = 'open'`);

export function resetRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/resets',
    tag: 'resets',
    summary: 'Units waiting to be cleaned, the state of every unit, and what was finished today',
    access: 'staff',
    params: branch,
    handler: async (ctx, { params }) => {
      need(ctx, 'resets.work', params.branchId);
      const [open, done, units, plans] = (await ctx.db.many([
        sql`SELECT x.id, x.resource_id AS resourceId, r.name, r.kind, x.mandatory, x.tasks, x.created_at AS since, v.code,
              (SELECT MIN(c.starts) FROM claims c JOIN visits w ON w.id = c.visit_id AND w.state IN ('confirmed','arrived') WHERE c.resource_id = x.resource_id AND c.ends > ${ctx.now}) AS nextAt
            FROM resets x JOIN resources r ON r.id = x.resource_id LEFT JOIN visits v ON v.id = x.visit_id WHERE x.branch_id = ${params.branchId} AND x.state = 'open' ORDER BY nextAt IS NULL, nextAt, x.created_at LIMIT 100`,
        sql`SELECT x.id, r.name, x.done_at AS at, u.name AS person FROM resets x JOIN resources r ON r.id = x.resource_id LEFT JOIN users u ON u.id = substr(x.done_by, 7) AND x.done_by = 'staff:' || u.id
            WHERE x.branch_id = ${params.branchId} AND x.state = 'done' AND x.done_at > ${ctx.now - 86_400} ORDER BY x.done_at DESC LIMIT 30`,
        sql`SELECT r.id, r.name, r.kind, r.condition FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE a.branch_id = ${params.branchId} AND a.active = 1 AND r.kind <> 'person' AND r.condition <> 'retired' ORDER BY r.kind, r.sort, r.name LIMIT 200`,
        sql`SELECT kind, tasks, mandatory FROM reset_plans WHERE branch_id = ${params.branchId}`,
      ])) as [{ mandatory: number; tasks: string }[], unknown[], { kind: string }[], { kind: string; tasks: string; mandatory: number }[]];
      return {
        asOf: ctx.now,
        open: open.map((x) => ({
          ...x,
          mandatory: x.mandatory === 1,
          tasks: json<DoneTask[]>(x.tasks, []).map((t) => ({ id: t.id, label: { id: t.label_id, en: t.label_en }, done: t.done })),
        })),
        done,
        units,
        plans: UNIT_KINDS.filter((k) => units.some((u) => u.kind === k)).map((kind) => {
          const p = plans.find((x) => x.kind === kind);
          return { kind, mandatory: p ? p.mandatory === 1 : true, tasks: p ? json<Task[]>(p.tasks, GENERAL) : GENERAL };
        }),
        canPlan: can(ctx, 'equipment.manage', params.branchId),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/resets',
    tag: 'resets',
    summary: 'Hold a unit back until it has been cleaned, for example after a spill',
    access: 'staff',
    params: branch,
    body: () => obj({ resourceId: id }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'resets.work', params.branchId);
      const unit = await ctx.db.one<{ kind: string }>(
        sql`SELECT r.kind FROM resources r JOIN assignments a ON a.resource_id = r.id WHERE r.id = ${body.resourceId} AND a.branch_id = ${params.branchId} AND r.kind <> 'person'`,
      );
      if (!unit) throw notFound();
      const resetId = newId('rst');
      return {
        status: 201,
        body: { id: resetId },
        write: [
          guard('reset_exists', sql`NOT EXISTS (SELECT 1 FROM resets WHERE resource_id = ${body.resourceId} AND state = 'open')`),
          insert('resets', {
            id: resetId,
            branch_id: params.branchId,
            resource_id: body.resourceId,
            mandatory: 1,
            tasks: openTasks((await plansOf(ctx, params.branchId)).get(unit.kind)),
            created_at: ctx.now,
          }),
          bumpSchedule(),
        ],
        audit: { action: 'reset.open', target: body.resourceId, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/resets/:id',
    tag: 'resets',
    summary: 'Tick off tasks. The unit becomes available when all of them are done',
    access: 'staff',
    params: one,
    body: () => obj({ done: z.array(z.string().max(40)).max(20) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'resets.work', params.branchId);
      const row = await ctx.db.one<{ tasks: string; state: string }>(sql`SELECT tasks, state FROM resets WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!row) throw notFound();
      const tasks = json<DoneTask[]>(row.tasks, []).map((t) => ({ ...t, done: t.done || body.done.includes(t.id) }));
      const finished = tasks.every((t) => t.done);
      return {
        body: { finished },
        write: [
          isOpen(params.branchId, params.id),
          // Two people can tick at the same time. The later one is asked to look again.
          guard('stale_version', sql`(SELECT tasks FROM resets WHERE id = ${params.id}) = ${row.tasks}`),
          sql`UPDATE resets SET tasks = ${JSON.stringify(tasks)}, state = ${finished ? 'done' : 'open'}, done_at = ${finished ? ctx.now : null}, done_by = ${finished ? ctx.actor.id : null} WHERE id = ${params.id}`,
          ...(finished ? [bumpSchedule()] : []),
        ],
        audit: { action: finished ? 'reset.done' : 'reset.progress', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/resets/:id/problem',
    tag: 'resets',
    summary: 'Report that a unit is broken. It leaves the calendar and later visits are flagged for a decision',
    access: 'staff',
    params: one,
    body: () => obj({ note: required(300) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'resets.work', params.branchId);
      const row = await ctx.db.one<{ resource_id: string; condition: string; name: string }>(
        sql`SELECT x.resource_id, r.condition, r.name FROM resets x JOIN resources r ON r.id = x.resource_id WHERE x.id = ${params.id} AND x.branch_id = ${params.branchId}`,
      );
      if (!row) throw notFound();
      if (row.condition === 'fault') throw conflict('already_reported');
      const visits = await affectedVisits(ctx, { branchId: params.branchId, resourceId: row.resource_id, from: ctx.now, to: FAR });
      const logId = newId('eql');
      return {
        body: { affected: visits.length },
        write: [
          isOpen(params.branchId, params.id),
          guard('already_reported', sql`(SELECT condition FROM resources WHERE id = ${row.resource_id}) <> 'fault'`),
          sql`UPDATE resources SET condition = 'fault', version = version + 1 WHERE id = ${row.resource_id}`,
          insert('equipment_logs', {
            id: logId,
            branch_id: params.branchId,
            resource_id: row.resource_id,
            kind: 'fault',
            note: body.note,
            actor: staff(ctx).userId,
            at: ctx.now,
          }),
          ...flag(params.branchId, visits, 'maintenance', `fault:${logId}`),
          ...(await deskNotices(ctx, params.branchId, { kind: 'unit_fault', key: `fault:${logId}`, params: { unit: row.name, unitId: row.resource_id } })),
          bumpSchedule(),
        ],
        audit: { action: 'unit.fault', target: row.resource_id, branchId: params.branchId, detail: { affected: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/reset-plans/:kind',
    method: 'put',
    tag: 'resets',
    summary: 'Write the cleaning list for a kind of unit',
    access: 'staff',
    params: () => z.object({ branchId: id, kind: z.enum(UNIT_KINDS) }),
    body: () =>
      obj({
        mandatory: z.boolean(),
        tasks: z
          .array(obj({ labelId: required(160), labelEn: required(160) }))
          .min(1)
          .max(12),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'equipment.manage', params.branchId);
      const tasks = JSON.stringify(body.tasks.map((t, i): Task => ({ id: `t${i + 1}`, label_id: t.labelId, label_en: t.labelEn })));
      return {
        body: { ok: true },
        write: [
          sql`INSERT INTO reset_plans (branch_id, kind, tasks, mandatory, updated_by, updated_at) VALUES (${params.branchId}, ${params.kind}, ${tasks}, ${body.mandatory ? 1 : 0}, ${ctx.actor.id}, ${ctx.now})
              ON CONFLICT (branch_id, kind) DO UPDATE SET tasks = excluded.tasks, mandatory = excluded.mandatory, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        ],
        audit: { action: 'reset.plan', target: `${params.branchId}:${params.kind}`, branchId: params.branchId },
      };
    },
  });
}
