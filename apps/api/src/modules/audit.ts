import * as z from 'zod';
import { can, need } from '../core/context.ts';
import { json, sql } from '../core/db.ts';
import { type App, flag, id, read } from '../core/router.ts';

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
  team: ['staff', 'roster', 'clock', 'timesheet', 'leave', 'day', 'block'],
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

/** Details stay on the server. Only whole amounts leave it, because everything else belongs to its own screen. */
function amountOf(detail: string): number | null {
  const { amount } = json<{ amount?: unknown }>(detail, {});
  return typeof amount === 'number' && Number.isSafeInteger(amount) ? amount : null;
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
        /** A user id, or one of the kinds of actor without a name. */
        person: z.union([z.enum(['client', 'guest', 'system']), id]).optional(),
      }),
    handler: async (ctx, { query: q }) => {
      need(ctx, 'audit.read', q.salonWide ? null : q.branchId);
      const branch = q.salonWide ? null : q.branchId;
      const areas = q.subject ? JSON.stringify(AUDIT_SUBJECTS[q.subject]) : null;
      const kind = q.person && ['client', 'guest', 'system'].includes(q.person) ? q.person : null;
      const actor = q.person && !kind ? `staff:${q.person}` : null;
      const before = q.before ?? Number.MAX_SAFE_INTEGER;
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
      const scanned = floor[0]?.n === SCAN ? (floor[0]?.last ?? null) : null;
      return {
        entries: page.map((r) => ({
          id: r.id,
          at: r.at,
          who: r.name,
          kind: r.actor.split(':')[0] || 'system',
          action: r.action,
          target: /^[\w-]{3,80}$/.test(r.target) ? r.target : null,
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
