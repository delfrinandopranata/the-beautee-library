import { describe, expect, it } from 'vitest';
import { openingStatus } from '../src/index.ts';

// 2026-12-21 is a Monday.
const week = { hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: 540, closes: 1200 })), closures: [] };

describe('opening status', () => {
  it('says until when the salon is open, up to the last minute', () => {
    expect(openingStatus(week, '2026-12-21', 540)).toEqual({ open: true, until: 1200 });
    expect(openingStatus(week, '2026-12-21', 1199)).toEqual({ open: true, until: 1200 });
  });
  it('names the next opening today, tomorrow or after the weekend', () => {
    expect(openingStatus(week, '2026-12-21', 500)).toEqual({ open: false, next: { date: '2026-12-21', days: 0, opens: 540 } });
    expect(openingStatus(week, '2026-12-21', 1200)).toEqual({ open: false, next: { date: '2026-12-22', days: 1, opens: 540 } });
    expect(openingStatus(week, '2026-12-25', 1300)).toEqual({ open: false, next: { date: '2026-12-28', days: 3, opens: 540 } });
  });
  it('is closed during a break in the day', () => {
    const split = {
      hours: [
        { weekday: 1, opens: 840, closes: 1200 },
        { weekday: 1, opens: 540, closes: 720 },
      ],
      closures: [],
    };
    expect(openingStatus(split, '2026-12-21', 780)).toEqual({ open: false, next: { date: '2026-12-21', days: 0, opens: 840 } });
  });
  it('skips closed dates, however long', () => {
    const shut = { ...week, closures: [{ dateFrom: '2026-12-21', dateTo: '2027-01-03' }] };
    expect(openingStatus(shut, '2026-12-21', 600)).toEqual({ open: false, next: { date: '2027-01-04', days: 14, opens: 540 } });
  });
  it('follows hours past midnight, and has no closing time when it never closes', () => {
    const late = {
      hours: [
        { weekday: 1, opens: 600, closes: 1440 },
        { weekday: 2, opens: 0, closes: 120 },
      ],
      closures: [],
    };
    expect(openingStatus(late, '2026-12-21', 1400)).toEqual({ open: true, until: 120 });
    expect(openingStatus({ hours: [late.hours[0]!], closures: [] }, '2026-12-21', 1400)).toEqual({ open: true, until: 1440 });
    const always = { hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: 0, closes: 1440 })), closures: [] };
    expect(openingStatus(always, '2026-12-21', 700)).toEqual({ open: true, until: null });
  });
  it('promises nothing when no hours are set', () => {
    expect(openingStatus({ hours: [], closures: [] }, '2026-12-21', 700)).toEqual({ open: false, next: null });
  });
});
