import { dayBounds, zoneOffset } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { compose } from '../crm/shared.ts';
import { rangeOf, rangeQuery, ratio, SMALL_GROUP, todayIn } from './range.ts';

const WINDOWS = [30, 60, 90] as const;

export function retentionRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/retention',
    tag: 'reports',
    summary: 'Returning clients by month of first completed visit, rebooking, repeat services and where clients came from',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 366);
      const offset = zoneOffset(ctx.now, b.time_zone);
      // Bound numbers arrive as decimals. The cast keeps the division whole.
      const day = (column: string) => compose(`(CAST(${column} + `, sql`${offset}`, ' AS INTEGER) / 86400)');
      const today = Math.floor(dayBounds(todayIn(ctx, b.time_zone), b.time_zone).start + offset) / 86_400;
      // Only completed visits count. Work that puts an earlier visit right is not a return.
      const done = sql`SELECT client_id, completed_at FROM visits WHERE branch_id = ${b.id} AND state = 'completed' AND client_id IS NOT NULL AND source <> 'corrective'`;
      const first = compose('SELECT client_id, MIN(completed_at) AS at FROM (', done, ') GROUP BY client_id');
      const started = compose(
        'first AS (',
        first,
        sql`), mine AS (SELECT f.client_id, f.at, `,
        day('f.at'),
        sql` AS d FROM first f WHERE f.at >= ${r.start} AND f.at < ${r.end}),`,
        ' gap AS (SELECT m.client_id, m.at, m.d, (SELECT MIN(',
        day('v.completed_at'),
        sql`) FROM visits v WHERE v.branch_id = ${b.id} AND v.state = 'completed' AND v.client_id = m.client_id AND v.source <> 'corrective' AND `,
        day('v.completed_at'),
        ' > m.d) - m.d AS wait FROM mine m)',
      );
      const columns = WINDOWS.map((n) => `COALESCE(SUM(${today} - d > ${n}),0) AS m${n}, COALESCE(SUM(${today} - d > ${n} AND wait <= ${n}),0) AS r${n}`).join(', ');
      const [cohorts, sources, rebooking, repeat, channels] = (await ctx.db.many([
        compose('WITH ', started, " SELECT strftime('%Y-%m', d * 86400, 'unixepoch') AS month, COUNT(*) AS size, ", columns, ' FROM gap GROUP BY month ORDER BY month'),
        compose(
          'WITH ',
          started,
          " SELECT c.source, COALESCE(c.found_by, 'unsaid') AS found, COUNT(*) AS size, ",
          columns,
          ' FROM gap JOIN clients c ON c.id = gap.client_id GROUP BY c.source, found ORDER BY size DESC LIMIT 200',
        ),
        compose(
          sql`WITH v AS (SELECT id, client_id, COALESCE(arrived_at, starts) AS arrived, completed_at FROM visits WHERE branch_id = ${b.id} AND completed_at >= ${r.start} AND completed_at < ${r.end} AND state = 'completed' AND client_id IS NOT NULL AND source <> 'corrective')
            SELECT COUNT(DISTINCT client_id) AS eligible, COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM visits n WHERE n.client_id = v.client_id AND n.id <> v.id AND n.confirmed_at IS NOT NULL AND n.starts > v.completed_at AND n.created_at >= v.arrived AND `,
          day('n.created_at'),
          ' = ',
          day('v.completed_at'),
          ') THEN client_id END) AS booked FROM v',
        ),
        sql`SELECT i.service_id AS id, MAX(i.title_id) AS title_id, MAX(i.title_en) AS title_en, COUNT(DISTINCT v.client_id) AS clients,
              COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM visits p JOIN visit_items pi ON pi.visit_id = p.id WHERE p.branch_id = ${b.id} AND p.state = 'completed' AND p.client_id = v.client_id
                AND p.completed_at < v.completed_at AND p.source <> 'corrective' AND pi.service_id = i.service_id) THEN v.client_id END) AS again
            FROM visits v JOIN visit_items i ON i.visit_id = v.id WHERE v.branch_id = ${b.id} AND v.completed_at >= ${r.start} AND v.completed_at < ${r.end} AND v.state = 'completed' AND v.client_id IS NOT NULL AND v.source <> 'corrective'
            GROUP BY i.service_id ORDER BY clients DESC LIMIT 40`,
        sql`SELECT source, COUNT(*) AS bookings, SUM(state = 'completed') AS completed FROM visits WHERE branch_id = ${b.id} AND starts >= ${r.start} AND starts < ${r.end} AND state NOT IN ('held','expired') AND confirmed_at IS NOT NULL AND source <> 'corrective'
            GROUP BY source ORDER BY bookings DESC`,
      ])) as [
        ({ month: string; size: number } & Record<string, number>)[],
        ({ source: string; found: string; size: number } & Record<string, number>)[],
        { eligible: number; booked: number }[],
        { id: string; title_id: string; title_en: string; clients: number; again: number }[],
        { source: string; bookings: number; completed: number }[],
      ];
      // A small group could point at one person, so it shows no result.
      const returns = (c: Record<string, number | string>) =>
        WINDOWS.map((days) => {
          const observed = Number(c[`m${days}`] ?? 0);
          const small = observed > 0 && observed < SMALL_GROUP;
          return { days, observed, returned: small ? null : Number(c[`r${days}`] ?? 0), rate: small ? null : ratio(Number(c[`r${days}`] ?? 0), observed), small };
        });
      /** The same clients, counted by one of the two things known about where they came from. */
      const by = (field: 'source' | 'found') => {
        const groups = new Map<string, Record<string, number>>();
        for (const row of sources) {
          const g = groups.get(row[field]) ?? {};
          for (const n of ['size', ...WINDOWS.flatMap((d) => [`m${d}`, `r${d}`])]) g[n] = (g[n] ?? 0) + Number(row[n] ?? 0);
          groups.set(row[field], g);
        }
        return [...groups].map(([key, g]) => ({ key, size: g.size ?? 0, returns: returns(g).filter((x) => x.days === 60) })).sort((a, z) => z.size - a.size);
      };
      const all: Record<string, number> = {};
      for (const c of cohorts) for (const n of WINDOWS) for (const k of [`m${n}`, `r${n}`]) all[k] = (all[k] ?? 0) + Number(c[k] ?? 0);
      const k = rebooking[0] ?? { eligible: 0, booked: 0 };
      return {
        asOf: ctx.now,
        timeZone: b.time_zone,
        range: { from: r.from, to: r.to },
        smallGroup: SMALL_GROUP,
        firstVisits: cohorts.reduce((a, c) => a + c.size, 0),
        returns: returns(all),
        cohorts: cohorts.map((c) => ({ month: c.month, size: c.size, returns: returns(c) })),
        sources: by('source').map(({ key, ...g }) => ({ source: key, ...g })),
        found: by('found').map(({ key, ...g }) => ({ found: key, ...g })),
        rebooking: { ...k, rate: ratio(k.booked, k.eligible) },
        services: repeat.map((s) => ({
          id: s.id,
          name: { id: s.title_id, en: s.title_en },
          clients: s.clients,
          again: s.clients < SMALL_GROUP ? null : s.again,
          rate: s.clients < SMALL_GROUP ? null : ratio(s.again, s.clients),
        })),
        channels,
      };
    },
  });
}
