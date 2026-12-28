import type { Currency } from './currency.ts';

/** One change for many prices. `value` is a percentage, or an amount in the smallest unit. Below zero the prices go down. */
export interface PriceMove {
  by: 'percent' | 'amount';
  value: number;
  /** New prices are a multiple of this. */
  round: number;
}

/** What a price list is usually rounded to, in the smallest unit. */
export const PRICE_STEPS: Record<Currency, readonly number[]> = { IDR: [1000, 5000, 10_000], MYR: [10, 100, 500] };

/**
 * The new price. Rounding never turns a rise into a cut or the other way round: the price then stays as it was.
 * What is free stays free, and a discount grows and shrinks like a price.
 */
export function movedPrice(price: number, move: PriceMove): number {
  if (price === 0 || move.value === 0) return price;
  const size = Math.abs(price);
  const raw = move.by === 'percent' ? (size * (100 + move.value)) / 100 : size + move.value;
  const rounded = Math.max(0, Math.round(raw / move.round) * move.round);
  const next = move.value > 0 ? Math.max(size, rounded) : Math.min(size, rounded);
  return price < 0 && next > 0 ? -next : next;
}
