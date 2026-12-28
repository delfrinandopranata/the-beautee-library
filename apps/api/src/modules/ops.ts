import { addDays } from '@tbl/domain';
import * as z from 'zod';
import { version } from '../../../../package.json';
import { type Ctx, need } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, insert, json, sql } from '../core/db.ts';
import { invalid } from '../core/errors.ts';
import { jobList } from '../core/jobs.ts';
import { type App, id, instant, lazy, obj, read, required, write } from '../core/router.ts';
import { DAILY_LIMITS, DEFER_AT, ownShare, PAUSE_INTAKE_AT, pressure, STORAGE_LIMIT } from '../core/usage.ts';

const HOUR = 3600;
const DAY = 86_400;
/** The planning steps of docs/reference/CLOUDFLARE.md: look at 70%, optional work waits at 85%, online booking pauses at 95%. */
const LOOK_AT = 0.7;
/** Recent records compared with the books. Bounded, so opening the page never reads the whole history. */
const RECENT = 500;

/** Everything a recovery drill has to prove. */
export const DRILL_CHECKS = ['bookings', 'claims', 'consents', 'deposits', 'journals', 'relations', 'protections'] as const;
/** Why a failed task is left alone. A code instead of free text keeps names out of the change history. */
export const LEAVE_REASONS = ['done_by_hand', 'out_of_date', 'not_needed'] as const;

type Warning =
  | 'allowance_look'
  | 'allowance_paused'
  | 'allowance_critical'
  | 'storage'
  | 'failed_tasks'
  | 'tasks_late'
  | 'schedule_quiet'
  | 'stuck_holds'
  | 'failures'
  | 'conflicts'
  | 'throttled'
  | 'late_money'
  | 'unverified_money'
  | 'book_gaps'
  | 'drill_failed'
  | 'drill_missing';

/** The database reports its own size with every answer. */
async function storage(ctx: Ctx): Promise<number | null> {
  const { meta } = await ctx.env.DB.prepare('SELECT 1').run();
  return typeof meta.size_after === 'number' ? meta.size_after : null;
}

export function opsRoutes(app: App): void {
  read(app, {
    path: '/v1/ops',
    tag: 'system',
    summary: 'Allowance, failed and waiting tasks, money and booking gaps, release and the last recovery drill',
    access: 'staff',
    handler: async (ctx) => {
      need(ctx, 'ops.read', null);
      const today = new Date(ctx.now * 1000).toISOString().slice(0, 10);
      const from = addDays(today, -13);
      const [[usage, queue, dead, holds, money, gaps, drills, proof], used, size] = await Promise.all([
        ctx.db.many([
          sql`SELECT day, metric, value FROM usage_daily WHERE day >= ${from} ORDER BY day DESC`,
          sql`SELECT COUNT(*) AS n, MIN(due_at) AS since FROM outbox WHERE (state = 'pending' AND due_at <= ${ctx.now}) OR (state = 'leased' AND due_at <= ${ctx.now})`,
          sql`SELECT o.id, o.topic, o.last_error AS reason, o.attempts, o.request_id AS requestId, o.created_at AS createdAt, o.done_at AS failedAt, b.name AS branch, b.time_zone AS timeZone
              FROM outbox o LEFT JOIN branches b ON b.id = o.branch_id WHERE o.state = 'dead' ORDER BY o.due_at DESC LIMIT 50`,
          // The clean-up comes round within an hour. A hold that is still there later means it does not run.
          sql`SELECT COUNT(*) AS n, MIN(hold_expires) AS since FROM visits WHERE state = 'held' AND hold_expires < ${ctx.now - 3 * HOUR}`,
          sql`SELECT t.state, COUNT(*) AS n, MIN(t.created_at) AS since FROM tenders t WHERE t.branch_id IN (SELECT id FROM branches) AND t.state IN ('pending','unmatched') AND (
                (t.state = 'pending' AND t.created_at < ${ctx.now - HOUR})
                OR (t.state = 'unmatched' AND t.amount > (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed'))) GROUP BY t.state`,
          sql`SELECT
              (SELECT COUNT(*) FROM (SELECT id, state, total FROM invoices ORDER BY rowid DESC LIMIT ${RECENT}) i WHERE i.state IN ('issued','partially_paid','settled') AND i.total > 0
                AND NOT EXISTS (SELECT 1 FROM journals j WHERE j.source_type = 'invoice' AND j.source_id = i.id AND j.posted = 1)) AS bills,
              (SELECT COUNT(*) FROM (SELECT id, state FROM tenders ORDER BY rowid DESC LIMIT ${RECENT}) t WHERE t.state IN ('verified','unmatched','disputed')
                AND NOT EXISTS (SELECT 1 FROM journals j WHERE j.source_type = 'tender' AND j.source_id = t.id AND j.posted = 1)) AS payments,
              (SELECT COUNT(*) FROM (SELECT id, posted FROM journals ORDER BY rowid DESC LIMIT ${RECENT}) j WHERE j.posted = 0
                OR (SELECT COALESCE(SUM(debit) - SUM(credit), 1) FROM entries e WHERE e.journal_id = j.id) <> 0) AS journals,
              (SELECT COUNT(*) FROM settlement_lines l WHERE l.state = 'exception' AND l.settlement_id IN (SELECT id FROM settlements ORDER BY rowid DESC LIMIT 100)) AS statements`,
          sql`SELECT d.id, d.started_at AS startedAt, d.finished_at AS finishedAt, d.source_release AS release, d.checks, d.passed, u.name AS who
              FROM recovery_drills d LEFT JOIN users u ON u.id = substr(d.actor, 7) AND d.actor = 'staff:' || u.id ORDER BY d.finished_at DESC, d.rowid DESC LIMIT 5`,
          sql`SELECT MAX(finished_at) AS passedAt FROM recovery_drills WHERE passed = 1`,
        ]) as Promise<
          [
            { day: string; metric: string; value: number }[],
            { n: number; since: number | null }[],
            { id: string; topic: string }[],
            { n: number; since: number | null }[],
            { state: string; n: number; since: number }[],
            { bills: number; payments: number; journals: number; statements: number }[],
            { finishedAt: number; checks: string; passed: number }[],
            { passedAt: number | null }[],
          ]
        >,
        pressure(ctx),
        storage(ctx),
      ]);
      const days = Array.from({ length: 14 }, (_, i) => {
        const day = addDays(today, -i);
        const of = (metric: string) => usage.find((u) => u.day === day && u.metric === metric)?.value ?? 0;
        return {
          day,
          requests: of('requests'),
          read: of('d1_read'),
          written: of('d1_written'),
          scheduled: of('cron'),
          errors: of('errors'),
          conflicts: of('conflicts'),
          throttled: of('throttled'),
        };
      });
      const now = days[0] as (typeof days)[number];
      const gap = gaps[0] ?? { bills: 0, payments: 0, journals: 0, statements: 0 };
      const late = money.find((m) => m.state === 'unmatched');
      const pending = money.find((m) => m.state === 'pending');
      const last = drills[0];
      const part = ownShare(ctx);
      const share = (n: number) => n / Math.max(1, now.requests);
      const found: [Warning, boolean, number, number | null][] = [
        ['allowance_critical', used >= PAUSE_INTAKE_AT, Math.round(used * 100), null],
        ['allowance_paused', used >= DEFER_AT && used < PAUSE_INTAKE_AT, Math.round(used * 100), null],
        ['allowance_look', used >= LOOK_AT && used < DEFER_AT, Math.round(used * 100), null],
        ['storage', (size ?? 0) >= STORAGE_LIMIT * LOOK_AT, Math.round(((size ?? 0) / STORAGE_LIMIT) * 100), null],
        ['schedule_quiet', now.scheduled === 0 && ctx.now % DAY > HOUR, 0, null],
        ['failed_tasks', dead.length > 0, dead.length, null],
        ['tasks_late', (queue[0]?.since ?? ctx.now) < ctx.now - HOUR, queue[0]?.n ?? 0, queue[0]?.since ?? null],
        ['late_money', Boolean(late), late?.n ?? 0, late?.since ?? null],
        ['unverified_money', Boolean(pending), pending?.n ?? 0, pending?.since ?? null],
        ['book_gaps', gap.bills + gap.payments + gap.journals + gap.statements > 0, gap.bills + gap.payments + gap.journals + gap.statements, null],
        ['stuck_holds', (holds[0]?.n ?? 0) > 0, holds[0]?.n ?? 0, holds[0]?.since ?? null],
        ['failures', now.errors >= 5 && share(now.errors) >= 0.01, now.errors, null],
        ['conflicts', now.conflicts >= 50 && share(now.conflicts) >= 0.05, now.conflicts, null],
        ['throttled', now.throttled >= 50, now.throttled, null],
        ['drill_failed', last?.passed === 0, 0, last?.finishedAt ?? null],
        ['drill_missing', last?.passed !== 0 && (proof[0]?.passedAt ?? 0) < ctx.now - 90 * DAY, 0, proof[0]?.passedAt ?? null],
      ];
      return {
        asOf: ctx.now,
        environment: ctx.env.ENVIRONMENT,
        version,
        release: ctx.env.RELEASE,
        warnings: found.filter(([, on]) => on).map(([kind, , n, since]) => ({ kind, n, since })),
        limits: { requests: DAILY_LIMITS.requests * part, read: DAILY_LIMITS.d1_read * part, written: DAILY_LIMITS.d1_written * part, storage: STORAGE_LIMIT },
        storage: size,
        used,
        paused: used >= DEFER_AT,
        pausesAt: DEFER_AT,
        optionalJobs: jobList().filter((j) => !j.essential).length,
        days,
        queue: { n: queue[0]?.n ?? 0, since: queue[0]?.since ?? null },
        failed: dead,
        holds: { n: holds[0]?.n ?? 0, since: holds[0]?.since ?? null },
        lateMoney: { n: late?.n ?? 0, since: late?.since ?? null },
        unverified: { n: pending?.n ?? 0, since: pending?.since ?? null },
        gaps: gap,
        drills: drills.map((d) => ({ ...d, passed: d.passed === 1, checks: json<Record<string, boolean>>(d.checks, {}) })),
      };
    },
  });

  read(app, {
    path: '/v1/ops/requests/:id',
    tag: 'system',
    summary: 'What one request changed and which tasks it started, found by the reference in an error message',
    access: 'staff',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      need(ctx, 'ops.read', null);
      const [changes, tasks] = await ctx.db.many([
        sql`SELECT a.id, a.at, a.action, a.target, u.name AS who, substr(a.actor || ':', 1, instr(a.actor || ':', ':') - 1) AS kind, b.name AS branch FROM audit a
            LEFT JOIN users u ON u.id = substr(a.actor, 7) AND a.actor = 'staff:' || u.id LEFT JOIN branches b ON b.id = a.branch_id WHERE a.request_id = ${params.id} ORDER BY a.id LIMIT 100`,
        sql`SELECT id, topic, state, attempts, last_error AS reason, due_at AS dueAt, done_at AS doneAt FROM outbox WHERE request_id = ${params.id} ORDER BY created_at, id LIMIT 100`,
      ]);
      return { requestId: params.id, changes, tasks };
    },
  });

  const one = lazy(() => z.object({ id }));
  /** Only a task that gave up can be decided on, and only once. */
  const failed = (eventId: string) => guard('not_failed', sql`(SELECT state FROM outbox WHERE id = ${eventId}) = 'dead'`);

  write(app, {
    path: '/v1/ops/tasks/:id/retry',
    tag: 'system',
    summary: 'Try a failed task again. Its result and its delivery commit together, so it cannot happen twice',
    access: 'staff',
    params: one,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'ops.read', null);
      return {
        body: { state: 'pending' },
        write: [
          failed(params.id),
          sql`UPDATE outbox SET state = 'pending', attempts = 0, due_at = ${ctx.now}, done_at = NULL, lease_by = NULL, lease_until = NULL WHERE id = ${params.id}`,
        ],
        audit: { action: 'ops.task_retry', target: params.id },
      };
    },
  });

  write(app, {
    path: '/v1/ops/tasks/:id/leave',
    tag: 'system',
    summary: 'Close a failed task without doing it',
    access: 'staff',
    params: one,
    body: () => obj({ reason: z.enum(LEAVE_REASONS) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'ops.read', null);
      return {
        body: { state: 'suppressed' },
        write: [failed(params.id), sql`UPDATE outbox SET state = 'suppressed', last_error = ${body.reason}, done_at = ${ctx.now} WHERE id = ${params.id}`],
        audit: { action: 'ops.task_leave', target: params.id, detail: { reason: body.reason } },
      };
    },
  });

  write(app, {
    path: '/v1/ops/drills',
    tag: 'system',
    summary: 'Record a recovery drill. It counts as passed only when every check held',
    access: 'staff',
    body: () =>
      obj({
        startedAt: instant,
        finishedAt: instant,
        release: required(80),
        checks: obj(Object.fromEntries(DRILL_CHECKS.map((c) => [c, z.boolean()])) as Record<(typeof DRILL_CHECKS)[number], z.ZodBoolean>),
      }),
    handler: async (ctx, { body }) => {
      const actor = need(ctx, 'ops.read', null);
      if (body.finishedAt <= body.startedAt) throw invalid('time_order');
      if (body.finishedAt > ctx.now + 60) throw invalid('date_future');
      const passed = DRILL_CHECKS.every((c) => body.checks[c]);
      const drillId = newId('drl');
      return {
        status: 201,
        body: { id: drillId, passed },
        write: [
          insert('recovery_drills', {
            id: drillId,
            started_at: body.startedAt,
            finished_at: body.finishedAt,
            source_release: body.release,
            checks: JSON.stringify(body.checks),
            passed: passed ? 1 : 0,
            actor: actor.id,
          }),
        ],
        audit: { action: 'ops.drill', target: drillId, detail: { passed } },
      };
    },
  });
}
