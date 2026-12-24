import { z } from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId, sha256 } from '../../core/crypto.ts';
import { guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { conflict } from '../../core/errors.ts';
import type { Grant } from '../../core/permissions.ts';
import { type App, id, obj, read, text, write } from '../../core/router.ts';
import { endAccounts, lastOwner } from './lifecycle.ts';

const MONTH = 30 * 86_400;
const DECISIONS = ['keep', 'change', 'end'] as const;
type Decision = (typeof DECISIONS)[number];

interface AccountRow {
  id: string;
  name: string;
  handle: string;
  grants: string;
  onTeam: number;
  seenAt: number | null;
  unused: number;
}
interface Reviewed {
  id: string;
  grants: Grant[];
  decision: Decision;
}

/** Every open staff account with its roles, as one text. A review only counts for exactly this state. */
const STATE = `SELECT COALESCE(json_group_array(x), '[]') FROM (SELECT u.id || ':' || COALESCE((SELECT group_concat(r) FROM
  (SELECT g.role || '@' || COALESCE(g.branch_id, '') AS r FROM grants g WHERE g.user_id = u.id ORDER BY 1)), '') AS x FROM users u WHERE u.kind = 'staff' AND u.status = 'active' ORDER BY u.id)`;
const stateRead: Statement = { sql: `SELECT (${STATE}) AS state`, args: [] };
const stateIs = (state: string): Statement => ({ sql: `(${STATE}) = ?`, args: [state] });

const accountsRead = (ctx: Ctx) => sql`
  SELECT u.id, u.name, u.handle,
    (SELECT json_group_array(json_object('role', role, 'branchId', branch_id)) FROM grants WHERE user_id = u.id) AS grants,
    EXISTS (SELECT 1 FROM staff WHERE user_id = u.id AND status = 'active') AS onTeam,
    (SELECT MAX(seen_at) FROM sessions WHERE user_id = u.id) AS seenAt,
    (u.created_at < ${ctx.now - MONTH} AND NOT EXISTS (SELECT 1 FROM sessions WHERE user_id = u.id AND seen_at > ${ctx.now - MONTH})) AS unused
  FROM users u WHERE u.kind = 'staff' AND u.status = 'active' ORDER BY u.name, u.id`;

export function accessReviewRoutes(app: App): void {
  read(app, {
    path: '/v1/access/review',
    tag: 'access',
    summary: 'Accounts to review, those worth a second look (unused for a month, or roles without a place on the team list), and past reviews',
    access: 'staff',
    handler: async (ctx) => {
      const actor = need(ctx, 'access.manage', null);
      const [states, accounts, unplaced, reviews] = (await ctx.db.many([
        stateRead,
        accountsRead(ctx),
        sql`SELECT u.id, u.name, json_group_array(DISTINCT g.branch_id) AS branchIds FROM users u JOIN grants g ON g.user_id = u.id
            WHERE u.kind = 'staff' AND u.status = 'active' AND g.branch_id IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM staff s JOIN assignments a ON a.resource_id = s.id AND a.active = 1 AND a.branch_id = g.branch_id WHERE s.user_id = u.id AND s.status = 'active')
            GROUP BY u.id ORDER BY u.name LIMIT 100`,
        sql`SELECT r.id, r.at, r.note, u.name AS by,
              (SELECT json_group_array(json_object('id', json_extract(e.value, '$.id'), 'name', COALESCE(p.name, ''), 'decision', json_extract(e.value, '$.decision'), 'grants', json_extract(e.value, '$.grants')))
                FROM json_each(r.accounts) e LEFT JOIN users p ON p.id = json_extract(e.value, '$.id')) AS accounts
            FROM access_reviews r JOIN users u ON u.id = r.reviewed_by ORDER BY r.at DESC, r.id DESC LIMIT 6`,
      ])) as [{ state: string }[], AccountRow[], { id: string; name: string; branchIds: string }[], { id: string; at: number; note: string; by: string; accounts: string }[]];
      return {
        stamp: await sha256(states[0]?.state ?? ''),
        accounts: accounts.map((a) => ({ ...a, grants: json<Grant[]>(a.grants, []), onTeam: a.onTeam === 1, unused: a.unused === 1, self: a.id === actor.userId })),
        unused: accounts.filter((a) => a.unused === 1).map(({ id, name, seenAt }) => ({ id, name, seenAt })),
        unplaced: unplaced.map((u) => ({ ...u, branchIds: json<string[]>(u.branchIds, []) })),
        reviews: reviews.map((r) => ({ ...r, accounts: json(r.accounts, []) })),
      };
    },
  });

  write(app, {
    path: '/v1/access/reviews',
    tag: 'access',
    summary: 'Record a finished access review with a decision for every account. Accounts marked to close are closed at once',
    access: 'staff',
    body: () =>
      obj({
        stamp: z.string().min(20).max(64),
        note: text(500),
        accounts: z
          .array(obj({ id, decision: z.enum(DECISIONS) }))
          .min(1)
          .max(1000),
      }),
    handler: async (ctx, { body }) => {
      const actor = need(ctx, 'access.manage', null);
      const [states, accounts] = (await ctx.db.many([stateRead, accountsRead(ctx)])) as [{ state: string }[], AccountRow[]];
      const state = states[0]?.state ?? '';
      if ((await sha256(state)) !== body.stamp) throw conflict('review_changed');
      const decided = new Map(body.accounts.map((a) => [a.id, a.decision]));
      if (decided.size !== body.accounts.length || decided.size !== accounts.length) throw conflict('review_incomplete');
      const reviewed = accounts.map((a): Reviewed => {
        const decision = decided.get(a.id);
        if (!decision) throw conflict('review_incomplete');
        if (decision === 'end' && a.id === actor.userId) throw conflict('needs_other_person');
        if (decision === 'end' && a.onTeam) throw conflict('on_team_list');
        return { id: a.id, grants: json<Grant[]>(a.grants, []), decision };
      });
      const which = (d: Decision) => reviewed.filter((a) => a.decision === d).map((a) => a.id);
      const ended = which('end');
      const reviewId = newId('arv');
      return {
        status: 201,
        body: { id: reviewId, ended: ended.length },
        write: [
          // Roles or accounts that changed while the page was open were not looked at.
          guard('review_changed', stateIs(state)),
          ...(ended.length
            ? [
                guard('on_team_list', sql`NOT EXISTS (SELECT 1 FROM staff WHERE status = 'active' AND user_id IN (SELECT value FROM json_each(${JSON.stringify(ended)})))`),
                ...endAccounts(ctx, ended),
                lastOwner(),
              ]
            : []),
          insert('access_reviews', { id: reviewId, reviewed_by: actor.userId, at: ctx.now, accounts: JSON.stringify(reviewed), note: body.note }),
        ],
        audit: [
          { action: 'access.review', target: reviewId, detail: { accounts: reviewed.length, change: which('change'), ended } },
          ...ended.map((target) => ({ action: 'access.ended', target })),
        ],
      };
    },
  });
}
