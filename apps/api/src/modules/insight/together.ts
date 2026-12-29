import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { rangeOf, rangeQuery } from './range.ts';

/** Two services that met once met by chance. */
const ENOUGH = 3;
const MOST = 30;

export function togetherRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/reports/together',
    tag: 'reports',
    summary: 'Services that clients combine in one finished visit, up to 92 days',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: rangeQuery,
    handler: async (ctx, { params, query }) => {
      need(ctx, 'reports.capacity', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const r = rangeOf(b, query, 92);
      // Visits with the same services arrive as one row, so the pairs are counted here, which reads a third of what grouping all items by visit does.
      const rows = await ctx.db.all<{ services: string; n: number }>(sql`
        SELECT services, COUNT(*) AS n FROM (
          SELECT (SELECT json_group_array(DISTINCT t.service_id) FROM visit_items t WHERE t.visit_id = v.id) AS services FROM visits v
          WHERE v.branch_id = ${b.id} AND v.starts >= ${r.start} AND v.starts < ${r.end} AND v.state = 'completed' AND v.source <> 'corrective')
        GROUP BY services`);
      const alone = new Map<string, number>();
      const pairs = new Map<string, { a: string; b: string; n: number }>();
      let visits = 0;
      let several = 0;
      for (const row of rows) {
        const ids = (JSON.parse(row.services) as string[]).sort();
        visits += row.n;
        if (ids.length > 1) several += row.n;
        for (const [i, one] of ids.entries()) {
          alone.set(one, (alone.get(one) ?? 0) + row.n);
          for (const two of ids.slice(i + 1)) {
            const key = `${one} ${two}`;
            pairs.set(key, { a: one, b: two, n: (pairs.get(key)?.n ?? 0) + row.n });
          }
        }
      }
      const top = [...pairs.values()]
        .filter((p) => p.n >= ENOUGH)
        .sort((x, y) => y.n - x.n || (x.a + x.b < y.a + y.b ? -1 : 1))
        .slice(0, MOST);
      const names = new Map(
        (top.length
          ? await ctx.db.all<{ id: string; name_id: string; name_en: string }>(sql`
              SELECT s.value AS id, sv.name_id, sv.name_en FROM json_each(${JSON.stringify([...new Set(top.flatMap((p) => [p.a, p.b]))])}) s
              JOIN service_versions sv ON sv.id = (SELECT x.id FROM service_versions x WHERE x.service_id = s.value ORDER BY x.state = 'published' DESC, x.number DESC LIMIT 1)`)
          : []
        ).map((s) => [s.id, { id: s.name_id, en: s.name_en }]),
      );
      const service = (x: string) => ({ id: x, name: names.get(x) ?? { id: '', en: '' }, visits: alone.get(x) ?? 0 });
      return {
        asOf: ctx.now,
        enough: ENOUGH,
        visits,
        several,
        // The service that is done less often stands first: it is the one that rarely comes alone.
        pairs: top.map((p) => ({ visits: p.n, services: [service(p.a), service(p.b)].sort((x, y) => x.visits - y.visits) })),
      };
    },
  });
}
