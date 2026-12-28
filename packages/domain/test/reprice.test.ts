import { expect, it } from 'vitest';
import { movedPrice } from '../src/index.ts';

it('TBL-022 moves a price by a share or an amount and rounds it', () => {
  expect(movedPrice(180_000, { by: 'percent', value: 10, round: 5000 })).toBe(200_000);
  expect(movedPrice(180_000, { by: 'percent', value: -10, round: 1000 })).toBe(162_000);
  expect(movedPrice(180_000, { by: 'amount', value: 12_000, round: 5000 })).toBe(190_000);
  expect(movedPrice(8_550, { by: 'percent', value: 5, round: 100 })).toBe(9_000);
  // Rounding cannot turn a rise into a cut, or a cut into a rise.
  expect(movedPrice(12_000, { by: 'percent', value: 1, round: 5000 })).toBe(12_000);
  expect(movedPrice(13_000, { by: 'percent', value: -1, round: 5000 })).toBe(13_000);
  // Free stays free, a discount grows with the prices, and nothing goes below zero.
  expect(movedPrice(0, { by: 'amount', value: 10_000, round: 1000 })).toBe(0);
  expect(movedPrice(-20_000, { by: 'percent', value: 50, round: 1000 })).toBe(-30_000);
  expect(movedPrice(20_000, { by: 'amount', value: -50_000, round: 1000 })).toBe(0);
});
