import type { Ctx } from './context.ts';
import { insertMany, type Statement } from './db.ts';
import { log } from './log.ts';

/** Free plan allowances per UTC day. Recheck against the provider before launch. */
export const DAILY_LIMITS = { requests: 100_000, d1_read: 5_000_000, d1_written: 100_000 } as const;
export const STORAGE_LIMIT = 500_000_000;
export type Metric = keyof typeof DAILY_LIMITS | 'errors' | 'conflicts' | 'throttled' | 'cron';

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

export function takeUsage(): Statement[] {
  const rows = [...pending].map(([k, v]) => [...k.split(' '), v] as [string, string, number]);
  pending.clear();
  return insertMany('usage_daily', ['day', 'metric', 'value'], rows).map((s) => ({
    sql: s.sql.replace(' ORDER BY key', ' WHERE true ON CONFLICT (day, metric) DO UPDATE SET value = value + excluded.value'),
    args: s.args,
  }));
}

export function recordUsage(ctx: Ctx, path: string, status: number, ms: number): void {
  count(ctx, 'requests');
  count(ctx, 'd1_read', ctx.db.usage.read);
  count(ctx, 'd1_written', ctx.db.usage.written);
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
