import { addDays, dayBounds, toInstant, toLocal, weekday } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { every } from '../../core/jobs.ts';
import { tellManagers } from '../notices.ts';
import { addUp } from './ledger-groups.ts';

/** By then the last bills are paid and in the books. */
const AFTER = 3600;
/** Later than this it is no longer news. */
const UNTIL = 8 * 3600;

/** The day that has just ended for one outlet, or null. An outlet may close at midnight, so yesterday counts too. */
async function ended(ctx: Ctx, b: { id: string; time_zone: string }): Promise<string | null> {
  const today = toLocal(ctx.now, b.time_zone).date;
  for (const date of [today, addDays(today, -1)]) {
    const { closes } = (await ctx.db.one<{ closes: number | null }>(
      sql`SELECT MAX(closes) AS closes FROM branch_hours WHERE branch_id = ${b.id} AND weekday = ${weekday(date)}`,
    )) ?? { closes: null };
    if (closes === null) continue;
    const from = toInstant(date, closes, b.time_zone) + AFTER;
    if (ctx.now >= from && ctx.now < from + UNTIL) return date;
  }
  return null;
}

async function summary(ctx: Ctx, b: { id: string; time_zone: string }, date: string): Promise<Statement[]> {
  const key = `day-end:${b.id}:${date}`;
  if (await ctx.db.one(sql`SELECT 1 FROM notifications WHERE event_id > ${`${key}:`} AND event_id < ${`${key};`} LIMIT 1`)) return [];
  const { start, end } = dayBounds(date, b.time_zone);
  const next = dayBounds(addDays(date, 1), b.time_zone);
  const [states, later, ledger] = (await ctx.db.many([
    sql`SELECT state, COUNT(*) AS n FROM visits WHERE branch_id = ${b.id} AND starts >= ${start} AND starts < ${end} GROUP BY state`,
    sql`SELECT COUNT(*) AS n FROM visits WHERE branch_id = ${b.id} AND starts >= ${next.start} AND starts < ${next.end} AND state = 'confirmed'`,
    // The same net sales as on the overview, which the notice opens.
    sql`SELECT e.account, a.type, SUM(e.credit) - SUM(e.debit) AS credit FROM journals j JOIN entries e ON e.journal_id = j.id JOIN accounts a ON a.code = e.account
      WHERE j.branch_id = ${b.id} AND j.date = ${date} AND j.posted = 1 AND a.type = 'revenue' GROUP BY e.account, a.type`,
  ])) as [{ state: string; n: number }[], { n: number }[], { account: string; type: string; credit: number }[]];
  const of = (...names: string[]) => states.filter((s) => names.includes(s.state)).reduce((n, s) => n + s.n, 0);
  const [visits, missed, open, amount] = [of('completed'), of('no_show'), of('confirmed', 'arrived', 'in_service'), addUp(ledger).net];
  if (!visits && !missed && !open && !amount) return [];
  return tellManagers(ctx, {
    kind: open ? 'day_end_open' : 'day_end',
    key,
    branchId: b.id,
    params: { from: date, to: date, visits, missed, open, amount, next: later[0]?.n ?? 0 },
  });
}

/** One message an hour after closing, to whoever manages the outlet. A day without visits or sales has none. */
every('day-end', false, async (ctx) => {
  const outlets = await ctx.db.all<{ id: string; time_zone: string }>(sql`SELECT id, time_zone FROM branches WHERE status = 'open' ORDER BY id LIMIT 20`);
  for (const b of outlets) {
    const date = await ended(ctx, b);
    if (date) await ctx.db.write(await summary(ctx, b, date));
  }
});
