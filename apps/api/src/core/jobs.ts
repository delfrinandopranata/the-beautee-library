import type { Ctx } from './context.ts';
import { newId } from './crypto.ts';
import { Db, type Guard, json, type SqlValue, type Statement, sql } from './db.ts';
import { ApiError, databaseCode } from './errors.ts';
import { log } from './log.ts';
import { count, countUse, DEFER_AT, pressure, storageUsed, takeUsage } from './usage.ts';

export interface OutboxEvent {
  id: string;
  topic: string;
  branchId: string | null;
  payload: Record<string, SqlValue>;
  requestId: string;
  attempts: number;
}

/** What to do with an event. Consent and state are checked again here, at the moment of delivery. */
export type Delivery = { write: (Statement | Guard)[]; deliveryId?: string } | { suppress: string };

export type Handler = (ctx: Ctx, event: OutboxEvent) => Promise<Delivery>;

const handlers = new Map<string, Handler[]>();
const jobs: { name: string; essential: boolean; run: (ctx: Ctx) => Promise<void> }[] = [];

/** Several areas may react to one event. Their writes commit together, once. */
export function onEvent(topic: string, handler: Handler): void {
  handlers.set(topic, [...(handlers.get(topic) ?? []), handler]);
}

async function deliver(ctx: Ctx, event: OutboxEvent): Promise<Delivery> {
  const results: Delivery[] = [];
  for (const handler of handlers.get(event.topic) ?? []) results.push(await handler(ctx, event));
  const done = results.filter((r) => 'write' in r);
  if (done.length) return { write: done.flatMap((r) => r.write) };
  return results.find((r) => 'suppress' in r) ?? { suppress: 'no_handler' };
}

/** A bounded periodic task. Nonessential ones pause when the daily allowance runs low. */
export function every(name: string, essential: boolean, run: (ctx: Ctx) => Promise<void>): void {
  jobs.push({ name, essential, run });
}

const waiting: { name: string; run: (ctx: Ctx) => Promise<void> }[] = [];
/**
 * A task that also runs between its turns, for work that should not wait an hour. It must be cheap when there is nothing
 * to do. It leaves a tick alone that already had many events to deliver, and a day that has used more than half its allowance.
 */
export function betweenTurns(name: string, run: (ctx: Ctx) => Promise<void>): void {
  waiting.push({ name, run });
}
const closing: typeof waiting = [];
/** A task for the end of every run, also a busy one, because it passes on what the events have just left behind. Only a tight day skips it. */
export function afterEvents(name: string, run: (ctx: Ctx) => Promise<void>): void {
  closing.push({ name, run });
}
const ROOM_UNTIL = 0.6;
const FEW_EVENTS = 5;

export const MAX_ATTEMPTS = 6;
const LEASE = 120;
const BATCH = 15;

interface Row {
  id: string;
  topic: string;
  branch_id: string | null;
  payload: string;
  request_id: string;
  attempts: number;
}

/**
 * Lease a short batch, deliver each event and record the result in the same transaction as the
 * delivery itself. A crash leaves the lease to expire, after which the event is tried again.
 */
export async function dispatch(ctx: Ctx, limit = BATCH): Promise<number> {
  const worker = newId('run');
  const rows = await ctx.db.all<Row>(sql`
    UPDATE outbox SET state = 'leased', lease_by = ${worker}, lease_until = ${ctx.now + LEASE}, attempts = attempts + 1
    WHERE id IN (
      SELECT id FROM outbox WHERE (state = 'pending' AND due_at <= ${ctx.now}) OR (state = 'leased' AND lease_until < ${ctx.now})
      ORDER BY due_at LIMIT ${limit}
    ) RETURNING id, topic, branch_id, payload, request_id, attempts`);
  for (const row of rows) {
    const mine = { code: 'lease_lost', check: sql`EXISTS (SELECT 1 FROM outbox WHERE id = ${row.id} AND lease_by = ${worker} AND state = 'leased')` };
    // Whatever a delivery starts stays under the request that caused it.
    const cause: Ctx = { ...ctx, requestId: row.request_id || ctx.requestId };
    try {
      if (row.attempts > MAX_ATTEMPTS) throw new ApiError(500, 'attempts_exhausted');
      const result = await deliver(cause, {
        id: row.id,
        topic: row.topic,
        branchId: row.branch_id,
        payload: json(row.payload, {}),
        requestId: row.request_id,
        attempts: row.attempts,
      });
      if ('suppress' in result) {
        await ctx.db.write([mine, sql`UPDATE outbox SET state = 'suppressed', last_error = ${result.suppress}, done_at = ${ctx.now}, lease_by = NULL WHERE id = ${row.id}`]);
      } else {
        await ctx.db.write([
          mine,
          ...result.write,
          sql`UPDATE outbox SET state = 'sent', delivery_id = ${result.deliveryId ?? row.id}, done_at = ${ctx.now}, lease_by = NULL, last_error = NULL WHERE id = ${row.id}`,
        ]);
      }
      if (row.attempts > 1) log('info', 'event_recovered', { eventId: row.id, topic: row.topic, requestId: row.request_id, attempts: row.attempts });
    } catch (error) {
      const dead = row.attempts >= MAX_ATTEMPTS;
      const reason = databaseCode(error) ?? (error instanceof ApiError ? error.code : error instanceof Error ? error.name : 'unknown');
      const delay = Math.min(3600, 60 * 2 ** row.attempts);
      log(dead ? 'error' : 'warn', dead ? 'event_dead' : 'event_retry', { eventId: row.id, topic: row.topic, requestId: row.request_id, attempts: row.attempts, reason });
      await ctx.db.write([
        sql`UPDATE outbox SET state = ${dead ? 'dead' : 'pending'}, last_error = ${reason}, due_at = ${ctx.now + delay}, lease_by = NULL, done_at = ${dead ? ctx.now : null} WHERE id = ${row.id} AND lease_by = ${worker}`,
      ]);
    }
  }
  return rows.length;
}

// Seconds between runs of a schedule such as "*/5 * * * *".
const cadence = (cron: string): number => Number(/^\*\/(\d+) /.exec(cron)?.[1] ?? 5) * 60;

export async function runScheduled(env: Env, exec: { waitUntil(p: Promise<unknown>): void }, at: number, cron = '*/5 * * * *'): Promise<void> {
  const ctx: Ctx = {
    env,
    db: new Db(env.DB),
    actor: { kind: 'system', id: 'system', csrf: '' },
    requestId: newId('job'),
    locale: 'id',
    now: at,
    ip: '',
    req: new Request('https://internal/cron'),
    setHeader: () => {},
    defer: (p) => exec.waitUntil(p),
  };
  const used = await pressure(ctx);
  const tight = used >= DEFER_AT;
  if (tight) log('warn', 'allowance_low', { requestId: ctx.requestId });
  if (storageUsed(ctx) >= DEFER_AT) log('warn', 'storage_low', { requestId: ctx.requestId, bytes: ctx.db.usage.size });
  const delivered = await dispatch(ctx);
  // One job per tick keeps each run inside the CPU allowance. All of them come round in turn,
  // whatever the schedule of this environment is.
  const eligible = jobs.filter((j) => j.essential || !tight);
  const job = eligible[Math.floor(at / cadence(cron)) % Math.max(1, eligible.length)];
  const room = used < ROOM_UNTIL && delivered < FEW_EVENTS;
  for (const task of [...(job ? [job] : []), ...(room ? waiting.filter((x) => x.name !== job?.name) : []), ...(tight ? [] : closing)]) {
    try {
      await task.run(ctx);
    } catch (error) {
      log('error', 'job_failed', { job: task.name, requestId: ctx.requestId, reason: databaseCode(error) ?? (error instanceof Error ? error.name : 'unknown') });
    }
  }
  count(ctx, 'cron');
  countUse(ctx);
  await ctx.db.write(takeUsage());
}

/** Which periodic tasks exist, and which of them wait while the allowance is low. */
export const jobList = (): { name: string; essential: boolean }[] => jobs.map(({ name, essential }) => ({ name, essential }));

/** Run every job once. Used by tests and by the operator console. */
export async function runAllJobs(ctx: Ctx): Promise<void> {
  for (const j of [...jobs, ...closing]) await j.run(ctx);
}
