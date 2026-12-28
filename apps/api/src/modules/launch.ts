import { isTimeZone, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../core/context.ts';
import { guard, type Statement, sql } from '../core/db.ts';
import { type App, id, lazy, obj, read, required, write } from '../core/router.ts';
import { getBranch } from './branches.ts';
import { bumpSchedule } from './scheduling-writes.ts';

/** Steps that a person confirms, because the app has no way to see them. */
const CONFIRMED = ['wording', 'recovery'] as const;
type ConfirmedStep = (typeof CONFIRMED)[number];

const params = lazy(() => z.object({ branchId: id }));

/** Runs a query against `offered`: the services of an outlet with the version that applies now. */
function onOffered(branchId: string, now: number, query: Statement): Statement {
  const offered = sql`
    SELECT s.id, (SELECT id FROM service_versions WHERE service_id = s.id AND state = 'published' AND effective_at <= ${now} ORDER BY effective_at DESC, number DESC LIMIT 1) AS version
    FROM services s JOIN service_branches b ON b.service_id = s.id AND b.branch_id = ${branchId} WHERE s.status = 'published'`;
  return { sql: `WITH offered AS (${offered.sql}) ${query.sql}`, args: [...offered.args, ...query.args] };
}

export function launchRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/launch',
    tag: 'outlets',
    summary: 'What is still missing before clients can book at an outlet',
    access: 'staff',
    params,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'branch.manage', p.branchId);
      const b = await getBranch(ctx, p.branchId);
      const today = toLocal(ctx.now, b.time_zone).date;
      const [facts, missing, said, unmanned] = (await ctx.db.many([
        onOffered(
          b.id,
          ctx.now,
          sql`SELECT
            EXISTS (SELECT 1 FROM branch_hours WHERE branch_id = ${b.id}) AS hours,
            EXISTS (SELECT 1 FROM policies WHERE branch_id = ${b.id} AND state = 'published' AND effective_at <= ${ctx.now}) AS terms,
            (SELECT COUNT(*) FROM offered WHERE version IS NOT NULL) AS services,
            (SELECT COUNT(DISTINCT k.staff_id) FROM staff_skills k
              JOIN offered o ON o.id = k.service_id AND o.version IS NOT NULL
              JOIN assignments a ON a.resource_id = k.staff_id AND a.branch_id = k.branch_id AND a.active = 1
              JOIN staff t ON t.id = k.staff_id AND t.status = 'active'
              WHERE k.branch_id = ${b.id} AND (k.valid_to IS NULL OR k.valid_to >= ${today})
                AND EXISTS (SELECT 1 FROM roster_rules r WHERE r.staff_id = k.staff_id AND +r.branch_id = ${b.id} AND r.kind = 'work' AND (r.valid_to IS NULL OR r.valid_to >= ${today}))) AS people,
            EXISTS (SELECT 1 FROM branch_features WHERE branch_id = ${b.id} AND feature = 'online_booking' AND enabled = 1) AS online`,
        ),
        onOffered(
          b.id,
          ctx.now,
          sql`SELECT DISTINCT json_extract(n.value, '$.kind') AS kind FROM offered o JOIN service_stages g ON g.service_version_id = o.version, json_each(g.needs) n
          WHERE json_extract(n.value, '$.kind') <> 'person' AND NOT EXISTS (
            SELECT 1 FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${b.id} AND a.active = 1
            WHERE r.kind = json_extract(n.value, '$.kind') AND r.condition <> 'retired')`,
        ),
        sql`SELECT step, who, at FROM launch_confirmations WHERE branch_id = ${b.id}`,
        // Only the practitioner of a visit can start it, so each service needs someone with the skill who can sign in as one.
        onOffered(
          b.id,
          ctx.now,
          sql`SELECT v.name_id AS id, v.name_en AS en FROM offered o JOIN service_versions v ON v.id = o.version WHERE NOT EXISTS (
            SELECT 1 FROM staff_skills k JOIN staff t ON t.id = k.staff_id AND t.status = 'active' JOIN users u ON u.id = t.user_id AND u.status = 'active'
              JOIN grants g ON g.user_id = u.id AND g.role = 'practitioner' AND g.branch_id = k.branch_id
            WHERE k.service_id = o.id AND k.branch_id = ${b.id} AND (k.valid_to IS NULL OR k.valid_to >= ${today})) ORDER BY v.name_en`,
        ),
      ])) as [
        { hours: number; terms: number; services: number; people: number; online: number }[],
        { kind: string }[],
        { step: ConfirmedStep; who: string; at: number }[],
        { id: string; en: string }[],
      ];
      const f = facts[0] ?? { hours: 0, terms: 0, services: 0, people: 0, online: 0 };
      return {
        status: b.status,
        slug: b.slug,
        missingPlaces: missing.map((m) => m.kind),
        /** Services that nobody could start, because no practitioner for them can sign in. */
        unmanned,
        steps: {
          contact: b.address !== '' && (b.phone !== '' || b.whatsapp !== ''),
          hours: f.hours === 1,
          terms: f.terms === 1,
          services: f.services > 0,
          places: f.services > 0 && missing.length === 0,
          people: f.people > 0,
          accounts: f.services > 0 && unmanned.length === 0,
          online: f.online === 1,
          wording: said.some((x) => x.step === 'wording'),
          recovery: said.some((x) => x.step === 'recovery'),
        },
        confirmed: said,
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/launch/:step',
    method: 'put',
    tag: 'outlets',
    summary: 'Say who checked the wording, or whom to call when something breaks. The app cannot check either',
    access: 'staff',
    params: () => z.object({ branchId: id, step: z.enum(CONFIRMED) }),
    body: () => obj({ who: required(200).min(2) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'branch.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          sql`INSERT INTO launch_confirmations (branch_id, step, who, actor, at) VALUES (${p.branchId}, ${p.step}, ${body.who}, ${ctx.actor.id}, ${ctx.now})
            ON CONFLICT (branch_id, step) DO UPDATE SET who = excluded.who, actor = excluded.actor, at = excluded.at`,
        ],
        audit: { action: 'branch.launch_confirm', target: p.branchId, branchId: p.branchId, detail: { step: p.step } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/time-zone',
    method: 'put',
    tag: 'outlets',
    summary: 'Correct the time zone of an outlet. Refused while upcoming visits were agreed in the current one',
    access: 'staff',
    params,
    body: () => obj({ timeZone: z.string().max(60).refine(isTimeZone) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'branch.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          guard(
            'time_zone_in_use',
            sql`NOT EXISTS (SELECT 1 FROM visits WHERE branch_id = ${p.branchId} AND ends > ${ctx.now} AND state IN ('held','confirmed','arrived','in_service'))`,
          ),
          sql`UPDATE branches SET time_zone = ${body.timeZone}, version = version + 1 WHERE id = ${p.branchId}`,
          bumpSchedule(),
        ],
        audit: { action: 'branch.time_zone', target: p.branchId, branchId: p.branchId, detail: { timeZone: body.timeZone } },
      };
    },
  });
}
