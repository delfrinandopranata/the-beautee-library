import { describe, expect, it } from 'vitest';
import {
  addDays,
  allocate,
  type BookingPolicy,
  cancelOutcome,
  commission,
  csvCell,
  findStarts,
  type ItemPlan,
  place,
  priceSale,
  type ResourceState,
  subtractIntervals,
  toInstant,
  toLocal,
} from '../src/index.ts';

const T0 = 1_800_000_000;
const m = (n: number) => T0 + n * 60;
const span = (a: number, b: number) => ({ start: m(a), end: m(b) });
const day = [span(540, 1080)];
const colour: ItemPlan = {
  key: 'colour',
  clientMinutes: 90,
  people: ['rani', 'mira'],
  stages: [
    { offset: 0, minutes: 30, needs: [{ kind: 'person' }, { kind: 'chair' }] },
    { offset: 30, minutes: 30, needs: [{ kind: 'chair' }] },
    { offset: 60, minutes: 10, needs: [{ kind: 'person' }, { kind: 'chair' }, { kind: 'basin' }] },
    { offset: 70, minutes: 20, needs: [{ kind: 'person' }, { kind: 'chair' }] },
    { offset: 90, minutes: 10, needs: [{ kind: 'chair' }] },
  ],
};
const res = (id: string, kind: ResourceState['kind'], busy: [number, number][] = []): ResourceState => ({
  id,
  kind,
  capabilities: [],
  windows: day,
  busy: busy.map(([a, b]) => span(a, b)),
});

describe('availability', () => {
  it('reproduces the worked colour appointment', () => {
    const p = place([colour], [res('rani', 'person'), res('c1', 'chair'), res('b1', 'basin')], m(540));
    const minutes = (id: string) => p?.claims.filter((c) => c.resource === id).reduce((a, c) => a + (c.end - c.start) / 60, 0);
    expect([minutes('rani'), minutes('c1'), minutes('b1')]).toEqual([60, 100, 10]);
    expect(p?.end).toBe(m(630));
    expect(p?.release).toBe(m(640));
  });
  it('lets the stylist work elsewhere during processing but keeps the chair', () => {
    expect(place([colour], [res('rani', 'person', [[570, 600]]), res('c1', 'chair'), res('b1', 'basin')], m(540))).not.toBeNull();
    expect(place([colour], [res('rani', 'person'), res('c1', 'chair', [[570, 600]]), res('b1', 'basin')], m(540))).toBeNull();
  });
  it('a basin claim removes only the starts that need it', () => {
    const units = [res('rani', 'person'), res('c1', 'chair'), res('b1', 'basin', [[600, 610]])];
    const starts = [540, 550, 560, 570].map(m);
    expect(findStarts([colour], units, starts).map((p) => (p.start - T0) / 60)).toEqual([550, 560, 570]);
  });
  it('backtracks to a second professional and keeps one person for the item', () => {
    const p = place([colour], [res('rani', 'person', [[610, 620]]), res('mira', 'person'), res('c1', 'chair'), res('b1', 'basin')], m(540));
    expect(p?.items[0]?.person).toBe('mira');
  });
  it('rejects a break mid-service and cleanup past closing', () => {
    const rani = { ...res('rani', 'person'), windows: subtractIntervals(day, [span(605, 640)]) };
    expect(place([colour], [rani, res('c1', 'chair'), res('b1', 'basin')], m(540))).toBeNull();
    expect(place([colour], [res('rani', 'person'), res('c1', 'chair'), res('b1', 'basin')], m(990))).toBeNull();
  });
  it('sequences several services with transition time, or places none', () => {
    const cut: ItemPlan = { key: 'cut', clientMinutes: 60, people: ['mira'], stages: [{ offset: 0, minutes: 60, needs: [{ kind: 'person' }, { kind: 'room' }] }] };
    const units = [res('rani', 'person'), res('mira', 'person'), res('c1', 'chair'), res('b1', 'basin'), res('r1', 'room')];
    const p = place([colour, cut], units, m(540), 5);
    expect(p?.items[1]?.start).toBe(m(635));
    units[4] = res('r1', 'room', [[640, 650]]);
    expect(place([colour, cut], units, m(540), 5)).toBeNull();
  });
});

describe('money', () => {
  it('gives indivisible remainders to the largest fraction, stable on ties', () => {
    expect(allocate(100_001, [1, 1])).toEqual([50_001, 50_000]);
    for (let i = 0; i < 500; i++) expect(allocate(i, [5, 3, 2]).reduce((a, b) => a + b)).toBe(i);
  });
  it('matches the documented checkout and commission example', () => {
    const s = priceSale(
      [
        { id: 's', kind: 'service', amount: 300_000 },
        { id: 'p', kind: 'product', amount: 50_000 },
      ],
      [{ id: 'd', priority: 1, type: 'fixed', value: 20_000, lineIds: ['s'] }],
      { rateBps: 0, inclusive: false },
    );
    expect([s.earned, s.total, s.lines[0]?.net]).toEqual([330_000, 330_000, 280_000]);
    expect(commission(280_000, 3000, [70, 30])).toEqual([58_800, 25_200]);
  });
  it('sums allocated tax and discount exactly', () => {
    for (const inclusive of [true, false]) {
      const s = priceSale(
        [3333, 77_777, 100_001].map((amount, i) => ({ id: String(i), kind: 'service' as const, amount })),
        [
          { id: 'a', priority: 2, type: 'percent', value: 1250, cap: 9_999 },
          { id: 'b', priority: 1, type: 'fixed', value: 1_000 },
        ],
        { rateBps: 1100, inclusive },
      );
      expect(s.lines.reduce((a, l) => a + l.tax, 0)).toBe(s.tax);
      expect(s.lines.reduce((a, l) => a + l.discount, 0)).toBe(s.discount);
      expect(s.earned + s.tax).toBe(s.total);
      expect(s.applied.map((a) => a.id)).toEqual(['b', 'a']);
    }
  });
  it('never discounts below zero', () => {
    const s = priceSale([{ id: 'a', kind: 'service', amount: 5_000 }], [{ id: 'x', priority: 1, type: 'fixed', value: 9_000 }], { rateBps: 1100, inclusive: false });
    expect([s.total, s.discount]).toEqual([0, 5_000]);
  });
});

describe('policy', () => {
  const policy: BookingPolicy = { freeCancelMinutes: 1440, lateCancelFeeBps: 5000, noShowFeeBps: 10_000, graceMinutes: 15, depositBps: 3000, depositThreshold: 0 };
  const base = { policy, startsAt: 1_000_000, quoteTotal: 300_000, depositVerified: 100_000, reason: 'client' as const };
  it('treats the cutoff as inclusive', () => {
    expect(cancelOutcome({ ...base, now: 1_000_000 - 86_400 })).toMatchObject({ late: false, refundable: 100_000 });
    expect(cancelOutcome({ ...base, now: 1_000_000 - 86_399 })).toMatchObject({ late: true, withheld: 100_000, needsReview: true });
  });
  it('never charges for a salon cancellation', () => {
    expect(cancelOutcome({ ...base, now: 999_999, reason: 'salon' }).fee).toBe(0);
  });
});

describe('time and exports', () => {
  it('round-trips outlet time independently of the device', () => {
    const t = toInstant('2027-01-12', 540, 'Asia/Jakarta');
    expect(new Date(t * 1000).toISOString()).toBe('2027-01-12T02:00:00.000Z');
    expect(toLocal(t, 'Asia/Makassar')).toEqual({ date: '2027-01-12', minute: 600 });
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('handles a zone with daylight saving', () => {
    expect(toLocal(toInstant('2027-03-28', 600, 'Europe/Paris'), 'Europe/Paris')).toEqual({ date: '2027-03-28', minute: 600 });
  });
  it('neutralises spreadsheet formulas', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('  @cmd')).toBe("'  @cmd");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('a,"b')).toBe('"a,""b"');
  });
});
