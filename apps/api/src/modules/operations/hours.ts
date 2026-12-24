import { type Interval, mergeIntervals, subtractIntervals, toLocal, weekday } from '@tbl/domain';

export type ClockKind = 'in' | 'out' | 'break_start' | 'break_end';
export interface ClockEntry {
  id: string;
  staffId: string;
  kind: ClockKind;
  at: number;
  corrects: string | null;
  void: number;
}

/** Entries that count: a corrected entry gives way to its correction, and a removal leaves nothing. */
export function effective<E extends ClockEntry>(entries: readonly E[]): E[] {
  const replaced = new Set(entries.flatMap((e) => (e.corrects ? [e.corrects] : [])));
  return entries.filter((e) => !replaced.has(e.id) && !e.void).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** What someone may press next, given their last counted entry. */
export function nextKinds(last: ClockKind | null): ClockKind[] {
  if (last === 'in' || last === 'break_end') return ['break_start', 'out'];
  if (last === 'break_start') return ['break_end'];
  return ['in'];
}

export interface WorkDay {
  /** Local date on which the shift started. A shift past midnight belongs to that day. */
  date: string;
  worked: number;
  breaks: number;
  /** A clock-in without a clock-out. Its time is not counted until it is corrected. */
  open: boolean;
}

export function workDays(entries: readonly ClockEntry[], zone: string): WorkDay[] {
  const days = new Map<string, { worked: number; breaks: number; open: boolean }>();
  const day = (at: number) => {
    const date = toLocal(at, zone).date;
    const d = days.get(date) ?? { worked: 0, breaks: 0, open: false };
    days.set(date, d);
    return d;
  };
  let start: number | null = null;
  let pause: number | null = null;
  let rest = 0;
  for (const e of effective(entries)) {
    if (e.kind === 'in') {
      if (start !== null) day(start).open = true;
      start = e.at;
      pause = null;
      rest = 0;
    } else if (start === null) {
      day(e.at).open = true;
    } else if (e.kind === 'break_start') pause ??= e.at;
    else {
      if (pause !== null) rest += e.at - pause;
      pause = null;
      if (e.kind === 'out') {
        const d = day(start);
        d.worked += e.at - start - rest;
        d.breaks += rest;
        start = null;
      }
    }
  }
  if (start !== null) day(start).open = true;
  return [...days].map(([date, d]) => ({ date, worked: Math.floor(d.worked / 60), breaks: Math.floor(d.breaks / 60), open: d.open })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

export interface RosterRow {
  staffId: string;
  branchId: string;
  kind: string;
  starts: number;
  ends: number;
}
export interface RosterRule extends RosterRow {
  weekday: number;
  validFrom: string;
  validTo: string | null;
}
export interface RosterException extends RosterRow {
  id: string;
  date: string;
  note: string;
}

/** Entries of one person, outlet and date. Exceptions replace the weekly pattern of that date. */
export function entriesOn(
  rules: readonly RosterRule[],
  exceptions: readonly RosterException[],
  staffId: string,
  branchId: string,
  date: string,
): { rows: RosterRow[]; changed: boolean } {
  const special = exceptions.filter((e) => e.staffId === staffId && e.branchId === branchId && e.date === date);
  if (special.length) return { rows: special, changed: true };
  const day = weekday(date);
  return {
    rows: rules.filter((r) => r.staffId === staffId && r.branchId === branchId && r.weekday === day && r.validFrom <= date && (!r.validTo || r.validTo >= date)),
    changed: false,
  };
}

/** Minutes of the day someone can take clients: shifts without breaks, training and time off. */
export function openMinutes(rows: readonly { kind: string; starts: number; ends: number }[]): Interval[] {
  const span = (r: { starts: number; ends: number }) => ({ start: r.starts, end: r.ends });
  return subtractIntervals(mergeIntervals(rows.filter((r) => r.kind === 'work').map(span)), mergeIntervals(rows.filter((r) => r.kind !== 'work').map(span)));
}

/** Paid minutes of a day: shifts and training, without breaks. */
export function plannedMinutes(rows: readonly { kind: string; starts: number; ends: number }[]): number {
  const span = (r: { starts: number; ends: number }) => ({ start: r.starts, end: r.ends });
  const on = mergeIntervals(rows.filter((r) => r.kind === 'work' || r.kind === 'training').map(span));
  return subtractIntervals(on, mergeIntervals(rows.filter((r) => r.kind === 'break' || r.kind === 'off').map(span))).reduce((a, i) => a + i.end - i.start, 0);
}
