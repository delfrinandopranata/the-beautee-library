import * as z from 'zod';
import { need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, type Statement, sql } from '../../core/db.ts';
import { invalid } from '../../core/errors.ts';
import { type App, cut, id, lazy, obj, read, required, shown, version, write } from '../../core/router.ts';
import { branchClient, type ClientRow, compose, live, phoneKey, seenAt } from './shared.ts';

const at = lazy(() => z.object({ branchId: id }));

/**
 * Tables whose rows move as they are. Table and column names are fixed here.
 * Financial rows keep their own ids, amounts and dates: only the pointer to the client changes.
 */
const MOVES = [
  ['visits', 'client_id', 'id'],
  ['invoices', 'client_id', 'id'],
  ['parties', 'payer_client_id', 'id'],
  ['series', 'client_id', 'id'],
  ['waitlist', 'client_id', 'id'],
  ['consents', 'client_id', 'id'],
  ['intakes', 'client_id', 'id'],
  ['photos', 'client_id', 'id'],
  ['care_notes', 'client_id', 'id'],
  ['care_grants', 'client_id', 'id'],
  ['cases', 'client_id', 'id'],
  ['reviews', 'client_id', 'id'],
  ['promo_uses', 'client_id', 'id'],
  ['packages', 'client_id', 'id'],
  ['memberships', 'client_id', 'id'],
  ['credit_accounts', 'client_id', 'id'],
  ['points', 'client_id', 'id'],
  ['client_notes', 'client_id', 'id'],
  ['birthday_consents', 'client_id', 'id'],
  ['outreach', 'client_id', 'id'],
  ['notifications', 'client_id', 'id'],
  ['found_items', 'client_id', 'id'],
  ['legal_holds', 'client_id', 'id'],
] as const;

/** Newest marketing choice of each record. When they differ the refusal wins until the client chooses again. */
const refused = (column: string) => `(SELECT granted FROM consents WHERE client_id = ${column} AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1) = 0`;

function mergeWrites(ctx: { now: number; actor: { id: string }; locale: string }, from: ClientRow, into: ClientRow, reason: string): { id: string; write: (Statement | Guard)[] } {
  const mergeId = newId('mrg');
  const list = MOVES.map(([t, c, k]) => `'${t}', json((SELECT json_group_array(${k}) FROM ${t} WHERE ${c} = f.id))`).join(', ');
  return {
    id: mergeId,
    write: [
      // The record of what moves is written first, from the same snapshot the moves work on.
      compose(
        sql`INSERT INTO client_merges (id, from_client_id, into_client_id, reason, moved, actor, at)
          SELECT ${mergeId}, f.id, ${into.id}, ${reason}, json_object(`,
        list,
        `, 'referrals', json((SELECT json_group_array(id) FROM referrals WHERE referrer_id = f.id OR referred_id = f.id))
         , 'account', f.user_id IS NOT NULL), `,
        sql`${ctx.actor.id}, ${ctx.now} FROM clients f WHERE f.id = ${from.id}`,
      ),
      compose(
        sql`INSERT INTO consents (id, client_id, purpose, granted, document, locale, actor, origin_client_id, at)
          SELECT ${newId('con')}, ${into.id}, 'marketing', 0, ${`merge:${mergeId}\nthe refusal is kept`}, ${ctx.locale}, ${ctx.actor.id}, ${from.id}, ${ctx.now}
          WHERE EXISTS (SELECT 1 FROM clients c WHERE c.id IN (${from.id}, ${into.id}) AND `,
        refused('c.id'),
        ')',
      ),
      ...MOVES.map(([t, c]): Statement => ({ sql: `UPDATE ${t} SET ${c} = ? WHERE ${c} = ?`, args: [into.id, from.id] })),
      sql`INSERT INTO client_preferences (client_id, key, value, updated_by, updated_at)
          SELECT ${into.id}, key, value, updated_by, updated_at FROM client_preferences WHERE client_id = ${from.id} ON CONFLICT DO NOTHING`,
      sql`DELETE FROM client_preferences WHERE client_id = ${from.id}`,
      sql`INSERT INTO client_outlets (client_id, branch_id, how, actor, at) SELECT ${into.id}, branch_id, how, actor, at FROM client_outlets WHERE client_id = ${from.id} ON CONFLICT DO NOTHING`,
      sql`DELETE FROM client_outlets WHERE client_id = ${from.id}`,
      sql`INSERT INTO client_tags (client_id, tag, actor, at) SELECT ${into.id}, tag, actor, at FROM client_tags WHERE client_id = ${from.id} ON CONFLICT DO NOTHING`,
      sql`DELETE FROM client_tags WHERE client_id = ${from.id}`,
      // Requests of the same kind stay open once. The other one is closed with a pointer.
      sql`UPDATE privacy_requests SET state = 'done', done_at = ${ctx.now}, outcome = 'merged' WHERE client_id = ${from.id} AND state IN ('open','verified')
          AND kind IN (SELECT kind FROM privacy_requests WHERE client_id = ${into.id} AND state IN ('open','verified'))`,
      sql`UPDATE privacy_requests SET client_id = ${into.id} WHERE client_id = ${from.id}`,
      sql`UPDATE referrals SET state = 'rejected', reason = 'same_person', decided_at = ${ctx.now}
          WHERE state = 'pending' AND ((referrer_id = ${from.id} AND referred_id = ${into.id}) OR (referrer_id = ${into.id} AND referred_id = ${from.id}))`,
      sql`UPDATE referrals SET referrer_id = ${into.id} WHERE referrer_id = ${from.id} AND referred_id <> ${into.id}`,
      sql`UPDATE referrals SET referred_id = ${into.id} WHERE referred_id = ${from.id} AND referrer_id <> ${into.id} AND NOT EXISTS (SELECT 1 FROM referrals WHERE referred_id = ${into.id})`,
      sql`UPDATE referral_codes SET client_id = ${into.id} WHERE client_id = ${from.id} AND NOT EXISTS (SELECT 1 FROM referral_codes WHERE client_id = ${into.id})`,
      sql`UPDATE clients SET user_id = NULL, merged_into = ${into.id}, version = version + 1 WHERE id = ${from.id}`,
      sql`UPDATE clients SET merged_into = ${into.id} WHERE merged_into = ${from.id}`,
      sql`UPDATE clients SET user_id = COALESCE(user_id, ${from.user_id}), phone = CASE WHEN phone = '' THEN ${from.phone} ELSE phone END,
          email = CASE WHEN email = '' THEN ${from.email} ELSE email END,
          found_by = CASE WHEN found_by IS NULL OR found_by = 'unsaid' THEN COALESCE(${from.found_by}, found_by) ELSE found_by END, version = version + 1 WHERE id = ${into.id}`,
    ],
  };
}

const membershipCount = (a: string, b: string) => sql`(SELECT COUNT(*) FROM memberships WHERE client_id IN (${a}, ${b}) AND state IN ('active','frozen')) <= 1`;

export function duplicateRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/duplicates',
    tag: 'clients',
    summary: 'Pairs of records that may be the same person. Nothing is merged without a review',
    access: 'staff',
    params: at,
    query: () => z.object({ shown: shown(40) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'clients.merge', params.branchId);
      const live = (alias: string) => `${alias}.merged_into IS NULL AND ${alias}.anonymized_at IS NULL`;
      const pair = (why: string, on: string) =>
        compose(
          `SELECT * FROM (SELECT a.id AS a, b.id AS b, '${why}' AS why FROM clients a JOIN clients b ON ${on} AND b.id > a.id WHERE ${live('a')} AND ${live('b')} AND `,
          seenAt('a.id', params.branchId),
          ' AND ',
          seenAt('b.id', params.branchId),
          ' AND NOT EXISTS (SELECT 1 FROM duplicate_dismissals d WHERE d.a = a.id AND d.b = b.id) LIMIT ',
          sql`${query.shown + 1}`,
          ')',
        );
      const rows = await ctx.db.all<{ a: string; b: string; why: string }>(
        compose(
          pair('phone', `length(${phoneKey('a')}) >= 8 AND ${phoneKey('b')} = ${phoneKey('a')}`),
          ' UNION ALL ',
          pair('email', "a.email <> '' AND b.email <> '' AND b.email = a.email"),
        ),
      );
      const all = new Map<string, { a: string; b: string; why: string[] }>();
      for (const r of rows) {
        const k = `${r.a}|${r.b}`;
        const seen = all.get(k);
        if (seen) seen.why.push(r.why);
        else all.set(k, { a: r.a, b: r.b, why: [r.why] });
      }
      const { rows: pairs, more } = cut([...all.values()], query.shown);
      const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
      const people = await ctx.db.all<{
        id: string;
        name: string;
        phone: string;
        email: string;
        account: number;
        version: number;
        createdAt: number;
        visits: number;
        last: number | null;
      }>(
        sql`SELECT c.id, c.name, c.phone, c.email, c.user_id IS NOT NULL AS account, c.version, c.created_at AS createdAt,
              (SELECT COUNT(*) FROM visits v WHERE v.client_id = c.id AND v.state NOT IN ('held','expired')) AS visits,
              (SELECT MAX(starts) FROM visits v WHERE v.client_id = c.id AND v.state = 'completed') AS last
            FROM clients c WHERE c.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
      );
      const by = new Map(people.map((p) => [p.id, { ...p, account: p.account === 1 }]));
      return {
        more,
        items: pairs.flatMap((p) => {
          const a = by.get(p.a);
          const b = by.get(p.b);
          return a && b ? [{ a, b, why: p.why, sameName: a.name.trim().toLowerCase() === b.name.trim().toLowerCase() }] : [];
        }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/duplicates/dismiss',
    tag: 'clients',
    summary: 'Record that two similar records are different people',
    access: 'staff',
    params: at,
    body: () => obj({ a: id, b: id }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.merge', params.branchId);
      if (body.a === body.b) throw invalid();
      await Promise.all([branchClient(ctx, params.branchId, body.a), branchClient(ctx, params.branchId, body.b)]);
      const [a, b] = [body.a, body.b].sort() as [string, string];
      return {
        body: { ok: true },
        write: [sql`INSERT INTO duplicate_dismissals (a, b, actor, at) VALUES (${a}, ${b}, ${ctx.actor.id}, ${ctx.now}) ON CONFLICT DO NOTHING`],
        audit: { action: 'client.not_duplicate', target: a, branchId: params.branchId, detail: { other: b } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/merge-preview',
    tag: 'clients',
    summary: 'What a merge would move, and anything that stands in the way',
    access: 'staff',
    params: at,
    query: () => z.object({ from: id, into: id }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'clients.merge', params.branchId);
      if (query.from === query.into) throw invalid();
      const [from, into] = await Promise.all([branchClient(ctx, params.branchId, query.from), branchClient(ctx, params.branchId, query.into)]);
      const [counts, choice, live2] = (await ctx.db.many([
        compose(sql`WITH f(id) AS (SELECT ${from.id}) SELECT `, MOVES.map(([t, c]) => `(SELECT COUNT(*) FROM ${t} WHERE ${c} = f.id) AS ${t}`).join(', '), ' FROM f'),
        compose('SELECT COUNT(*) AS n FROM clients c WHERE ', sql`c.id IN (${from.id}, ${into.id}) AND `, refused('c.id')),
        sql`SELECT COUNT(*) AS n FROM memberships WHERE client_id IN (${from.id}, ${into.id}) AND state IN ('active','frozen')`,
      ])) as [Record<string, number>[], { n: number }[], { n: number }[]];
      return {
        from: { id: from.id, version: from.version },
        into: { id: into.id, version: into.version },
        moves: Object.fromEntries(Object.entries(counts[0] ?? {}).filter(([, n]) => n > 0)),
        marketingRefused: (choice[0]?.n ?? 0) > 0,
        blocked: [...(from.user_id && into.user_id ? ['merge_two_accounts'] : []), ...((live2[0]?.n ?? 0) > 1 ? ['merge_two_memberships'] : [])],
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/merges',
    tag: 'clients',
    summary: 'Merge one client record into another after a review. Consent records keep where they came from',
    access: 'staff',
    params: at,
    body: () => obj({ from: id, into: id, fromVersion: version, intoVersion: version, reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.merge', params.branchId);
      if (body.from === body.into) throw invalid();
      const [from, into] = (await Promise.all([branchClient(ctx, params.branchId, body.from), branchClient(ctx, params.branchId, body.into)])).map(live) as [ClientRow, ClientRow];
      const merge = mergeWrites(ctx, from, into, body.reason);
      return {
        status: 201,
        body: { id: merge.id, into: into.id },
        write: [
          guard('stale_version', sql`(SELECT version FROM clients WHERE id = ${from.id} AND merged_into IS NULL AND anonymized_at IS NULL) = ${body.fromVersion}`),
          guard('stale_version', sql`(SELECT version FROM clients WHERE id = ${into.id} AND merged_into IS NULL AND anonymized_at IS NULL) = ${body.intoVersion}`),
          guard('merge_two_accounts', sql`(SELECT COUNT(user_id) FROM clients WHERE id IN (${from.id}, ${into.id})) <= 1`),
          guard('merge_two_memberships', membershipCount(from.id, into.id)),
          ...merge.write,
        ],
        audit: { action: 'client.merge', target: into.id, branchId: params.branchId, detail: { from: from.id, merge: merge.id } },
      };
    },
  });
}
