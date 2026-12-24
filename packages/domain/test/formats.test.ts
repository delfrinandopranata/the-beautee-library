import { describe, expect, it } from 'vitest';
import { formatIdr, toInstant, toLocal, zoneOffset } from '../src/index.ts';

/** The calendar of the runtime, asked directly for every instant. */
function reference(instant: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant * 1000);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) / 1000 - instant;
}

const YEAR = 31_557_600;

describe('zone offsets', () => {
  it.each(['Asia/Jakarta', 'Asia/Pontianak', 'Asia/Makassar', 'Asia/Jayapura'])('%s has the fixed offset that the calendar gives, before and after 1990', (zone) => {
    for (let year = -10; year <= 90; year++)
      for (const part of [0, 0.37, 0.71]) {
        const t = Math.floor((year + part) * YEAR);
        expect(zoneOffset(t, zone), `${zone} at ${t}`).toBe(reference(t, zone));
      }
  });

  it.each(['America/New_York', 'Australia/Lord_Howe', 'Europe/London', 'Asia/Kolkata'])('%s is exact on every quarter hour around a clock change', (zone) => {
    const changes: number[] = [];
    for (let t = Date.UTC(2026, 0, 1) / 1000; t < Date.UTC(2027, 0, 1) / 1000; t += 86_400) if (reference(t, zone) !== reference(t + 86_400, zone)) changes.push(t);
    expect(changes.length).toBe(zone === 'Asia/Kolkata' ? 0 : 2);
    for (const start of [...changes, Date.UTC(2026, 5, 1) / 1000])
      for (let t = start - 86_400; t <= start + 2 * 86_400; t += 900) expect(zoneOffset(t, zone)).toBe(reference(t, zone));
  });

  it('turns wall clock times back and forth', () => {
    for (const zone of ['Asia/Jakarta', 'Asia/Makassar', 'America/New_York'])
      expect(toLocal(toInstant('2026-07-04', 615, zone), zone)).toEqual({ date: '2026-07-04', minute: 615 });
  });
});

describe('rupiah', () => {
  it('reads exactly like the number formatter of the runtime in both languages', () => {
    for (const locale of ['id', 'en'] as const) {
      const digits = new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-ID', { maximumFractionDigits: 0 });
      for (const n of [0, 7, 99, 100, 999, 1000, 12_345, 180_000, 1_234_567, 987_654_321, 1_000_000_000]) {
        expect(formatIdr(n, locale)).toBe(`Rp${digits.format(n)}`);
        if (n) expect(formatIdr(-n, locale)).toBe(`−Rp${digits.format(n)}`);
      }
    }
  });
});
