import type { Ctx } from './context.ts';
import { insertMany, type Statement, sql } from './db.ts';
import { log } from './log.ts';

/** Free plan allowances per UTC day. Recheck against the provider before launch. */
export const DAILY_LIMITS = { requests: 100_000, d1_read: 5_000_000, d1_written: 100_000 } as const;
/** Each database may hold this much on the free plan, in bytes. */
export const STORAGE_LIMIT = 500_000_000;
/** Nonessential jobs pause from here on. */
export const DEFER_AT = 0.85;
/** New public bookings pause from here on. The desk and existing visits carry on. */
export const PAUSE_INTAKE_AT = 0.95;
export type Metric = keyof typeof DAILY_LIMITS | 'errors' | 'conflicts' | 'throttled' | 'cron' | 'storage';

// Counters are totals for this isolate, not request state. They are flushed in small batches so
// that measuring usage does not itself double the number of writes.
const pending = new Map<string, number>();
let flushedAt = 0;
const FLUSH_SECONDS = 30;
const FLUSH_REQUESTS = 50;

function bump(day: string, metric: Metric, by: number): void {
  if (by > 0) pending.set(`${day} ${metric}`, (pending.get(`${day} ${metric}`) ?? 0) + by);
}

export function count(ctx: Ctx, metric: Metric, by = 1): void {
  bump(new Date(ctx.now * 1000).toISOString().slice(0, 10), metric, by);
}

/** Everything one request or job used. Storage is a level, not a sum, so the day keeps its highest value. */
export function countUse(ctx: Ctx): void {
  count(ctx, 'requests');
  count(ctx, 'd1_read', ctx.db.usage.read);
  count(ctx, 'd1_written', ctx.db.usage.written);
  const key = `${new Date(ctx.now * 1000).toISOString().slice(0, 10)} storage`;
  if (ctx.db.usage.size > (pending.get(key) ?? 0)) pending.set(key, ctx.db.usage.size);
}

/** The part of the account's allowances that this environment may use, from 0 to 1. */
export const ownShare = (ctx: Ctx): number => Number(ctx.env.ALLOWANCE_SHARE) || 1;

/**
 * Share of the tightest daily allowance already used. 1 means nothing is left. The allowances belong to
 * the account, so each environment may only use its own part of them.
 */
export async function pressure(ctx: Ctx): Promise<number> {
  const day = new Date(ctx.now * 1000).toISOString().slice(0, 10);
  const rows = await ctx.db.all<{ metric: string; value: number }>(sql`SELECT metric, value FROM usage_daily WHERE day = ${day}`);
  const part = ownShare(ctx);
  let worst = 0;
  for (const r of rows) {
    const limit = DAILY_LIMITS[r.metric as keyof typeof DAILY_LIMITS];
    if (limit) worst = Math.max(worst, r.value / (limit * part));
  }
  return worst;
}

/** Share of the database's storage in use, from the last answer it gave. */
export const storageUsed = (ctx: Ctx): number => ctx.db.usage.size / STORAGE_LIMIT;

export function takeUsage(): Statement[] {
  const rows = [...pending].map(([k, v]) => [...k.split(' '), v] as [string, string, number]);
  pending.clear();
  return insertMany('usage_daily', ['day', 'metric', 'value'], rows).map((s) => ({
    sql: s.sql.replace(
      ' ORDER BY key',
      " WHERE true ON CONFLICT (day, metric) DO UPDATE SET value = CASE metric WHEN 'storage' THEN max(value, excluded.value) ELSE value + excluded.value END",
    ),
    args: s.args,
  }));
}

export function recordUsage(ctx: Ctx, path: string, status: number, ms: number): void {
  countUse(ctx);
  if (status >= 500) count(ctx, 'errors');
  if (status === 409) count(ctx, 'conflicts');
  if (status === 429) count(ctx, 'throttled');
  if (status >= 500 || ms > 1000) {
    log(status >= 500 ? 'error' : 'warn', 'request', { requestId: ctx.requestId, path, status, ms, queries: ctx.db.usage.queries, read: ctx.db.usage.read });
  }
  const total = [...pending].filter(([k]) => k.endsWith(' requests')).reduce((a, [, v]) => a + v, 0);
  if (ctx.now - flushedAt >= FLUSH_SECONDS || total >= FLUSH_REQUESTS) {
    flushedAt = ctx.now;
    ctx.defer(ctx.db.write(takeUsage()).catch(() => log('warn', 'usage_flush_failed')));
  }
}
