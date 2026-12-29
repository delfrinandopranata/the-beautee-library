import { addDays, dayBounds, type Interval, mergeIntervals, subtractIntervals, zoneOffset } from '@tbl/domain';
import { sql } from '../../core/db.ts';
import type { BranchRow } from '../branches.ts';
import { entriesOn, openMinutes, type RosterException, type RosterRule } from '../operations/hours.ts';
import type { Range } from './range.ts';

export const minutes = (list: readonly Interval[]) => Math.round(list.reduce((a, i) => a + i.end - i.start, 0) / 60);
/** The parts of `a` that also lie in `b`. */
export const inside = (a: readonly Interval[], b: readonly Interval[]) => subtractIntervals(mergeIntervals(a), subtractIntervals(mergeIntervals(a), mergeIntervals(b)));
export const span = (x: { starts: number; ends: number }): Interval => ({ start: x.starts, end: x.ends });
export const group = <T extends { resource: string }>(rows: readonly T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const list = m.get(r.resource);
    if (list) list.push(r);
    else m.set(r.resource, [r]);
  }
  return m;
};

export interface Claim {
  resource: string;
  starts: number;
  ends: number;
  /** When the client's own time ends. What a claim holds after that is cleaning. */
  done: number;
}
export const serving = (list: readonly Claim[]) => mergeIntervals(list.filter((x) => x.starts < x.done).map((x) => ({ start: x.starts, end: Math.min(x.ends, x.done) })));

export type DutyRows = [{ weekday: number; opens: number; closes: number }[], { date_from: string; date_to: string }[], RosterRule[], RosterException[]];

/** What `dutyOf` needs, in the order of `DutyRows`. */
export const dutyQueries = (branchId: string, r: Range) => [
  sql`SELECT weekday, opens, closes FROM branch_hours WHERE branch_id = ${branchId}`,
  sql`SELECT date_from, date_to FROM branch_closures WHERE branch_id = ${branchId} AND date_to >= ${r.from} AND date_from <= ${r.to}`,
  sql`SELECT staff_id AS staffId, branch_id AS branchId, weekday, kind, starts, ends, valid_from AS validFrom, valid_to AS validTo FROM roster_rules
      WHERE branch_id = ${branchId} AND valid_from <= ${r.to} AND (valid_to IS NULL OR valid_to >= ${r.from})`,
  sql`SELECT id, staff_id AS staffId, branch_id AS branchId, date, kind, starts, ends, note FROM roster_exceptions WHERE branch_id = ${branchId} AND date BETWEEN ${r.from} AND ${r.to}`,
];

/** Opening hours and shifts of a range as instants, before leave and blocked time are taken off. */
export function dutyOf(
  people: readonly string[],
  b: Pick<BranchRow, 'id' | 'time_zone'>,
  r: Range,
  { hours, closures, rules, exceptions }: { hours: DutyRows[0]; closures: DutyRows[1]; rules: DutyRows[2]; exceptions: DutyRows[3] },
) {
  const open: Interval[] = [];
  const duty = new Map<string, Interval[]>(people.map((p) => [p, []]));
  /** Minutes of breaks and training. */
  const pauses = new Map<string, number>();
  const closed = new Set<string>();
  for (let i = 0; i < r.days; i++) {
    const date = addDays(r.from, i);
    const bounds = dayBounds(date, b.time_zone);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    // Local minutes only need the zone table again on a day when clocks change.
    const change = zoneOffset(bounds.start, b.time_zone) - zoneOffset(bounds.end, b.time_zone);
    const at = (minute: number) => {
      const plain = bounds.start + minute * 60;
      return change === 0 || zoneOffset(plain, b.time_zone) === zoneOffset(bounds.start, b.time_zone) ? plain : plain + change;
    };
    const today = hours.filter((h) => h.weekday === weekday);
    if (!today.length || closures.some((c) => c.date_from <= date && date <= c.date_to)) closed.add(date);
    if (closures.some((c) => c.date_from <= date && date <= c.date_to)) continue;
    for (const h of today) open.push({ start: at(h.opens), end: at(h.closes) });
    for (const p of people) {
      const { rows } = entriesOn(rules, exceptions, p, b.id, date);
      duty.get(p)?.push(...openMinutes(rows).map((x) => ({ start: at(x.start), end: at(x.end) })));
      for (const x of rows) if (x.kind === 'break' || x.kind === 'training') pauses.set(x.kind, (pauses.get(x.kind) ?? 0) + x.ends - x.starts);
    }
  }
  return { open, duty, pauses, closed };
}
