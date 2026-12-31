import { dayBounds, toInstant, toLocal, weekday } from '@tbl/domain';
import * as z from 'zod';
import { can, need } from '../../core/context.ts';
import { json, sql } from '../../core/db.ts';
import { invalid } from '../../core/errors.ts';
import { type App, id, localDate, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { versionsById } from '../catalog.ts';
import { onShift } from '../operations/cover.ts';
import { getItems, localDay, type VisitRow } from '../visits.ts';
import { careOpen, workVisit } from './access.ts';
import { changesOf, changeView } from './changes.ts';
import { aftercare } from './client-side.ts';
import { currentConsents } from './consents.ts';
import { photoState } from './photos.ts';
import { publicQuestions, type Question } from './questions.ts';
import { readiness, readinessFor } from './readiness.ts';
import { stagesOf } from './stages.ts';

interface StageNow {
  id: string;
  en: string;
  plannedMinutes: number;
  handsOn: number;
  startedAt: number | null;
  pausedAt: number | null;
  pausedSeconds: number;
}
const stageNow = (text: string | null) => {
  const s = json<StageNow | null>(text ?? 'null', null);
  return s && { ...s, handsOn: s.handsOn === 1 };
};

export function dayRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/my-day',
    tag: 'care',
    summary: 'The signed-in practitioner’s own visits, units and breaks for one day',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => z.object({ date: localDate.optional() }),
    handler: async (ctx, { params, query }) => {
      const actor = need(ctx, 'visits.own', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const date = query.date ?? toLocal(ctx.now, b.time_zone).date;
      if (!actor.staffId) return { asOf: ctx.now, date, timeZone: b.time_zone, linked: false, visits: [], breaks: [], shift: [], next: null };
      const { start, end } = dayBounds(date, b.time_zone);
      const me = actor.staffId;
      const [rows, items, units, notes, roster] = (await ctx.db.many([
        sql`SELECT v.id, v.code, v.state, v.starts, v.ends, v.version, v.client_id, v.request_note, v.started_at, v.expected_at, c.name AS client,
              v.client_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM visits p WHERE p.client_id = v.client_id AND p.starts < v.starts AND p.state = 'completed') AS first,
              (SELECT COUNT(*) FROM visit_changes g WHERE g.visit_id = v.id AND g.state = 'proposed') AS offers,
              -- Two people can work on one client at the same time. This person's own step comes first.
              CASE WHEN v.state = 'in_service' THEN (SELECT json_object('id', s.name_id, 'en', s.name_en, 'plannedMinutes', s.planned_minutes, 'handsOn', s.hands_on, 'startedAt', s.started_at, 'pausedAt', s.paused_at, 'pausedSeconds', s.paused_seconds)
                FROM visit_stages s JOIN visit_items i ON i.id = s.item_id WHERE s.visit_id = v.id AND s.state IN ('active','paused') ORDER BY i.staff_id = ${me} DESC, s.seq LIMIT 1) END AS stage
            FROM visits v LEFT JOIN clients c ON c.id = v.client_id
            WHERE v.id IN (SELECT i.visit_id FROM visit_items i WHERE i.staff_id = ${me} AND i.starts >= ${start - 43_200} AND i.starts < ${end + 43_200})
              AND +v.branch_id = ${b.id} AND +v.starts >= ${start - 43_200} AND +v.starts < ${end} AND v.ends > ${start} AND +v.state IN ('confirmed','arrived','in_service','completed') LIMIT 60`,
        sql`SELECT i.visit_id, i.title_id, i.title_en, i.starts, i.ends FROM visit_items i JOIN visits v ON v.id = i.visit_id
            WHERE i.staff_id = ${me} AND i.starts >= ${start - 43_200} AND i.starts < ${end} AND v.branch_id = ${b.id} AND v.state IN ('confirmed','arrived','in_service','completed') ORDER BY i.starts LIMIT 200`,
        // Places of this person's own services stay reserved until `until`. What lies past the service is the clean-up.
        sql`SELECT c.visit_id, r.name, r.kind, CASE WHEN c.item_id = i.id THEN c.ends END AS until FROM visit_items i JOIN visits v ON v.id = i.visit_id AND v.ends > ${start} CROSS JOIN claims c ON c.visit_id = v.id JOIN resources r ON r.id = c.resource_id AND r.kind <> 'person'
            WHERE i.staff_id = ${me} AND i.starts >= ${start - 43_200} AND i.starts < ${end} LIMIT 300`,
        sql`SELECT h.visit_id, h.note, s.name FROM stage_handoffs h JOIN visit_items i ON i.id = h.item_id AND i.staff_id = ${me} LEFT JOIN staff s ON s.id = h.from_staff_id WHERE h.to_staff_id = ${me} AND h.at > ${start - 86_400 * 14} AND h.note <> '' ORDER BY h.at LIMIT 50`,
        sql`SELECT kind, starts, ends FROM roster_exceptions WHERE branch_id = ${b.id} AND staff_id = ${me} AND date = ${date}
            UNION ALL SELECT kind, starts, ends FROM roster_rules WHERE branch_id = ${b.id} AND staff_id = ${me} AND weekday = ${weekday(date)} AND valid_from <= ${date} AND (valid_to IS NULL OR valid_to >= ${date})
              AND NOT EXISTS (SELECT 1 FROM roster_exceptions WHERE branch_id = ${b.id} AND staff_id = ${me} AND date = ${date}) ORDER BY starts`,
      ])) as [
        (Pick<VisitRow, 'id' | 'code' | 'state' | 'starts' | 'ends' | 'version' | 'client_id' | 'request_note' | 'started_at' | 'expected_at'> & {
          client: string | null;
          first: number;
          offers: number;
          stage: string | null;
        })[],
        { visit_id: string; title_id: string; title_en: string; starts: number; ends: number }[],
        { visit_id: string; name: string; kind: string; until: number | null }[],
        { visit_id: string; note: string; name: string | null }[],
        { kind: string; starts: number; ends: number }[],
      ];
      // Sorted here because the database counts every row it sorts as read once more.
      rows.sort((a, z) => a.starts - z.starts);
      units.sort((a, z) => a.kind.localeCompare(z.kind) || a.name.localeCompare(z.name));
      const active = rows.filter((v) => v.state !== 'completed');
      const ready = await readinessFor(ctx, active);
      const span = (r: { starts: number; ends: number }) => ({ start: toInstant(date, r.starts, b.time_zone), end: toInstant(date, r.ends, b.time_zone) });
      // Only an empty day asks what comes after it.
      const next = rows.length
        ? null
        : await ctx.db.one<{ at: number }>(
            sql`SELECT i.starts AS at FROM visit_items i CROSS JOIN visits v ON v.id = i.visit_id AND +v.branch_id = ${b.id} AND +v.state = 'confirmed'
                WHERE i.staff_id = ${me} AND i.starts >= ${Math.max(end, ctx.now)} ORDER BY i.starts LIMIT 1`,
          );
      return {
        asOf: ctx.now,
        date,
        timeZone: b.time_zone,
        linked: true,
        next: next?.at ?? null,
        visits: rows.map((v) => {
          const own = items.filter((i) => i.visit_id === v.id);
          const checks = ready.get(v.id)?.checks ?? [];
          const ends = Math.max(...own.map((i) => i.ends), own[0]?.ends ?? v.ends);
          const until = Math.max(ends, ...units.filter((u) => u.visit_id === v.id).map((u) => u.until ?? 0));
          return {
            id: v.id,
            code: v.code,
            state: v.state,
            client: v.client,
            /** No finished visit before this one, at any outlet, as far as the app knows. */
            first: Boolean(v.first),
            expectedAt: v.state === 'confirmed' ? v.expected_at : null,
            starts: own[0]?.starts ?? v.starts,
            ends,
            buffer: until > ends ? { start: ends, end: until } : null,
            services: own.map((i) => ({ id: i.title_id, en: i.title_en })),
            units: [...new Set(units.filter((u) => u.visit_id === v.id).map((u) => u.name))],
            requestNote: v.request_note,
            handover: notes.filter((n) => n.visit_id === v.id).map((n) => ({ from: n.name, note: n.note })),
            stage: stageNow(v.stage),
            offers: v.offers,
            ready: ready.get(v.id)?.ready ?? true,
            open: checks.filter((c) => c.status !== 'ok' && !c.overridden).map((c) => ({ title: c.title, status: c.status })),
          };
        }),
        breaks: roster.filter((r) => r.kind === 'break' || r.kind === 'training').map((r) => ({ kind: r.kind, ...span(r) })),
        shift: roster.filter((r) => r.kind === 'work').map(span),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/care/visits/:id',
    tag: 'care',
    summary: 'The work screen of one visit, for its practitioner or a supervisor. Private notes are read separately',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    handler: async (ctx, { params }) => {
      const { visit: v, actor, mine } = await workVisit(ctx, params.branchId, params.id);
      if (v.state === 'held' || v.state === 'expired') throw invalid('visit_closed');
      const b = await getBranch(ctx, v.branch_id);
      const [items, stages, r, changes, consents, photos, care, rest] = await Promise.all([
        getItems(ctx, v.id),
        stagesOf(ctx, v.id),
        readiness(ctx, v),
        changesOf(ctx, v.id),
        currentConsents(ctx, v.client_id),
        photoState(ctx, v.branch_id),
        aftercare(ctx, v, b),
        ctx.db.many([
          sql`SELECT name, locale FROM clients WHERE id = ${v.client_id}`,
          sql`SELECT key, value FROM client_preferences WHERE client_id = ${v.client_id}`,
          sql`SELECT c.resource_id AS id, r.name, r.kind, r.condition, MIN(c.starts) AS starts, MAX(c.ends) AS ends,
                EXISTS (SELECT 1 FROM resets x WHERE x.resource_id = c.resource_id AND x.state = 'open' AND x.mandatory = 1) AS waiting
              FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ${v.id} AND r.kind <> 'person' GROUP BY c.resource_id ORDER BY MIN(c.starts)`,
          sql`SELECT h.at, h.note, f.name AS fromName, t.name AS toName FROM stage_handoffs h LEFT JOIN staff f ON f.id = h.from_staff_id JOIN staff t ON t.id = h.to_staff_id WHERE h.visit_id = ${v.id} ORDER BY h.at LIMIT 20`,
          sql`SELECT MIN(c.starts) AS at FROM visit_items i JOIN claims c ON c.resource_id = i.staff_id JOIN visits w ON w.id = c.visit_id AND w.state IN ('confirmed','arrived')
              WHERE i.visit_id = ${v.id} AND c.visit_id <> ${v.id} AND c.starts >= ${v.starts} AND c.ends > ${ctx.now}`,
          sql`SELECT o.reason, o.at, u.name AS person FROM start_overrides o LEFT JOIN users u ON u.id = substr(o.actor, 7) AND o.actor = 'staff:' || u.id WHERE o.visit_id = ${v.id} ORDER BY o.at DESC LIMIT 5`,
          sql`SELECT DISTINCT s.id, s.name, k.service_id AS serviceId, k.valid_from AS validFrom, k.valid_to AS validTo FROM visit_items i CROSS JOIN staff_skills k ON k.service_id = i.service_id JOIN staff s ON s.id = k.staff_id AND s.status = 'active'
              WHERE i.visit_id = ${v.id} AND k.branch_id = ${v.branch_id} ORDER BY s.name LIMIT 100`,
          sql`SELECT s.id FROM staff s JOIN users u ON u.id = s.user_id AND u.status = 'active' JOIN grants g ON g.user_id = u.id AND g.role = 'practitioner' AND g.branch_id = ${v.branch_id}
              WHERE s.id IN (SELECT staff_id FROM visit_items WHERE visit_id = ${v.id})`,
        ]),
      ]);
      const [client, preferences, units, handoffs, next, overrides, colleagues, able] = rest as [
        { name: string; locale: string }[],
        { key: string; value: string }[],
        { waiting: number; condition: string }[],
        { note: string }[],
        { at: number | null }[],
        unknown[],
        { id: string; name: string; serviceId: string; validFrom: string; validTo: string | null }[],
        { id: string }[],
      ];
      const [versions, team] = await Promise.all([
        versionsById(ctx, [...new Set(items.map((i) => i.service_version_id))]),
        ctx.db.all<{ id: string; questions: string }>(
          sql`SELECT id, questions FROM form_templates WHERE audience = 'team' AND id IN (SELECT value FROM json_each(${JSON.stringify(r.checks.map((c) => c.templateId))}))`,
        ),
      ]);
      // The same local day a hand-off is checked against.
      const on = localDay({ starts: Math.max(ctx.now, v.starts) }, b.time_zone);
      // Someone off shift can still take over, so this only sorts and labels the list. It looks at the time that is left.
      const left = (i: { starts: number; ends: number }) => ({ from: Math.max(ctx.now, i.starts), to: Math.max(ctx.now + 60, i.ends) });
      const shifts = await Promise.all(
        items.map((i) => {
          const ids = ['confirmed', 'arrived', 'in_service'].includes(v.state) ? colleagues.filter((c) => c.serviceId === i.service_id).map((c) => c.id) : [];
          return onShift(ctx, v.branch_id, b.time_zone, ids, left(i).from, left(i).to);
        }),
      );
      const own = (staffId: string | null) => mine && staffId === actor.staffId;
      const privateOpen = mine && careOpen(v, ctx.now);
      return {
        now: ctx.now,
        timeZone: b.time_zone,
        id: v.id,
        code: v.code,
        state: v.state,
        version: v.version,
        starts: v.starts,
        ends: v.ends,
        startedAt: v.started_at,
        completedAt: v.completed_at,
        correctiveOf: v.corrective_of,
        mine,
        supervisor: can(ctx, 'stages.supervise', v.branch_id),
        privateOpen,
        clientId: v.client_id,
        client: client[0]?.name ?? null,
        requestNote: v.request_note,
        // Outside the visit itself, and for supervisors, only what helps to greet and seat someone.
        preferences: preferences.filter((p) => privateOpen || ['communication', 'accessibility', 'quiet'].includes(p.key)),
        price: { total: v.quote_total, max: v.quote_max, state: v.price_state },
        items: items.map((i, n) => ({
          id: i.id,
          serviceId: i.service_id,
          title: { id: i.title_id, en: i.title_en },
          staffId: i.staff_id,
          staff: i.staff_name,
          mine: own(i.staff_id),
          /** Without an account as a practitioner here, this person cannot start or record the visit. */
          signsIn: able.some((x) => x.id === i.staff_id),
          starts: i.starts,
          ends: i.ends,
          price: i.price,
          priceMax: i.price_max,
          priceType: i.price_type,
          options: (versions.find((x) => x.id === i.service_version_id)?.options ?? []).map((o) => ({
            id: o.id,
            name: { id: o.nameId, en: o.nameEn },
            priceDelta: o.priceDelta,
            minutesDelta: o.minutesDelta,
            chosen: json<string[]>(i.options, []).includes(o.id),
          })),
          colleagues: colleagues
            .filter((c) => c.serviceId === i.service_id && c.id !== i.staff_id && c.validFrom <= on && (!c.validTo || c.validTo >= on))
            .map((c) => ({ id: c.id, name: c.name, onShift: shifts[n]?.has(c.id) ?? false }))
            .sort((x, y) => Number(y.onShift) - Number(x.onShift)),
        })),
        stages: stages.map((s) => ({
          id: s.id,
          itemId: s.item_id,
          kind: s.kind,
          name: { id: s.name_id, en: s.name_en },
          plannedMinutes: s.planned_minutes,
          handsOn: s.hands_on === 1,
          state: s.state,
          staff: s.staff_name,
          startedAt: s.started_at,
          pausedAt: s.paused_at,
          pausedSeconds: s.paused_seconds,
          completedAt: s.completed_at,
          version: s.version,
        })),
        ready: r.ready,
        checks: r.checks.map((c) => ({ ...c, questions: c.audience === 'team' ? publicQuestions(json<Question[]>(team.find((t) => t.id === c.templateId)?.questions, [])) : [] })),
        overrides,
        units: units.map((u) => ({ ...u, waiting: u.waiting === 1 })),
        // What a colleague wrote may be private, so a supervisor only learns who took over.
        handoffs: handoffs.map((h) => ({ ...h, note: privateOpen ? h.note : '' })),
        nextAt: next[0]?.at ?? null,
        changes: changes.map(changeView),
        photos: { state: photos, allowed: consents.get('private_photo')?.granted ?? null },
        aftercare: care,
        homeNote: v.home_note,
        returnDays: v.return_days,
      };
    },
  });
}
