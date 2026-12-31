import { addDays, dayBounds, daysBetween, isLocalDate, toLocal, zoneOffset } from '@tbl/domain';
import * as z from 'zod';
import type { Ctx } from '../../core/context.ts';
import { type Statement, sql } from '../../core/db.ts';
import { invalid } from '../../core/errors.ts';
import { lazy, localDate } from '../../core/router.ts';
import type { BranchRow } from '../branches.ts';
import { compose } from '../crm/shared.ts';

export const rangeQuery = lazy(() => z.object({ from: localDate, to: localDate }));

export interface Range {
  from: string;
  to: string;
  days: number;
  /** Instants of the outlet's local midnights around the range. */
  start: number;
  end: number;
}

/** Whole local days of the outlet, no longer than the report can read cheaply. */
export function rangeOf(b: Pick<BranchRow, 'time_zone'>, q: { from: string; to: string }, max: number): Range {
  if (!isLocalDate(q.from) || !isLocalDate(q.to) || q.from > q.to) throw invalid('invalid_date');
  const days = daysBetween(q.from, q.to) + 1;
  if (days > max) throw invalid('range_too_long', { days: max });
  return { ...q, days, start: dayBounds(q.from, b.time_zone).start, end: dayBounds(q.to, b.time_zone).end };
}

/** The period of the same length that ends the day before. */
export function before(b: Pick<BranchRow, 'time_zone'>, r: Range): Range {
  const to = addDays(r.from, -1);
  const from = addDays(r.from, -r.days);
  return { from, to, days: r.days, start: dayBounds(from, b.time_zone).start, end: r.start };
}

/**
 * Seconds to add to a stored instant to get local wall time, as SQL. Most zones have one value for the
 * whole range. Where clocks change, each change becomes one more case.
 */
export function shift(column: string, r: Pick<Range, 'from' | 'to' | 'start' | 'end'>, zone: string): Statement {
  const first = zoneOffset(r.start, zone);
  const steps: { at: number; offset: number }[] = [];
  let last = first;
  if (zoneOffset(r.end, zone) !== first || r.end - r.start > 100 * 86_400) {
    // Weekly samples find the change, then halving finds its instant.
    for (let t = r.start; t < r.end; t += 7 * 86_400) {
      const next = Math.min(t + 7 * 86_400, r.end);
      const offset = zoneOffset(next, zone);
      if (offset === last) continue;
      let lo = t;
      let hi = next;
      while (hi - lo > 60) {
        const mid = Math.floor((lo + hi) / 2);
        if (zoneOffset(mid, zone) === last) lo = mid;
        else hi = mid;
      }
      steps.push({ at: Math.ceil(hi / 900) * 900, offset });
      last = offset;
    }
  }
  if (!steps.length) return compose(`(${column} + `, sql`${first})`);
  const parts: (string | Statement)[] = [`(${column} + CASE`];
  for (const s of [...steps].reverse()) parts.push(` WHEN ${column} >= `, sql`${s.at} THEN ${s.offset}`);
  return compose(...parts, sql` ELSE ${first} END)`);
}

export const todayIn = (ctx: Ctx, zone: string) => toLocal(ctx.now, zone).date;
/** A share, or null when there is nothing to divide by. Never a made-up zero. */
export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);
/** Groups smaller than this could point at a person, so only their existence is shown. */
export const SMALL_GROUP = 5;

/** Turns an instant into seconds on the outlet's clock. Where clocks do not change, the zone table is read once and not for every instant. */
export function wallClock(r: Range, zone: string): (t: number) => number {
  const first = zoneOffset(r.start, zone);
  const steady = zoneOffset(r.end, zone) === first && zoneOffset((r.start + r.end) / 2, zone) === first;
  return (t) => t + (steady ? first : zoneOffset(t, zone));
}

/** From Sunday, for seconds on the outlet's clock. 1 January 1970 was a Thursday. */
export const weekdayOf = (wall: number) => (Math.floor(wall / 86_400) + 4) % 7;
