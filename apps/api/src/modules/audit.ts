import { dayBounds } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../core/context.ts';
import { json, sql } from '../core/db.ts';
import { type App, flag, id, localDate, read } from '../core/router.ts';
import { getBranch } from './branches.ts';

/** What a change was about, by the first part of its action. Used as a filter. */
export const AUDIT_SUBJECTS = {
  visits: ['visit', 'hold', 'booking', 'party', 'series', 'queue', 'waitlist', 'intervention', 'change', 'handoff', 'notices'],
  clients: ['client', 'preferences', 'consent', 'privacy', 'loyalty', 'points', 'referral', 'review', 'campaign', 'outreach', 'case'],
  care: ['care', 'intake', 'form', 'photo', 'portfolio', 'stage', 'reset'],
  money: [
    'sale',
    'invoice',
    'tender',
    'deposit',
    'refund',
    'drawer',
    'credit',
    'membership',
    'package',
    'plan',
    'promotion',
    'expense',
    'bill',
    'ledger',
    'settlement',
    'payout',
    'commission',
    'finance',
  ],
  stock: ['stock', 'product', 'lot', 'order', 'supplier', 'transfer', 'count', 'recipe', 'usage', 'equipment', 'unit'],
  team: ['staff', 'roster', 'clock', 'timesheet', 'leave', 'day', 'block', 'board', 'found', 'task', 'expiry', 'cover'],
  access: ['access', 'session', 'salon'],
  settings: ['branch', 'policy', 'category', 'service', 'report', 'export', 'ops'],
} as const satisfies Record<string, readonly string[]>;
export type AuditSubject = keyof typeof AUDIT_SUBJECTS;
const SUBJECTS = Object.keys(AUDIT_SUBJECTS) as [AuditSubject, ...AuditSubject[]];

const PAGE = 50;
/** Rows looked at for one page. A rare filter answers with what it found and where to go on. */
const SCAN = 2000;

interface Row {
  id: number;
  at: number;
  actor: string;
  action: string;
  target: string;
  detail: string;
  request_id: string;
  name: string | null;
  visit: string | null;
  code: string | null;
  client: string | null;
}

/** Amounts that only those who keep the books may see. A manager reads the history, but not what a colleague is paid. */
const BOOKS_ONLY = /^(payout|commission|ledger|settlement)\./;

const nameOf = (n: Named | undefined) => (n ? { id: n.name_id, en: n.name_en } : null);

/** Details stay on the server. Only whole amounts leave it, because everything else belongs to its own screen. */
function amountOf(detail: string): number | null {
  const { amount } = json<{ amount?: unknown }>(detail, {});
  return typeof amount === 'number' && Number.isSafeInteger(amount) ? amount : null;
}

interface Named {
  id: string;
  name_id: string;
  name_en: string;
}
/**
 * What the changed things are called today. A client is never named here, and a visit is known by its code.
 * Every lookup goes by primary key, and identifiers differ per kind of thing, so at most one table answers.
 */
async function names(ctx: Ctx, targets: readonly string[]): Promise<Map<string, Named>> {
  if (!targets.length) return new Map();
  const rows = await ctx.db.all<Named>(sql`
    SELECT t.value AS id,
      COALESCE(r.name, u.name, y.name, sv.name_id, ct.name_id, p.name, m.code, k.name, sp.name, o.number, i.number, b.name, pp.name_id, mp.name_id, f.title_id, n.name) AS name_id,
      COALESCE(r.name, u.name, y.name, sv.name_en, ct.name_en, p.name, m.code, k.name, sp.name, o.number, i.number, b.name, pp.name_en, mp.name_en, f.title_en, n.name) AS name_en
    FROM json_each(${JSON.stringify([...new Set(targets)])}) t
      LEFT JOIN resources r ON r.id = t.value
      LEFT JOIN users u ON u.id = t.value AND u.kind = 'staff'
      LEFT JOIN leave_requests l ON l.id = t.value LEFT JOIN staff y ON y.id = l.staff_id
      LEFT JOIN service_versions sv ON sv.id = (SELECT x.id FROM service_versions x WHERE x.service_id = t.value ORDER BY x.state = 'published' DESC, x.number DESC LIMIT 1)
      LEFT JOIN categories ct ON ct.id = t.value
      LEFT JOIN products p ON p.id = t.value
      LEFT JOIN promotions m ON m.id = t.value
      LEFT JOIN campaigns k ON k.id = t.value
      LEFT JOIN suppliers sp ON sp.id = t.value
      LEFT JOIN purchase_orders o ON o.id = t.value
      LEFT JOIN invoices i ON i.id = t.value
      LEFT JOIN branches b ON b.id = t.value
      LEFT JOIN package_plans pp ON pp.id = t.value
      LEFT JOIN membership_plans mp ON mp.id = t.value
      LEFT JOIN form_templates f ON f.id = t.value
      LEFT JOIN invites n ON n.id = t.value`);
  return new Map(rows.filter((r) => r.name_id).map((r) => [r.id, r]));
}

/**
 * The first change at or after a moment. Changes are numbered in the order of time, so halving the range finds it
 * with some twenty rows, where reading back to an old day would take them all.
 */
function firstFrom(at: number) {
  const mid = '(s.lo + s.hi) / 2';
  const early = `(SELECT a.at FROM audit a WHERE a.id >= ${mid} ORDER BY a.id LIMIT 1) < ?`;
  return {
    sql: `WITH RECURSIVE s(lo, hi) AS (
      SELECT 0, (SELECT COALESCE(MAX(id), 0) + 1 FROM audit)
      UNION ALL
      SELECT CASE WHEN ${early} THEN ${mid} + 1 ELSE s.lo END, CASE WHEN ${early} THEN s.hi ELSE ${mid} END FROM s WHERE s.lo < s.hi
    ) SELECT lo FROM s WHERE lo >= hi LIMIT 1`,
    args: [at, at],
  };
}

export function auditRoutes(app: App): void {
  read(app, {
    path: '/v1/audit',
    tag: 'outlets',
    summary: 'Who changed what, newest first. Owners can also read changes that belong to no outlet',
    access: 'staff',
    query: () =>
      z.object({
        branchId: id,
        salonWide: flag.optional(),
        before: z.coerce.number().int().positive().optional(),
        target: id.optional(),
        subject: z.enum(SUBJECTS).optional(),
        /** The last day to show, on the outlet's calendar. */
        until: localDate.optional(),
        /** A user id, or one of the kinds of actor without a name. */
        person: z.union([z.enum(['client', 'guest', 'system']), id]).optional(),
      }),
    handler: async (ctx, { query: q }) => {
      need(ctx, 'audit.read', q.salonWide ? null : q.branchId);
      const branch = q.salonWide ? null : q.branchId;
      const areas = q.subject ? JSON.stringify(AUDIT_SUBJECTS[q.subject]) : null;
      const kind = q.person && ['client', 'guest', 'system'].includes(q.person) ? q.person : null;
      const actor = q.person && !kind ? `staff:${q.person}` : null;
      // A page further back already starts before that day.
      const end = q.until && !q.before ? dayBounds(q.until, (await getBranch(ctx, q.branchId)).time_zone).end : null;
      const before = q.before ?? (end === null ? null : (await ctx.db.one<{ lo: number }>(firstFrom(end)))?.lo) ?? Number.MAX_SAFE_INTEGER;
      const target = q.target ?? null;
      const [rows, floor, people] = (await ctx.db.many([
        sql`SELECT a.id, a.at, a.actor, a.action, a.target, a.detail, a.request_id, u.name, v.id AS visit, v.code,
              CASE WHEN c.id IS NOT NULL AND EXISTS (SELECT 1 FROM visits x WHERE x.client_id = c.id AND x.branch_id = ${q.branchId}) THEN c.id END AS client
            FROM (SELECT * FROM audit WHERE branch_id IS ${branch} AND id < ${before} AND (${target} IS NULL OR target = ${target}) ORDER BY id DESC LIMIT ${SCAN}) a
              LEFT JOIN users u ON u.id = substr(a.actor, 7) AND a.actor LIKE 'staff:%'
              LEFT JOIN visits v ON v.id = a.target AND v.branch_id = ${q.branchId} LEFT JOIN clients c ON c.id = a.target
            WHERE (${areas} IS NULL OR substr(a.action, 1, instr(a.action, '.') - 1) IN (SELECT value FROM json_each(${areas})))
              AND (${actor} IS NULL OR a.actor = ${actor})
              AND (${kind} IS NULL OR a.actor = ${kind} OR substr(a.actor, 1, instr(a.actor, ':') - 1) = ${kind})
            ORDER BY a.id DESC LIMIT ${PAGE + 1}`,
        sql`SELECT MIN(id) AS last, COUNT(*) AS n FROM (SELECT id FROM audit WHERE branch_id IS ${branch} AND id < ${before} AND (${target} IS NULL OR target = ${target}) ORDER BY id DESC LIMIT ${SCAN})`,
        sql`SELECT u.id, u.name FROM users u WHERE ${q.before ?? null} IS NULL AND u.kind = 'staff' AND (
              EXISTS (SELECT 1 FROM grants g WHERE g.user_id = u.id AND (g.branch_id IS NULL OR g.branch_id = ${q.branchId}))
              OR EXISTS (SELECT 1 FROM staff s JOIN assignments n ON n.resource_id = s.id AND n.branch_id = ${q.branchId} WHERE s.user_id = u.id)) ORDER BY u.name LIMIT 200`,
      ])) as [Row[], { last: number | null; n: number }[], { id: string; name: string }[]];
      const page = rows.slice(0, PAGE);
      // The reader already sees a link to the client or the visit.
      const called = await names(
        ctx,
        page.filter((r) => !r.visit && !r.client).map((r) => r.target),
      );
      const scanned = floor[0]?.n === SCAN ? (floor[0]?.last ?? null) : null;
      return {
        entries: page.map((r) => ({
          id: r.id,
          at: r.at,
          who: r.name,
          kind: r.actor.split(':')[0] || 'system',
          action: r.action,
          target: /^[\w-]{3,80}$/.test(r.target) ? r.target : null,
          about: nameOf(called.get(r.target)),
          amount: BOOKS_ONLY.test(r.action) && !can(ctx, 'payouts.manage', branch) ? null : amountOf(r.detail),
          /** One person did both halves of something that normally takes two. */
          alone: json<{ alone?: unknown }>(r.detail, {}).alone === true,
          visit: r.visit && can(ctx, 'visits.read', q.branchId) ? { id: r.visit, code: r.code } : null,
          clientId: r.client && can(ctx, 'clients.read', q.branchId) ? r.client : null,
          requestId: r.request_id,
        })),
        next: rows.length > PAGE ? page.at(-1)?.id : scanned,
        people,
      };
    },
  });
}
