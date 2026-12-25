import { addDays, daysBetween, type Interval, mergeIntervals, toInstant, toLocal, weekday } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { sql } from '../../core/db.ts';
import { conflict } from '../../core/errors.ts';
import type { Affected } from '../scheduling-writes.ts';

export interface WeekHours {
  weekday: number;
  opens: number;
  closes: number;
}
interface Upcoming extends Affected {
  /** From the first to the last unit in use, cleaning included. */
  from: number;
  to: number;
  series: number;
}

/** Visits still to come, each with the time it takes up in the salon. */
export function upcoming(ctx: Ctx, branchId: string): Promise<Upcoming[]> {
  return ctx.db.all<Upcoming>(sql`
    SELECT v.id, v.code, v.starts, NULL AS resourceId, v.series_id IS NOT NULL AS series, MIN(c.starts) AS "from", MAX(c.ends) AS "to" FROM visits v JOIN claims c ON c.visit_id = v.id
    WHERE v.branch_id = ${branchId} AND v.state IN ('confirmed','arrived','in_service') AND v.ends > ${ctx.now} GROUP BY v.id ORDER BY v.starts LIMIT 5000`);
}

/** Whether a time falls inside the weekly opening hours. Hours that run on past midnight count as one stretch, as they do when booking. */
export function insideWeek(hours: readonly WeekHours[], zone: string): (from: number, to: number) => boolean {
  const known = new Map<string, Interval[]>();
  const open = (date: string) => {
    const old = known.get(date);
    if (old) return old;
    const list = [date, addDays(date, 1)].flatMap((d) =>
      hours.filter((h) => h.weekday === weekday(d)).map((h) => ({ start: toInstant(d, h.opens, zone), end: toInstant(d, h.closes, zone) })),
    );
    const merged = mergeIntervals(list);
    known.set(date, merged);
    return merged;
  };
  return (from, to) => open(toLocal(from, zone).date).some((w) => w.start <= from && to <= w.end);
}

/** Visits that new opening hours leave outside, and those they take in again. Visits that were outside before are not news. */
export function movedByHours(rows: readonly Upcoming[], zone: string, was: readonly WeekHours[], now: readonly WeekHours[]) {
  const [before, after] = [insideWeek(was, zone), insideWeek(now, zone)];
  return { out: rows.filter((v) => !after(v.from, v.to) && before(v.from, v.to)), back: rows.filter((v) => after(v.from, v.to)) };
}

/** The same for how far ahead people can book. A series may reach further on purpose, so it stays out of this. */
export function movedByHorizon(rows: readonly Upcoming[], zone: string, today: string, was: number, now: number) {
  const ahead = (v: Upcoming) => daysBetween(today, toLocal(v.starts, zone).date);
  const single = rows.filter((v) => !v.series);
  return { out: single.filter((v) => ahead(v) > now && ahead(v) <= was), back: single.filter((v) => ahead(v) <= now) };
}

/** Whoever saves has seen how many visits end up outside. When that number is no longer true, the save stops and gives the new one. */
export function acceptOutside(out: readonly Affected[], accepted: number): void {
  if (out.length !== accepted) throw conflict('visits_outside', { count: out.length });
}

export const brief = (list: readonly Affected[]) => list.slice(0, 200).map(({ id, code, starts }) => ({ id, code, starts, resourceId: null }));
export const idsOf = (list: readonly Affected[]) => JSON.stringify(list.map((v) => v.id));
