import { addDays, dayBounds, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { branchesFor, can, need, staff } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, insert, insertMany, json, sql } from '../core/db.ts';
import { forbidden, invalid } from '../core/errors.ts';
import { type App, id, instant, lazy, localDate, minuteOfDay, obj, read, required, text, version, write } from '../core/router.ts';
import { getBranch } from './branches.ts';
import { datesBetween, doubleBooked, flagResource, loadRosters, personClaims, settle, uncovered } from './operations/cover.ts';
import { fortnight, tellHours } from './operations/roster-news.ts';
import { affectedVisits, bumpSchedule, flag } from './scheduling-writes.ts';

const FAR = 9_999_999_999;
const slug = lazy(() =>
  z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(60),
);
const branch = lazy(() => z.object({ branchId: id }));
const one = lazy(() => z.object({ branchId: id, id }));

const inBranch = (branchId: string, resourceId: string) =>
  guard('not_found', sql`EXISTS (SELECT 1 FROM assignments WHERE branch_id = ${branchId} AND resource_id = ${resourceId})`);

type ProfileRow = Record<string, string | number | null>;
const profileView = (s: ProfileRow) => ({
  id: s.id,
  name: s.name,
  slug: s.slug,
  title: { id: s.title_id, en: s.title_en },
  bio: { id: s.bio_id, en: s.bio_en },
  languages: json(s.languages as string, []),
  specialties: json(s.specialties as string, []),
  profileState: s.profile_state,
  version: s.version,
});

export function teamRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/my-profile',
    tag: 'team',
    summary: 'The public profile of the signed-in practitioner',
    access: 'staff',
    params: branch,
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'profile.own', params.branchId);
      const row = await ctx.db.one<ProfileRow>(sql`SELECT * FROM staff WHERE id = ${actor.staffId}`);
      return { profile: row ? profileView(row) : null };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/team',
    tag: 'team',
    summary: 'People, skills and rosters of an outlet',
    access: 'staff',
    params: branch,
    query: () => z.object({ from: localDate.optional() }),
    handler: async (ctx, { params, query }) => {
      if (!can(ctx, 'staff.read', params.branchId)) throw forbidden();
      const [people, skills, rules, exceptions, services] = (await ctx.db.many([
        sql`SELECT st.*, a.active, u.handle, (SELECT json_group_array(branch_id) FROM assignments WHERE resource_id = st.id AND active = 1) AS outlets FROM staff st JOIN assignments a ON a.resource_id = st.id AND a.branch_id = ${params.branchId} LEFT JOIN users u ON u.id = st.user_id ORDER BY st.status, st.name`,
        sql`SELECT id, staff_id AS staffId, service_id AS serviceId, valid_from AS validFrom, valid_to AS validTo, evidence, verified_at AS verifiedAt FROM staff_skills WHERE branch_id = ${params.branchId}`,
        sql`SELECT id, staff_id AS staffId, weekday, kind, starts, ends, valid_from AS validFrom, valid_to AS validTo FROM roster_rules WHERE branch_id = ${params.branchId} AND (valid_to IS NULL OR valid_to >= ${query.from ?? '0000-00-00'}) ORDER BY weekday, starts`,
        sql`SELECT id, staff_id AS staffId, date, kind, starts, ends, note FROM roster_exceptions WHERE branch_id = ${params.branchId} AND date >= ${query.from ?? new Date(ctx.now * 1000).toISOString().slice(0, 10)} ORDER BY date, starts`,
        sql`SELECT s.id, v.name_id, v.name_en FROM services s JOIN service_branches b ON b.service_id = s.id AND b.branch_id = ${params.branchId}
            JOIN service_versions v ON v.id = (SELECT id FROM service_versions WHERE service_id = s.id AND state = 'published' ORDER BY effective_at DESC, number DESC LIMIT 1)
            WHERE s.status = 'published' ORDER BY v.name_id LIMIT 300`,
      ])) as [ProfileRow[], unknown[], unknown[], unknown[], { id: string; name_id: string; name_en: string }[]];
      return {
        services: services.map((s) => ({ id: s.id, name: { id: s.name_id, en: s.name_en } })),
        people: people.map((s) => ({
          ...profileView(s),
          outlets: json<string[]>(s.outlets as string, []),
          status: s.status,
          active: s.active === 1,
          lastDay: s.last_day,
          linked: s.user_id !== null,
          // The sign-in address is for those who manage the team. Others see that an account exists.
          handle: can(ctx, 'staff.manage', params.branchId) ? s.handle : null,
        })),
        skills,
        rules,
        exceptions,
      };
    },
  });

  const profile = lazy(() =>
    obj({
      name: required(80),
      slug: slug(),
      titleId: text(80).default(''),
      titleEn: text(80).default(''),
      bioId: text(1500).default(''),
      bioEn: text(1500).default(''),
      languages: z.array(required(30)).max(10).default([]),
      specialties: z.array(required(60)).max(12).default([]),
    }),
  );

  write(app, {
    path: '/v1/branches/:branchId/team',
    tag: 'team',
    summary: 'Add a team member. Their public profile starts hidden',
    access: 'staff',
    params: branch,
    body: profile,
    handler: async (ctx, { params, body: b }) => {
      need(ctx, 'staff.manage', params.branchId);
      const staffId = newId('st');
      return {
        status: 201,
        body: { id: staffId },
        write: [
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM staff WHERE slug = ${b.slug})`),
          insert('resources', { id: staffId, kind: 'person', name: b.name }),
          insert('assignments', { branch_id: params.branchId, resource_id: staffId }),
          insert('staff', {
            id: staffId,
            name: b.name,
            slug: b.slug,
            title_id: b.titleId,
            title_en: b.titleEn,
            bio_id: b.bioId,
            bio_en: b.bioEn,
            languages: JSON.stringify(b.languages),
            specialties: JSON.stringify(b.specialties),
          }),
          bumpSchedule(),
        ],
        audit: { action: 'staff.create', target: staffId, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id',
    method: 'put',
    tag: 'team',
    summary: 'Update a profile. Practitioners may edit their own; publishing needs a manager',
    access: 'staff',
    params: one,
    body: () => obj({ profile: profile(), profileState: z.enum(['draft', 'published']), version }),
    handler: async (ctx, { params, body }) => {
      const manager = can(ctx, 'staff.manage', params.branchId);
      if (!manager && !(can(ctx, 'profile.own', params.branchId) && staff(ctx).staffId === params.id)) throw forbidden();
      const p = body.profile;
      return {
        body: { version: body.version + 1 },
        write: [
          inBranch(params.branchId, params.id),
          guard('slug_taken', sql`NOT EXISTS (SELECT 1 FROM staff WHERE slug = ${p.slug} AND id <> ${params.id})`),
          guard('stale_version', sql`(SELECT version FROM staff WHERE id = ${params.id}) = ${body.version}`),
          // An edit by the practitioner goes back to draft until a manager approves the wording.
          sql`UPDATE staff SET name = ${p.name}, slug = ${p.slug}, title_id = ${p.titleId}, title_en = ${p.titleEn}, bio_id = ${p.bioId}, bio_en = ${p.bioEn},
            languages = ${JSON.stringify(p.languages)}, specialties = ${JSON.stringify(p.specialties)}, profile_state = ${manager ? body.profileState : 'draft'}, version = version + 1 WHERE id = ${params.id}`,
          sql`UPDATE resources SET name = ${p.name} WHERE id = ${params.id}`,
        ],
        audit: { action: 'staff.profile', target: params.id, branchId: params.branchId, detail: { state: manager ? body.profileState : 'draft' } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/assign',
    tag: 'team',
    summary: 'Let an existing team member also work in this outlet, or pause them here',
    access: 'staff',
    params: one,
    body: () => obj({ active: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'staff.manage', params.branchId);
      const mine = branchesFor(ctx, 'staff.manage');
      const visits = body.active ? [] : await affectedVisits(ctx, { branchId: params.branchId, resourceId: params.id, from: ctx.now, to: FAR });
      return {
        body: { affected: visits },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM staff WHERE id = ${params.id} AND status = 'active')`),
          // Ids are public in the catalogue, so a manager may only add people from the outlets they run.
          ...(mine
            ? [guard('not_found', sql`EXISTS (SELECT 1 FROM assignments WHERE resource_id = ${params.id} AND branch_id IN (SELECT value FROM json_each(${JSON.stringify(mine)})))`)]
            : []),
          sql`INSERT INTO assignments (branch_id, resource_id, active) VALUES (${params.branchId}, ${params.id}, ${body.active ? 1 : 0}) ON CONFLICT DO UPDATE SET active = excluded.active`,
          // Each pause starts a new list. A fixed source would keep visits off it that were settled in an earlier one.
          settle(
            ctx,
            body.active ? 'returned' : 'date_changed',
            sql`branch_id = ${params.branchId} AND resource_id = ${params.id} AND reason = 'roster' AND source >= 'assignment:' AND source < 'assignment;'`,
          ),
          ...flag(params.branchId, visits, 'roster', `assignment:${newId('asg')}`),
          bumpSchedule(),
        ],
        audit: { action: 'staff.assign', target: params.id, branchId: params.branchId, detail: body },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/skills',
    method: 'put',
    tag: 'team',
    summary: 'Replace verified skills. Future visits that lose cover are flagged',
    access: 'staff',
    params: one,
    body: () => obj({ skills: z.array(obj({ serviceId: id, validFrom: localDate, validTo: localDate.nullable().default(null), evidence: text(200).default('') })).max(200) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'staff.manage', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const before = await ctx.db.all<{ service_id: string; valid_to: string | null }>(
        sql`SELECT service_id, valid_to FROM staff_skills WHERE staff_id = ${params.id} AND branch_id = ${b.id}`,
      );
      const flags = [];
      const today = toLocal(ctx.now, b.time_zone).date;
      // Skills that stay as they were keep the answers already given to their visits.
      const services = [...new Set([...before.map((s) => s.service_id), ...body.skills.map((s) => s.serviceId)])].filter((k) => {
        const [old, now] = [before.find((s) => s.service_id === k), body.skills.find((s) => s.serviceId === k)];
        return !old || !now || old.valid_to !== now.validTo;
      });
      const judged = services.filter((k) => !body.skills.some((s) => s.serviceId === k && s.validFrom > today));
      const source = `${params.id}:`;
      const change = newId('skc');
      for (const serviceId of services) {
        const now = body.skills.find((s) => s.serviceId === serviceId);
        const from = now ? (now.validTo ? dayBounds(now.validTo, b.time_zone).end : null) : ctx.now;
        if (from === null) continue;
        const visits = await affectedVisits(ctx, { branchId: b.id, resourceId: params.id, serviceId, from, to: FAR });
        flags.push(...flag(b.id, visits, 'skill', `${source}${serviceId}:${change}`));
      }
      return {
        body: { ok: true },
        write: [
          inBranch(b.id, params.id),
          sql`DELETE FROM staff_skills WHERE staff_id = ${params.id} AND branch_id = ${b.id}`,
          ...insertMany(
            'staff_skills',
            ['id', 'staff_id', 'service_id', 'branch_id', 'valid_from', 'valid_to', 'evidence', 'verified_by'],
            body.skills.map((s) => [newId('skl'), params.id, s.serviceId, b.id, s.validFrom, s.validTo, s.evidence, actor.userId]),
          ),
          // Services given back, or lost again, are judged afresh. Those lost earlier stay on the list.
          settle(
            ctx,
            'skill_changed',
            sql`branch_id = ${b.id} AND resource_id = ${params.id} AND reason = 'skill' AND EXISTS (SELECT 1 FROM json_each(${JSON.stringify(judged)}) j WHERE substr(source || ':', 1, length(${source}) + length(j.value) + 1) = ${source} || j.value || ':')`,
          ),
          ...flags,
          bumpSchedule(),
        ],
        audit: { action: 'staff.skills', target: params.id, branchId: b.id, detail: { count: body.skills.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/roster',
    method: 'put',
    tag: 'team',
    summary: 'Set the recurring week from a date onwards. Split shifts and breaks are separate rows',
    access: 'staff',
    params: one,
    body: () =>
      obj({
        from: localDate,
        rules: z.array(obj({ weekday: z.number().int().min(0).max(6), kind: z.enum(['work', 'break', 'training']), starts: minuteOfDay, ends: minuteOfDay })).max(60),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'roster.manage', params.branchId);
      for (const r of body.rules) {
        if (r.starts >= r.ends) throw invalid('hours_order');
        if (r.kind !== 'work' && !body.rules.some((w) => w.kind === 'work' && w.weekday === r.weekday && w.starts <= r.starts && r.ends <= w.ends))
          throw invalid('break_outside_shift');
        if (r.kind === 'work' && body.rules.some((o) => o !== r && o.kind === 'work' && o.weekday === r.weekday && o.starts < r.ends && r.starts < o.ends))
          throw invalid('hours_overlap');
      }
      const b = await getBranch(ctx, params.branchId);
      const horizon = addDays(body.from, 180);
      const rosters = await loadRosters(ctx, [params.id], body.from, horizon);
      const before = { ...rosters };
      rosters.rules = [
        ...rosters.rules.filter((r) => r.branchId !== b.id),
        ...body.rules.map((r) => ({ ...r, staffId: params.id, branchId: b.id, validFrom: body.from, validTo: null })),
      ];
      // Two weeks show every weekday next to every other outlet. Outlets may lie in different time zones.
      const clash = doubleBooked(rosters, params.id, b.id, datesBetween(body.from, addDays(body.from, 13)));
      if (clash) throw invalid('roster_other_outlet', { date: clash });
      const visits = uncovered(rosters, b.id, await personClaims(ctx, b.id, [params.id], dayBounds(body.from, b.time_zone).start, dayBounds(horizon, b.time_zone).end));
      const source = newId('rst');
      const about = { kind: 'shift_usual', from: body.from, to: body.from } as const;
      const news = await tellHours(ctx, b, [params.id], before, rosters, about, fortnight(ctx, b, body.from));
      const dayBefore = new Date(Date.parse(`${body.from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      return {
        body: { ok: true, affected: visits },
        write: [
          inBranch(params.branchId, params.id),
          sql`DELETE FROM roster_rules WHERE staff_id = ${params.id} AND branch_id = ${params.branchId} AND valid_from >= ${body.from}`,
          sql`UPDATE roster_rules SET valid_to = ${dayBefore} WHERE staff_id = ${params.id} AND branch_id = ${params.branchId} AND (valid_to IS NULL OR valid_to >= ${body.from})`,
          ...insertMany(
            'roster_rules',
            ['id', 'branch_id', 'staff_id', 'weekday', 'kind', 'starts', 'ends', 'valid_from'],
            body.rules.map((r) => [newId('ros'), params.branchId, params.id, r.weekday, r.kind, r.starts, r.ends, body.from]),
          ),
          settle(
            ctx,
            'roster_changed',
            sql`resource_id = ${params.id} AND branch_id = ${b.id} AND reason = 'roster' AND visit_id IN (SELECT id FROM visits WHERE starts >= ${dayBounds(body.from, b.time_zone).start})`,
          ),
          ...flag(b.id, visits, 'roster', source),
          bumpSchedule(),
          ...news,
        ],
        audit: { action: 'roster.week', target: params.id, branchId: params.branchId, detail: { from: body.from, affected: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/exceptions',
    tag: 'team',
    summary: 'Replace one date in the roster, for example a day off or a changed shift',
    access: 'staff',
    params: one,
    body: () =>
      obj({
        date: localDate,
        entries: z.array(obj({ kind: z.enum(['work', 'break', 'training', 'off']), starts: minuteOfDay, ends: minuteOfDay, note: text(120).default('') })).max(8),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'roster.manage', params.branchId);
      if (body.entries.some((e) => e.starts >= e.ends)) throw invalid('hours_order');
      const b = await getBranch(ctx, params.branchId);
      const day = dayBounds(body.date, b.time_zone);
      const rosters = await loadRosters(ctx, [params.id], addDays(body.date, -1), addDays(body.date, 1));
      const before = { ...rosters };
      rosters.exceptions = [
        ...rosters.exceptions.filter((e) => e.branchId !== b.id || e.date !== body.date),
        ...body.entries.map((e) => ({ ...e, id: '', staffId: params.id, branchId: b.id, date: body.date })),
      ];
      if (doubleBooked(rosters, params.id, b.id, [body.date])) throw invalid('roster_other_outlet', { date: body.date });
      // Visits that no longer sit inside working time, breaks included, need a decision.
      const visits = uncovered(rosters, b.id, await personClaims(ctx, b.id, [params.id], day.start, day.end)).filter((v) => toLocal(v.from, b.time_zone).date === body.date);
      const source = newId('rst');
      const news = await tellHours(ctx, b, [params.id], before, rosters, { kind: 'shift_day', from: body.date, to: body.date }, [body.date]);
      return {
        body: { affected: visits },
        write: [
          inBranch(b.id, params.id),
          sql`DELETE FROM roster_exceptions WHERE staff_id = ${params.id} AND branch_id = ${b.id} AND date = ${body.date}`,
          ...insertMany(
            'roster_exceptions',
            ['id', 'branch_id', 'staff_id', 'date', 'kind', 'starts', 'ends', 'note'],
            body.entries.map((e) => [newId('rex'), b.id, params.id, body.date, e.kind, e.starts, e.ends, e.note]),
          ),
          settle(
            ctx,
            'roster_changed',
            sql`resource_id = ${params.id} AND branch_id = ${b.id} AND reason = 'roster' AND visit_id IN (SELECT id FROM visits WHERE starts >= ${day.start} AND starts < ${day.end})`,
          ),
          ...flag(b.id, visits, 'roster', source),
          bumpSchedule(),
          ...news,
        ],
        audit: { action: 'roster.exception', target: params.id, branchId: b.id, detail: { date: body.date, affected: visits.length } },
      };
    },
  });

  // ---- Chairs, basins, rooms and devices ----
  read(app, {
    path: '/v1/branches/:branchId/units',
    tag: 'units',
    summary: 'Chairs, basins, rooms and devices, with current downtime',
    access: 'staff',
    params: branch,
    handler: async (ctx, { params }) => {
      need(ctx, 'branch.read', params.branchId);
      const [units, blocks] = (await ctx.db.many([
        sql`SELECT r.id, r.kind, r.name, r.capabilities, r.condition, r.sort, r.version, a.active,
              (SELECT COUNT(*) FROM resets x WHERE x.resource_id = r.id AND x.state = 'open' AND x.mandatory = 1) AS resets
            FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = ${params.branchId} WHERE r.kind <> 'person' AND r.condition <> 'retired' ORDER BY r.kind, r.sort, r.name`,
        sql`SELECT k.id, k.resource_id AS resourceId, k.kind, k.starts, k.ends, k.reason FROM blocks k JOIN resources r ON r.id = k.resource_id
            WHERE k.branch_id = ${params.branchId} AND k.released_at IS NULL AND k.ends > ${ctx.now} AND r.kind <> 'person' ORDER BY k.starts`,
      ])) as [Record<string, string | number>[], unknown[]];
      return { units: units.map((u) => ({ ...u, capabilities: json<string[]>(u.capabilities as string, []), active: u.active === 1 })), blocks };
    },
  });

  const unit = lazy(() =>
    obj({
      kind: z.enum(['chair', 'basin', 'station', 'room', 'device']),
      name: required(60),
      capabilities: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      sort: z.number().int().min(0).max(999).default(0),
    }),
  );
  write(app, {
    path: '/v1/branches/:branchId/units',
    tag: 'units',
    summary: 'Add one bookable unit. A station for three people is three units',
    access: 'staff',
    params: branch,
    body: unit,
    handler: async (ctx, { params, body }) => {
      need(ctx, 'equipment.manage', params.branchId);
      const unitId = newId('unit');
      return {
        status: 201,
        body: { id: unitId },
        write: [
          insert('resources', { id: unitId, kind: body.kind, name: body.name, capabilities: JSON.stringify(body.capabilities), sort: body.sort }),
          insert('assignments', { branch_id: params.branchId, resource_id: unitId }),
          bumpSchedule(),
        ],
        audit: { action: 'unit.create', target: unitId, branchId: params.branchId, detail: { kind: body.kind } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/units/:id',
    method: 'put',
    tag: 'units',
    summary: 'Rename a unit, change what it can do, or retire it',
    access: 'staff',
    params: one,
    body: () =>
      obj({
        name: required(60),
        capabilities: z.array(z.string().trim().min(1).max(40)).max(12),
        sort: z.number().int().min(0).max(999),
        retired: z.boolean().default(false),
        version,
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'equipment.manage', params.branchId);
      const visits = body.retired ? await affectedVisits(ctx, { branchId: params.branchId, resourceId: params.id, from: ctx.now, to: FAR }) : [];
      return {
        body: { version: body.version + 1, affected: visits },
        write: [
          inBranch(params.branchId, params.id),
          guard('stale_version', sql`(SELECT version FROM resources WHERE id = ${params.id} AND kind <> 'person') = ${body.version}`),
          sql`UPDATE resources SET name = ${body.name}, capabilities = ${JSON.stringify(body.capabilities)}, sort = ${body.sort}, condition = CASE WHEN ${body.retired ? 1 : 0} THEN 'retired' ELSE condition END, version = version + 1 WHERE id = ${params.id}`,
          ...(body.retired ? [flagResource({ resourceId: params.id, from: ctx.now, to: FAR, reason: 'maintenance', source: `retired:${params.id}` })] : []),
          bumpSchedule(),
        ],
        audit: { action: 'unit.update', target: params.id, branchId: params.branchId, detail: { retired: body.retired } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/blocks',
    tag: 'units',
    summary: 'Take a person or unit out of the calendar for a time, with a reason',
    access: 'staff',
    params: branch,
    body: () => obj({ resourceId: id, kind: z.enum(['maintenance', 'manual']), starts: instant, ends: instant, reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, body.kind === 'maintenance' ? 'equipment.manage' : 'visits.override', params.branchId);
      if (body.starts >= body.ends) throw invalid('date_order');
      const visits = await affectedVisits(ctx, { branchId: params.branchId, resourceId: body.resourceId, from: body.starts, to: body.ends });
      const blockId = newId('blk');
      return {
        status: 201,
        body: { id: blockId, affected: visits },
        write: [
          inBranch(params.branchId, body.resourceId),
          insert('blocks', {
            id: blockId,
            branch_id: params.branchId,
            resource_id: body.resourceId,
            kind: body.kind,
            starts: body.starts,
            ends: body.ends,
            reason: body.reason,
            created_by: actor.userId,
          }),
          flagResource({
            resourceId: body.resourceId,
            from: Math.max(body.starts, ctx.now),
            to: body.ends,
            reason: body.kind === 'maintenance' ? 'maintenance' : 'roster',
            source: blockId,
          }),
          bumpSchedule(),
        ],
        audit: { action: 'block.create', target: blockId, branchId: params.branchId, detail: { resourceId: body.resourceId, affected: visits.length } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/blocks/:id/release',
    tag: 'units',
    summary: 'Put a person or unit back into the calendar',
    access: 'staff',
    params: one,
    handler: async (ctx, { params }) => {
      if (!can(ctx, 'equipment.manage', params.branchId)) throw forbidden();
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM blocks WHERE id = ${params.id} AND branch_id = ${params.branchId} AND released_at IS NULL AND kind <> 'leave')`),
          sql`UPDATE blocks SET released_at = ${ctx.now} WHERE id = ${params.id}`,
          sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'released' WHERE source = ${params.id} AND state = 'open'`,
          bumpSchedule(),
        ],
        audit: { action: 'block.release', target: params.id, branchId: params.branchId },
      };
    },
  });
}
