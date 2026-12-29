import { dayBounds, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { type App, id, read } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { publishOk } from '../crm/reviews.ts';
import { compose } from '../crm/shared.ts';

const WORDS = 5;
const WORDS_DAYS = 90;

interface Counts {
  visits: number;
  clients: number;
  chosen: number;
  again: number;
}
const NONE: Counts = { visits: 0, clients: 0, chosen: 0, again: 0 };

/** What a practitioner did this month. It holds no comparison with colleagues, and nobody else can open it. */
export function monthRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/my-month',
    tag: 'care',
    summary: 'The signed-in practitioner’s own visits and clients this month, the same days of last month, and published reviews of their visits',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    handler: async (ctx, { params }) => {
      const actor = need(ctx, 'visits.own', params.branchId);
      const b = await getBranch(ctx, params.branchId);
      const month = toLocal(ctx.now, b.time_zone).date.slice(0, 7);
      const me = actor.staffId;
      if (!me) return { linked: false, month, timeZone: b.time_zone, now: NONE, before: NONE, reviews: [] };
      const from = dayBounds(`${month}-01`, b.time_zone).start;
      const last = dayBounds(`${toLocal(from - 1, b.time_zone).date.slice(0, 7)}-01`, b.time_zone).start;
      // A short month has no 30th or 31st, so its days end where this month starts.
      const until = Math.min(from, last + (ctx.now - from));
      const [counts, reviews] = (await ctx.db.many([
        // A visit can be done before the time it was booked for, so its state decides and not its start.
        sql`WITH mine AS (
              SELECT v.id, v.client_id, v.starts, MAX(i.preferred_staff_id IS ${me}) AS chosen FROM visit_items i JOIN visits v ON v.id = i.visit_id
              WHERE i.staff_id = ${me} AND i.starts >= ${last} AND (i.starts < ${until} OR i.starts >= ${from}) AND v.branch_id = ${b.id} AND v.state = 'completed'
              GROUP BY v.id
            ), known AS (
              SELECT m.*, m.starts >= ${from} AS cur, EXISTS (SELECT 1 FROM visits p JOIN visit_items q ON q.visit_id = p.id AND q.staff_id = ${me}
                WHERE p.client_id = m.client_id AND p.starts < m.starts AND p.state = 'completed' AND p.branch_id = ${b.id}) AS back FROM mine m
            )
            SELECT cur, COUNT(*) AS visits, COUNT(DISTINCT client_id) AS clients, SUM(chosen) AS chosen, COUNT(DISTINCT CASE WHEN back THEN client_id END) AS again
            FROM known GROUP BY cur`,
        // Only what every visitor of the site can read. Private feedback goes to a manager and stays there.
        compose(
          `SELECT r.id, r.rating, r.body, r.display_name AS name, r.created_at AS at, r.reply,
            (SELECT json_group_array(json_object('id', i.title_id, 'en', i.title_en)) FROM visit_items i WHERE i.visit_id = r.visit_id AND i.staff_id = `,
          sql`${me}) AS services FROM reviews r WHERE r.branch_id = ${b.id} AND r.private = 0 AND r.state = 'approved' AND r.body <> '' AND r.created_at > ${ctx.now - WORDS_DAYS * 86_400}
            AND EXISTS (SELECT 1 FROM visit_items i WHERE i.visit_id = r.visit_id AND i.staff_id = ${me}) AND `,
          `${publishOk('r')} ORDER BY r.created_at DESC, r.id DESC LIMIT ${WORDS}`,
        ),
      ])) as [(Counts & { cur: number })[], { id: string; rating: number; body: string; name: string; at: number; reply: string; services: string }[]];
      const of = (cur: number): Counts => {
        const c = counts.find((x) => x.cur === cur);
        return c ? { visits: c.visits, clients: c.clients, chosen: c.chosen, again: c.again } : NONE;
      };
      return {
        linked: true,
        month,
        timeZone: b.time_zone,
        now: of(1),
        before: of(0),
        reviews: reviews.map((r) => ({ ...r, services: JSON.parse(r.services) as { id: string; en: string }[] })),
      };
    },
  });
}
