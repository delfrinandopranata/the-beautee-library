import * as z from 'zod';
import { auditStatements } from '../../core/command.ts';
import { type Ctx, need } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { every } from '../../core/jobs.ts';
import { type App, obj, read, write } from '../../core/router.ts';
import { compose, DAY } from '../crm/shared.ts';

/** Rows handled per subject in one run, so a run always fits into the free allowance. */
const BATCH = 100;

const notHeld = (client: string) => `NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.client_id = ${client} AND h.released_at IS NULL)`;
/** Answers, notes and photos of a visit that is under way or still to come are in use, whatever their age. */
const visitOver = (visit: string) =>
  `NOT EXISTS (SELECT 1 FROM visits v WHERE v.id = ${visit} AND v.state IN ('confirmed','arrived','in_service') AND v.ends > unixepoch() - 7 * 86400)`;
/** Tables that may point at a visit and are worth keeping. A hold with any of them is left alone. */
const TIED = [
  'consents',
  'tenders',
  'invoices',
  'waitlist_offers',
  'queue_tickets',
  'visit_changes',
  'interventions',
  'intakes',
  'photos',
  'visit_stages',
  'care_notes',
  'cases',
  'reviews',
  'deposit_events',
  'fee_waivers',
  'package_uses',
  'outreach',
  'referrals',
];

interface Rule {
  table: string;
  key: string;
  /** Rows that passed their date. `?` is the oldest moment that is still kept. */
  due: string;
  apply: (ids: string) => Statement[];
}
const inIds = (head: string, column: string, ids: string, tail = '') => compose(`${head} WHERE ${column} IN (SELECT value FROM json_each(`, sql`${ids}`, `))${tail}`);
const remove =
  (table: string, key = 'id') =>
  (ids: string) => [inIds(`DELETE FROM ${table}`, key, ids)];

export const RULES: Record<string, Rule> = {
  sessions: { table: 'sessions', key: 'id', due: 'MIN(expires_at, COALESCE(revoked_at, expires_at)) < ?', apply: remove('sessions') },
  idempotency: {
    table: 'idempotency',
    key: 'json_array(actor, key)',
    due: 'created_at < ?',
    apply: (ids) => [sql`DELETE FROM idempotency WHERE (actor, key) IN (SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(${ids}))`],
  },
  notifications: { table: 'notifications', key: 'id', due: `created_at < ? AND ${notHeld('notifications.client_id')}`, apply: remove('notifications') },
  guest_links: { table: 'guest_links', key: 'id', due: 'MIN(expires_at, COALESCE(revoked_at, expires_at)) < ?', apply: remove('guest_links') },
  // An invitation or reset link that ended keeps the email address it was made for.
  invites: { table: 'invites', key: 'id', due: 'MIN(expires_at, COALESCE(used_at, revoked_at, expires_at)) < ?', apply: remove('invites') },
  // A name and phone taken at the door that never became a visit.
  queue_tickets: {
    table: 'queue_tickets',
    key: 'id',
    due: "created_at < ? AND visit_id IS NULL AND (state IN ('served','left') OR created_at < unixepoch() - 2 * 86400)",
    apply: remove('queue_tickets'),
  },
  expired_holds: {
    table: 'visits',
    key: 'id',
    due: `created_at < ? AND confirmed_at IS NULL AND state IN ('expired','cancelled') AND ${notHeld('visits.client_id')} AND ${TIED.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} z WHERE z.visit_id = visits.id)`).join(' AND ')}`,
    apply: (ids) => [...['claims', 'visit_items', 'visit_events', 'guest_links'].map((t) => inIds(`DELETE FROM ${t}`, 'visit_id', ids)), inIds('DELETE FROM visits', 'id', ids)],
  },
  intakes: {
    table: 'intakes',
    key: 'id',
    due: `submitted_at < ? AND answers <> '{}' AND ${notHeld('intakes.client_id')} AND ${visitOver('intakes.visit_id')}`,
    apply: (ids) => [inIds("UPDATE intakes SET answers = '{}', flagged = '[]', review_note = ''", 'id', ids)],
  },
  care_notes: {
    table: 'care_notes',
    key: 'id',
    due: `at < ? AND body <> '[redacted]' AND ${notHeld('care_notes.client_id')} AND ${visitOver('care_notes.visit_id')}`,
    apply: (ids) => [inIds("UPDATE care_notes SET body = '[redacted]', reason = ''", 'id', ids)],
  },
  // Closing access is enough here. The photo sweep deletes the files right after.
  photos: {
    table: 'photos',
    key: 'id',
    due: `created_at < ? AND kind IN ('before','after','reference') AND state NOT IN ('withdrawn','deleted') AND ${notHeld('photos.client_id')} AND ${notHeld('(SELECT client_id FROM visits WHERE id = photos.visit_id)')} AND ${visitOver('photos.visit_id')}`,
    apply: (ids) => [inIds("UPDATE photos SET state = 'withdrawn', removed_at = unixepoch()", 'id', ids)],
  },
};
/** Records about people's bodies have no period until the owner sets one. */
const SUBJECTS = Object.keys(RULES) as [string, ...string[]];

const dueQuery = (r: Rule, days: number, now: number, head: string, tail = '') => ({ sql: `SELECT ${head} FROM ${r.table} WHERE ${r.due}${tail}`, args: [now - days * DAY] });

export async function runRetention(ctx: Ctx): Promise<Record<string, number>> {
  const rules = await ctx.db.all<{ subject: string; days: number }>(sql`SELECT subject, days FROM retention_rules ORDER BY subject`);
  const known = rules.flatMap((x) => (RULES[x.subject] ? [{ ...x, rule: RULES[x.subject] as Rule }] : []));
  if (!known.length) return {};
  const found = (await ctx.db.many(known.map((x) => dueQuery(x.rule, x.days, ctx.now, `${x.rule.key} AS k`, ` LIMIT ${BATCH}`)))) as { k: string | number }[][];
  const counts: Record<string, number> = {};
  const writes = known.flatMap((x, i) => {
    const rows = found[i] ?? [];
    if (!rows.length) return [];
    counts[x.subject] = rows.length;
    return x.rule.apply(JSON.stringify(rows.map((r) => r.k)));
  });
  if (writes.length) await ctx.db.write([...writes, ...auditStatements(ctx, [{ action: 'privacy.retention_run', target: 'retention', detail: counts }])]);
  return counts;
}
every('retention', false, async (ctx) => {
  await runRetention(ctx);
});

export function retentionRuleRoutes(app: App): void {
  read(app, {
    path: '/v1/privacy/retention',
    tag: 'privacy',
    summary: 'How long each kind of record is kept, and how much the next runs will remove',
    access: 'staff',
    handler: async (ctx) => {
      need(ctx, 'privacy.manage', null);
      const rules = await ctx.db.all<{ subject: string; days: number }>(sql`SELECT subject, days FROM retention_rules`);
      const set = SUBJECTS.map((subject) => ({ subject, days: rules.find((r) => r.subject === subject)?.days ?? null }));
      const counted = set.filter((s) => s.days !== null);
      const n = (await ctx.db.many(counted.map((s) => dueQuery(RULES[s.subject] as Rule, s.days ?? 0, ctx.now, 'COUNT(*) AS n')))) as { n: number }[][];
      return { batch: BATCH, items: set.map((s) => ({ ...s, due: s.days === null ? null : (n[counted.indexOf(s)]?.[0]?.n ?? 0) })) };
    },
  });

  read(app, {
    path: '/v1/privacy/retention/preview',
    tag: 'privacy',
    summary: 'How many records a period would remove, before it is saved',
    access: 'staff',
    query: () => z.object({ subject: z.enum(SUBJECTS), days: z.coerce.number().int().min(1).max(3650) }),
    handler: async (ctx, { query }) => {
      need(ctx, 'privacy.manage', null);
      const row = await ctx.db.one<{ n: number }>(dueQuery(RULES[query.subject] as Rule, query.days, ctx.now, 'COUNT(*) AS n'));
      return { due: row?.n ?? 0 };
    },
  });

  write(app, {
    path: '/v1/privacy/retention',
    method: 'put',
    tag: 'privacy',
    summary: 'Set how long a kind of record is kept',
    access: 'staff',
    body: () => obj({ subject: z.enum(SUBJECTS), days: z.number().int().min(1).max(3650).nullable() }),
    handler: async (ctx, { body }) => {
      const actor = need(ctx, 'privacy.manage', null);
      return {
        body,
        write: [
          body.days === null
            ? sql`DELETE FROM retention_rules WHERE subject = ${body.subject}`
            : sql`INSERT INTO retention_rules (subject, days, updated_by) VALUES (${body.subject}, ${body.days}, ${actor.id}) ON CONFLICT (subject) DO UPDATE SET days = excluded.days, updated_by = excluded.updated_by`,
        ],
        audit: { action: 'privacy.retention_rule', target: body.subject, detail: { days: body.days } },
      };
    },
  });
}
