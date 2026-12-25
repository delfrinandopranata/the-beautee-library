import * as z from 'zod';
import type { Command } from '../../core/command.ts';
import { type Ctx, can } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, insertMany, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, text, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { history, type PricedItem } from '../engine.ts';
import { notice } from '../notices.ts';
import { bumpSchedule } from '../scheduling-writes.ts';
import { agreedItems, getItems, type ItemRow, localDay, type VisitRow, visitEvent } from '../visits.ts';
import { stillAssigned, workVisit } from './access.ts';
import { bumpVisit, carryOffers } from './extend.ts';
import { readiness } from './readiness.ts';
import { resetWrites } from './resets.ts';

export interface StageRow {
  id: string;
  visit_id: string;
  item_id: string;
  seq: number;
  kind: string;
  name_id: string;
  name_en: string;
  planned_minutes: number;
  hands_on: number;
  state: 'planned' | 'active' | 'paused' | 'complete';
  staff_id: string | null;
  staff_name: string | null;
  started_at: number | null;
  paused_at: number | null;
  paused_seconds: number;
  completed_at: number | null;
  handover: string;
  version: number;
}
export const stagesOf = (ctx: Ctx, visitId: string) =>
  ctx.db.all<StageRow>(
    sql`SELECT s.*, t.name AS staff_name FROM visit_stages s JOIN visit_items i ON i.id = s.item_id LEFT JOIN staff t ON t.id = s.staff_id WHERE s.visit_id = ${visitId} ORDER BY i.seq, s.seq`,
  );

/** Seconds worked on a stage, from server times only. Pauses are left out. */
export function elapsed(s: Pick<StageRow, 'started_at' | 'paused_at' | 'paused_seconds' | 'completed_at'>, now: number): number {
  return s.started_at === null ? 0 : Math.max(0, (s.completed_at ?? s.paused_at ?? now) - s.started_at - s.paused_seconds);
}

/** Stages the client is present for. Clean-up is tracked by the reset of each unit instead. */
export function stagePlan(item: ItemRow, priced: PricedItem) {
  const list = priced.stages.map((s, i) => ({ seq: i, kind: s.kind, name_id: s.name_id, name_en: s.name_en, minutes: s.minutes, hands: s.needs.some((n) => n.kind === 'person') }));
  const plan = list.filter((s) => s.kind !== 'cleanup');
  // Time the client agreed to before the start belongs to the work itself.
  const extra = Math.round((item.ends - item.starts) / 60) - plan.reduce((a, s) => a + s.minutes, 0);
  const grow = plan.filter((s) => s.hands).at(-1) ?? plan.at(-1);
  if (grow && extra > 0) grow.minutes += extra;
  return plan;
}

export function stageWrites(v: VisitRow, rows: { item: ItemRow; priced: PricedItem }[], start: number | null): Statement[] {
  let first = start;
  return insertMany(
    'visit_stages',
    ['id', 'visit_id', 'branch_id', 'item_id', 'seq', 'kind', 'name_id', 'name_en', 'planned_minutes', 'hands_on', 'staff_id', 'state', 'started_at'],
    rows.flatMap(({ item, priced }) =>
      stagePlan(item, priced).map((s) => {
        const begins = first;
        first = null;
        return [
          newId('vst'),
          v.id,
          v.branch_id,
          item.id,
          s.seq,
          s.kind,
          s.name_id,
          s.name_en,
          s.minutes,
          s.hands ? 1 : 0,
          item.staff_id,
          begins === null ? 'planned' : 'active',
          begins,
        ];
      }),
    ),
  );
}

const visitParams = lazy(() => z.object({ branchId: id, id }));
const inService = (v: VisitRow): Guard => guard('invalid_transition', sql`(SELECT state FROM visits WHERE id = ${v.id}) = 'in_service'`);

export function stageRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/start',
    tag: 'care',
    summary: 'Start work. Refused while a required review is missing or a unit is not ready',
    access: 'staff',
    params: visitParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const { visit: v, mine } = await workVisit(ctx, params.branchId, params.id);
      if (!mine) throw conflict('not_assigned');
      if (v.state !== 'arrived') throw conflict(v.state === 'confirmed' ? 'not_arrived' : 'invalid_transition');
      const [r, items] = await Promise.all([readiness(ctx, v), getItems(ctx, v.id)]);
      if (!r.ready)
        throw conflict(r.checks.some((c) => c.status === 'deferred') ? 'treatment_deferred' : 'not_ready', {
          forms: r.checks.filter((c) => c.status !== 'ok' && !c.overridden).map((c) => c.formKey),
        });
      const priced = await agreedItems(ctx, items);
      return {
        body: { state: 'in_service', version: v.version + 1, startedAt: ctx.now },
        write: [
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = 'arrived') = ${body.version}`),
          stillAssigned(ctx, v.id),
          r.unchanged,
          guard(
            'reset_open',
            sql`NOT EXISTS (SELECT 1 FROM claims c JOIN resets x ON x.resource_id = c.resource_id AND x.state = 'open' AND x.mandatory = 1 WHERE c.visit_id = ${v.id} AND x.branch_id = ${v.branch_id})`,
          ),
          guard('unit_fault', sql`NOT EXISTS (SELECT 1 FROM claims c JOIN resources r ON r.id = c.resource_id AND r.condition IN ('fault','retired') WHERE c.visit_id = ${v.id})`),
          // Someone may still be in the chair, and an early start must not take time that belongs to another guest.
          guard(
            'unit_in_use',
            // Two questions, because only the second has a time limit: guests in service first, then claims that are not over yet.
            sql`NOT EXISTS (SELECT 1 FROM visits w CROSS JOIN claims o ON o.visit_id = w.id AND o.starts <= ${Math.max(ctx.now, v.starts)}
                JOIN claims c ON c.visit_id = ${v.id} AND +c.resource_id = o.resource_id JOIN resources r ON r.id = o.resource_id AND r.kind IN ('chair','room','station')
              WHERE w.state = 'in_service' AND w.id <> ${v.id})
              AND NOT EXISTS (SELECT 1 FROM claims c JOIN resources r ON r.id = c.resource_id AND r.kind IN ('chair','room','station')
                CROSS JOIN claims o ON o.resource_id = c.resource_id AND o.visit_id <> c.visit_id AND o.ends > ${ctx.now} AND o.starts < ${v.starts}
                JOIN visits w ON w.id = o.visit_id AND w.state IN ('confirmed','arrived')
              WHERE c.visit_id = ${v.id})`,
          ),
          sql`UPDATE visits SET state = 'in_service', started_at = ${ctx.now}, version = version + 1 WHERE id = ${v.id}`,
          carryOffers(v.id),
          ...stageWrites(
            v,
            items.map((item, n) => ({ item, priced: priced[n] as PricedItem })),
            ctx.now,
          ),
          history(ctx, v.id, 'started'),
        ],
        audit: { action: 'visit.start', target: v.id, branchId: v.branch_id, detail: { overridden: r.checks.filter((c) => c.overridden).map((c) => c.formKey) } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/stages/:stageId',
    tag: 'care',
    summary: 'Start, pause, resume or finish one stage. Times come from the server',
    access: 'staff',
    params: () => z.object({ branchId: id, id, stageId: id }),
    body: () => obj({ action: z.enum(['start', 'pause', 'resume', 'finish']), version, startNext: z.boolean().default(false) }),
    handler: async (ctx, { params, body }) => {
      const { visit: v, actor, mine } = await workVisit(ctx, params.branchId, params.id);
      const all = await stagesOf(ctx, v.id);
      const s = all.find((x) => x.id === params.stageId);
      if (!s) throw notFound();
      if (!can(ctx, 'stages.supervise', v.branch_id) && (!mine || s.staff_id !== actor.staffId)) throw conflict('not_assigned');
      return stageCommand(ctx, v, all, s, body);
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/handoff',
    tag: 'care',
    summary: 'Hand a service to a qualified colleague who is free. The previous practitioner loses access',
    access: 'staff',
    params: visitParams,
    body: () => obj({ itemId: id, fromStaffId: id.nullable(), toStaffId: id, note: text(1000).default('') }),
    handler: async (ctx, { params, body }) => {
      const { visit: v, actor, mine } = await workVisit(ctx, params.branchId, params.id);
      if (!['confirmed', 'arrived', 'in_service'].includes(v.state)) throw conflict('visit_closed');
      const item = (await getItems(ctx, v.id)).find((i) => i.id === body.itemId);
      if (!item) throw notFound();
      if (!can(ctx, 'stages.supervise', v.branch_id) && (!mine || item.staff_id !== actor.staffId)) throw conflict('not_assigned');
      if (item.staff_id !== body.fromStaffId) throw conflict('stale_version');
      if (item.staff_id === body.toStaffId) throw invalid('same_person');
      return handoff(ctx, v, item, body.toStaffId, body.note);
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/complete',
    tag: 'care',
    summary: 'Finish the visit once every stage is closed. Used units wait for their reset',
    access: 'staff',
    params: visitParams,
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await workVisit(ctx, params.branchId, params.id);
      if (v.state !== 'in_service') throw conflict('invalid_transition');
      if (v.price_state !== 'agreed') throw conflict('price_not_agreed');
      const seconds = ctx.now - (v.started_at ?? ctx.now);
      return {
        body: { state: 'completed', version: v.version + 1, minutes: Math.round(seconds / 60) },
        write: [
          guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = 'in_service') = ${body.version}`),
          ...(can(ctx, 'stages.supervise', v.branch_id) ? [] : [stillAssigned(ctx, v.id)]),
          guard('stages_open', sql`NOT EXISTS (SELECT 1 FROM visit_stages WHERE visit_id = ${v.id} AND state <> 'complete')`),
          guard('extra_open', sql`NOT EXISTS (SELECT 1 FROM visit_changes WHERE visit_id = ${v.id} AND state = 'proposed')`),
          sql`UPDATE visits SET state = 'completed', completed_at = ${ctx.now}, version = version + 1 WHERE id = ${v.id}`,
          sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'completed' WHERE visit_id = ${v.id} AND state = 'open'`,
          ...(await resetWrites(ctx, v)),
          bumpSchedule(),
          history(ctx, v.id, 'completed', { minutes: Math.round(seconds / 60) }),
        ],
        events: [visitEvent('visit.completed', v, v.version + 1)],
        audit: { action: 'visit.complete', target: v.id, branchId: v.branch_id, detail: { seconds } },
      };
    },
  });
}

function stageCommand(
  ctx: Ctx,
  v: VisitRow,
  all: readonly StageRow[],
  s: StageRow,
  body: { action: 'start' | 'pause' | 'resume' | 'finish'; version: number; startNext: boolean },
): Command {
  const from = { start: 'planned', pause: 'active', resume: 'paused', finish: 'active' }[body.action];
  const own = all.filter((x) => x.item_id === s.item_id);
  const inOrder = (seq: number): Guard =>
    guard('earlier_stage_open', sql`NOT EXISTS (SELECT 1 FROM visit_stages WHERE item_id = ${s.item_id} AND seq < ${seq} AND state <> 'complete')`);
  const next = body.action === 'finish' && body.startNext ? own.find((x) => x.seq > s.seq && x.state === 'planned') : undefined;
  const begin = (stageId: string) => sql`UPDATE visit_stages SET state = 'active', started_at = ${ctx.now}, version = version + 1 WHERE id = ${stageId}`;
  const change: (Statement | Guard)[] =
    body.action === 'start'
      ? [inOrder(s.seq), begin(s.id)]
      : body.action === 'pause'
        ? [sql`UPDATE visit_stages SET state = 'paused', paused_at = ${ctx.now}, version = version + 1 WHERE id = ${s.id}`]
        : body.action === 'resume'
          ? [sql`UPDATE visit_stages SET state = 'active', paused_seconds = paused_seconds + ${ctx.now} - paused_at, paused_at = NULL, version = version + 1 WHERE id = ${s.id}`]
          : [
              sql`UPDATE visit_stages SET state = 'complete', completed_at = ${ctx.now}, completed_by = ${ctx.actor.id}, version = version + 1 WHERE id = ${s.id}`,
              ...(next ? [guard('stale_version', sql`(SELECT state FROM visit_stages WHERE id = ${next.id}) = 'planned'`), inOrder(next.seq), begin(next.id)] : []),
            ];
  return {
    body: { stageId: s.id, version: body.version + 1, at: ctx.now, next: next?.id ?? null },
    write: [
      // One of two finishes wins. The other changes nothing, so nothing tied to the stage happens twice.
      guard('stale_version', sql`(SELECT version FROM visit_stages WHERE id = ${s.id} AND state = ${from}) = ${body.version}`),
      inService(v),
      ...change,
    ],
    audit: { action: `stage.${body.action}`, target: s.id, branchId: v.branch_id, detail: { visitId: v.id, staffId: s.staff_id } },
  };
}

async function handoff(ctx: Ctx, v: VisitRow, item: ItemRow, to: string, note: string): Promise<Command> {
  const b = await getBranch(ctx, v.branch_id);
  const day = localDay({ starts: Math.max(ctx.now, v.starts) }, b.time_zone);
  const colleague = await ctx.db.one<{ user_id: string | null }>(sql`
    SELECT s.user_id FROM staff s JOIN staff_skills k ON k.staff_id = s.id AND k.service_id = ${item.service_id} AND k.branch_id = ${v.branch_id} AND k.valid_from <= ${day} AND (k.valid_to IS NULL OR k.valid_to >= ${day})
    WHERE s.id = ${to} AND s.status = 'active'`);
  if (!colleague) throw conflict('not_qualified');
  const from = item.staff_id;
  const split = Math.max(ctx.now, item.starts);
  const claims = await ctx.db.all<{ id: string; stage: number; starts: number; ends: number }>(
    sql`SELECT id, stage, starts, ends FROM claims WHERE item_id = ${item.id} AND resource_id = ${from} AND ends > ${split} ORDER BY starts`,
  );
  const handoffId = newId('hof');
  const row = (staffId: string | null, stage: number, starts: number, ends: number) => ({
    id: newId('clm'),
    branch_id: v.branch_id,
    visit_id: v.id,
    item_id: item.id,
    stage,
    resource_id: staffId,
    starts,
    ends,
  });
  return {
    body: { staffId: to },
    write: [
      guard('stale_version', sql`(SELECT staff_id FROM visit_items WHERE id = ${item.id}) IS ${from}`),
      // A move or more time at this moment would leave the reservations read above out of date.
      guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = ${v.state}) = ${v.version}`),
      guard(
        'not_qualified',
        sql`EXISTS (SELECT 1 FROM staff_skills k JOIN staff s ON s.id = k.staff_id AND s.status = 'active' WHERE k.staff_id = ${to} AND k.service_id = ${item.service_id} AND k.branch_id = ${v.branch_id} AND k.valid_from <= ${day} AND (k.valid_to IS NULL OR k.valid_to >= ${day}))`,
      ),
      ...(claims.length ? [sql`DELETE FROM claims WHERE id IN (SELECT value FROM json_each(${JSON.stringify(claims.map((c) => c.id))}))`] : []),
      ...claims.flatMap((c) => {
        const cut = Math.max(split, c.starts);
        return [
          // Time already worked stays with the person who worked it, unless they were taken off the calendar for it.
          ...(c.starts < cut
            ? [
                sql`INSERT INTO claims (id, branch_id, visit_id, item_id, stage, resource_id, starts, ends) SELECT ${newId('clm')}, ${v.branch_id}, ${v.id}, ${item.id}, ${c.stage}, ${from}, ${c.starts}, ${cut}
                    WHERE NOT EXISTS (SELECT 1 FROM blocks WHERE resource_id = ${from} AND released_at IS NULL AND starts < ${cut} AND ends > ${c.starts})`,
              ]
            : []),
          insert('claims', row(to, c.stage, cut, c.ends)),
        ];
      }),
      sql`UPDATE visit_items SET staff_id = ${to} WHERE id = ${item.id}`,
      sql`UPDATE visit_stages SET staff_id = ${to}, handover = ${note}, version = version + 1 WHERE item_id = ${item.id} AND state <> 'complete'`,
      sql`INSERT INTO stage_handoffs (id, visit_id, item_id, stage_id, from_staff_id, to_staff_id, note, actor, at)
          VALUES (${handoffId}, ${v.id}, ${item.id}, (SELECT id FROM visit_stages WHERE item_id = ${item.id} AND state <> 'complete' ORDER BY seq LIMIT 1), ${from}, ${to}, ${note}, ${ctx.actor.id}, ${ctx.now})`,
      bumpVisit(v.id),
      carryOffers(v.id),
      history(ctx, v.id, 'handed_off', { fromStaffId: from, toStaffId: to }),
      ...(colleague.user_id && !(ctx.actor.kind === 'staff' && ctx.actor.userId === colleague.user_id)
        ? [
            notice(
              ctx,
              { audience: 'staff', userId: colleague.user_id },
              { kind: 'handed_to_you', key: `handoff:${handoffId}`, branchId: v.branch_id, visitId: v.id, params: { code: v.code } },
            ),
          ]
        : []),
    ],
    audit: { action: 'visit.handoff', target: v.id, branchId: v.branch_id, detail: { itemId: item.id, from, to } },
  };
}
