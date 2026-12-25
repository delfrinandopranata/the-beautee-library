import { allocate, type Discount, priceSale, type SaleLine } from '@tbl/domain';
import { describe, expect, it } from 'vitest';
import { dice, trade } from './review-money-random.ts';

describe('many small sales in rupiah', () => {
  it('price to lines that add up exactly, for any tax, charge and discount', () => {
    const d = dice(61);
    for (let n = 0; n < 4000; n++) {
      const lines: SaleLine[] = Array.from({ length: d.whole(1, 7) }, (_, i) => ({
        id: `l${i}`,
        kind: 'service',
        amount: d.whole(0, d.one([3, 99, 99_999])),
        mode: d.one(['normal', 'normal', 'normal', 'exempt', 'prepaid']),
      }));
      const discounts: Discount[] = Array.from({ length: d.whole(0, 3) }, (_, i) => ({
        id: `d${i}`,
        priority: d.whole(1, 3),
        type: d.one(['fixed', 'percent']),
        value: d.whole(1, 10_000),
        cap: d.chance(0.3) ? d.whole(1, 500) : null,
        lineIds: d.chance(0.5) ? [d.one(lines).id] : null,
      }));
      const tax = { rateBps: d.whole(0, 2500), inclusive: d.chance(0.5), serviceBps: d.whole(0, 1500) };
      const s = priceSale(lines, discounts, tax);
      const sum = (pick: (l: (typeof s.lines)[number]) => number) => s.lines.reduce((a, l) => a + pick(l), 0);
      expect(s.total).toBe(sum((l) => l.earned + l.tax + l.serviceCharge));
      expect(s.applied.reduce((a, x) => a + x.amount, 0)).toBe(s.discount);
      for (const l of s.lines) {
        expect(Math.min(l.net, l.earned, l.tax, l.serviceCharge, l.discount)).toBeGreaterThanOrEqual(0);
        if (l.mode !== 'normal') expect(l.discount).toBe(0);
        if (l.mode === 'exempt') expect(l.tax + l.serviceCharge).toBe(0);
        // A listed price that contains tax is exactly what the client pays.
        if (l.mode === 'prepaid' || (l.mode === 'normal' && tax.inclusive)) expect(l.earned + l.tax + l.serviceCharge).toBe(l.net);
      }
      const weights = lines.map((l) => l.amount + 1);
      const pool = d.whole(0, 99_999);
      expect(allocate(pool, weights).reduce((a, b) => a + b, 0)).toBe(pool);
    }
  });

  it('leave invoices, payments, prepaid balances, reports and the ledger in agreement', () => trade('IDR', 1945, 60), 30_000);
});
