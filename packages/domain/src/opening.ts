import { addDays, type LocalDate, weekday } from './time.ts';

export interface OpeningTimes {
  hours: readonly { weekday: number; opens: number; closes: number }[];
  closures: readonly { dateFrom: string; dateTo: string }[];
}

/** Open now, with the minute of the day it closes, or closed, with the next day and minute it opens. */
export type OpeningStatus = { open: true; until: number | null } | { open: false; next: { date: LocalDate; days: number; opens: number } | null };

const DAY_END = 1440;

/** The hours of one date, in order. A closed date has none, whatever its weekday says. */
function hoursOf(o: OpeningTimes, date: LocalDate) {
  if (o.closures.some((c) => c.dateFrom <= date && date <= c.dateTo)) return [];
  return o.hours.filter((h) => h.weekday === weekday(date)).sort((a, b) => a.opens - b.opens);
}

export function openingStatus(o: OpeningTimes, date: LocalDate, minute: number): OpeningStatus {
  const now = hoursOf(o, date).find((h) => h.opens <= minute && minute < h.closes);
  if (now) {
    if (now.closes < DAY_END) return { open: true, until: now.closes };
    // Open past midnight: the closing time is tomorrow's, unless that is a full day as well.
    const early = hoursOf(o, addDays(date, 1)).find((h) => h.opens === 0);
    if (!early) return { open: true, until: DAY_END };
    return { open: true, until: early.closes < DAY_END ? early.closes : null };
  }
  // A closure can last weeks, so the search goes past the first one.
  for (let days = 0; days <= 60; days++) {
    const day = addDays(date, days);
    const next = hoursOf(o, day).find((h) => days > 0 || h.opens > minute);
    if (next) return { open: false, next: { date: day, days, opens: next.opens } };
  }
  return { open: false, next: null };
}
