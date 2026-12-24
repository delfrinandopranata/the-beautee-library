import { isLocalDate, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, localDate, obj, read, required, text, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { type Affected, affectedVisits, bumpSchedule } from '../scheduling-writes.ts';
import { flagResource, settle } from './cover.ts';
import { branchParam, oneParam } from './products.ts';

const FAR = 9_999_999_999;

function needEquipment(ctx: Ctx, branchId: string): void {
  if (!can(ctx, 'equipment.manage', branchId) && !can(ctx, 'resets.work', branchId)) throw forbidden();
}

export function equipmentRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/equipment',
    tag: 'units',
    summary: 'Chairs, rooms and devices with their condition, planned downtime and checks that are due',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params }) => {
      needEquipment(ctx, params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const [units, dues, blocks, affected] = (await ctx.db.many([
        sql`SELECT r.id, r.kind, r.name, r.capabilities, r.condition, r.sort, r.version,
              (SELECT COUNT(*) FROM resets x WHERE x.resource_id = r.id AND x.state = 'open' AND x.mandatory = 1) AS resets
            FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${b.id}
            WHERE r.kind <> 'person' AND r.condition <> 'retired' ORDER BY r.kind, r.sort, r.name LIMIT 300`,
        sql`SELECT resource_id AS resourceId, topic, next_due AS nextDue, passed, at FROM equipment_logs l
            WHERE branch_id = ${b.id} AND next_due IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM equipment_logs n WHERE n.resource_id = l.resource_id AND n.topic = l.topic AND n.next_due IS NOT NULL AND (n.at > l.at OR (n.at = l.at AND n.id > l.id)))`,
        sql`SELECT id, resource_id AS resourceId, kind, starts, ends, reason FROM blocks WHERE branch_id = ${b.id} AND kind <> 'leave' AND released_at IS NULL AND ends > ${ctx.now} ORDER BY starts LIMIT 100`,
        sql`SELECT resource_id AS resourceId, COUNT(DISTINCT visit_id) AS visits FROM interventions WHERE branch_id = ${b.id} AND state = 'open' AND reason = 'maintenance' GROUP BY resource_id`,
      ])) as [
        { id: string; capabilities: string; condition: string }[],
        { resourceId: string; topic: string; nextDue: string }[],
        { resourceId: string }[],
        { resourceId: string; visits: number }[],
      ];
      return {
        today: toLocal(ctx.now, b.time_zone).date,
        units: units.map((u) => ({
          ...u,
          capabilities: json<string[]>(u.capabilities, []),
          dues: dues.filter((d) => d.resourceId === u.id).map(({ topic, nextDue }) => ({ topic, nextDue })),
          blocks: blocks.filter((k) => k.resourceId === u.id),
          affected: affected.find((a) => a.resourceId === u.id)?.visits ?? 0,
        })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/equipment/:id',
    tag: 'units',
    summary: 'History of one unit and the bookings that still need a decision because of it',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params }) => {
      needEquipment(ctx, params.branchId);
      const [units, logs, visits] = (await ctx.db.many([
        sql`SELECT r.id, r.name, r.kind, r.condition FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${params.branchId} WHERE r.id = ${params.id} AND r.kind <> 'person'`,
        sql`SELECT l.id, l.kind, l.topic, l.note, l.reading, l.next_due AS nextDue, l.passed, l.at, u.name AS actor FROM equipment_logs l LEFT JOIN users u ON u.id = l.actor
            WHERE l.resource_id = ${params.id} AND l.branch_id = ${params.branchId} ORDER BY l.at DESC, l.id DESC LIMIT 60`,
        sql`SELECT n.id, v.id AS visitId, v.code, v.starts FROM interventions n JOIN visits v ON v.id = n.visit_id
            WHERE n.branch_id = ${params.branchId} AND n.state = 'open' AND n.reason = 'maintenance' AND n.resource_id = ${params.id} ORDER BY v.starts LIMIT 100`,
      ])) as [unknown[], unknown[], unknown[]];
      if (!units[0]) throw notFound();
      return { unit: units[0], logs, visits };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/equipment/:id/logs',
    tag: 'units',
    summary: 'Record a fault, check, service or repair. A fault or failed check takes the unit out of use at once',
    access: 'staff',
    params: oneParam,
    body: () =>
      obj({
        kind: z.enum(['check', 'service', 'fault', 'repair']),
        topic: z.enum(['general', 'safety', 'calibration']).default('general'),
        note: required(500),
        reading: text(80).default(''),
        passed: z.boolean().nullable().default(null),
        nextDue: localDate.nullable().default(null),
        backInUse: z.boolean().default(false),
      }),
    handler: async (ctx, { params, body }) => {
      // Anyone who works at the stations can report a fault. Everything else is for whoever looks after them.
      if (body.kind === 'fault') needEquipment(ctx, params.branchId);
      else need(ctx, 'equipment.manage', params.branchId);
      if (body.nextDue && !isLocalDate(body.nextDue)) throw invalid('invalid_date');
      if (body.kind === 'check' && body.passed === null) throw invalid('check_result_required');
      const out = body.kind === 'fault' || body.passed === false;
      if (out && body.backInUse) throw invalid('check_failed');
      const logId = newId('eql');
      const affected: Affected[] = out ? await affectedVisits(ctx, { branchId: null, resourceId: params.id, from: ctx.now, to: FAR }) : [];
      const change: (Statement | Guard)[] = [];
      if (out) {
        change.push(
          sql`UPDATE resources SET condition = 'fault', version = version + 1 WHERE id = ${params.id}`,
          flagResource({ resourceId: params.id, from: ctx.now, to: FAR, reason: 'maintenance', source: `fault:${logId}` }),
          bumpSchedule(),
        );
      } else if (body.backInUse) {
        change.push(
          sql`UPDATE resources SET condition = 'ready', version = version + 1 WHERE id = ${params.id} AND condition = 'fault'`,
          settle(ctx, 'back_in_use', sql`resource_id = ${params.id} AND source LIKE 'fault:%'`),
          bumpSchedule(),
        );
      }
      return {
        status: 201,
        body: { id: logId, affected },
        write: [
          guard(
            'not_found',
            sql`EXISTS (SELECT 1 FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${params.branchId} WHERE r.id = ${params.id} AND r.kind <> 'person' AND r.condition <> 'retired')`,
          ),
          insert('equipment_logs', {
            id: logId,
            branch_id: params.branchId,
            resource_id: params.id,
            kind: body.kind,
            topic: body.topic,
            note: body.note,
            reading: body.reading,
            next_due: body.nextDue,
            passed: body.passed === null ? null : body.passed ? 1 : 0,
            actor: staff(ctx).userId,
            at: ctx.now,
          }),
          ...change,
        ],
        audit: { action: `equipment.${body.kind}`, target: params.id, branchId: params.branchId, detail: { logId, outOfUse: out, affected: affected.length } },
      };
    },
  });
}
