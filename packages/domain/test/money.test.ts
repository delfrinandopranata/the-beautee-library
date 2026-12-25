import { describe, expect, it } from 'vitest';
import { expectedCash, lineTotal, priceSale, reversal } from '../src/index.ts';

const line = (id: string, amount: number, mode?: 'normal' | 'exempt' | 'prepaid') => ({ id, kind: 'service' as const, amount, ...(mode ? { mode } : {}) });

describe('service charge and tax', () => {
  it('adds the charge first and taxes both when prices are exclusive', () => {
    const s = priceSale([line('a', 200_000), line('b', 100_000)], [], { rateBps: 1000, inclusive: false, serviceBps: 500 });
    expect([s.earned, s.serviceCharge, s.tax, s.total]).toEqual([300_000, 15_000, 31_500, 346_500]);
  });
  it('takes both out of inclusive prices without changing what the client pays', () => {
    const s = priceSale([line('a', 346_500)], [], { rateBps: 1000, inclusive: true, serviceBps: 500 });
    expect([s.earned, s.serviceCharge, s.tax, s.total]).toEqual([300_000, 15_000, 31_500, 346_500]);
  });
  it('always reconciles lines with totals, whatever the amounts', () => {
    for (const inclusive of [true, false])
      for (let i = 0; i < 300; i++) {
        const lines = [line('a', i * 37 + 1), line('b', (i * i) % 9973), line('c', i % 3)];
        const s = priceSale(lines, [{ id: 'd', priority: 1, type: 'percent', value: 1111 }], { rateBps: 1100, inclusive, serviceBps: 700 });
        for (const k of ['tax', 'serviceCharge', 'earned', 'discount'] as const) expect(s.lines.reduce((a, l) => a + l[k], 0)).toBe(s[k]);
        expect(s.lines.reduce((a, l) => a + lineTotal(l), 0)).toBe(s.total);
        expect(Math.min(...s.lines.flatMap((l) => [l.earned, l.tax, l.serviceCharge]))).toBeGreaterThanOrEqual(0);
        if (inclusive) expect(s.total).toBe(s.subtotal - s.discount);
      }
  });
  it('keeps prepaid and exempt value out of discounts and extra charges', () => {
    const s = priceSale([line('a', 100_000), line('gift', 50_000, 'exempt'), line('used', 110_000, 'prepaid')], [{ id: 'd', priority: 1, type: 'percent', value: 5000 }], {
      rateBps: 1000,
      inclusive: false,
    });
    expect(s.discount).toBe(50_000);
    expect(s.lines[1]).toMatchObject({ tax: 0, earned: 50_000, discount: 0 });
    expect(s.lines[2]).toMatchObject({ tax: 10_000, earned: 100_000, discount: 0 });
    expect([s.total, s.prepaid]).toEqual([55_000 + 50_000 + 110_000, 110_000]);
  });
});

describe('reversals and cash', () => {
  it('reverses exactly the original over uneven partial refunds', () => {
    let done = 0;
    let returned = 0;
    for (const part of [33_333, 1, 100_000, 146_666]) {
      returned += part;
      const r = reversal(58_801, 280_000, returned, done);
      expect(r).toBeGreaterThanOrEqual(0);
      done += r;
    }
    expect([returned, done]).toEqual([280_000, 58_801]);
  });
  it('expects opening plus cash in, less refunds and paid-outs', () => {
    expect(expectedCash({ opening: 500_000, cashSales: 240_000, cashRefunds: 50_000, cashIn: 100_000, cashOut: 30_000 })).toBe(760_000);
  });
});
