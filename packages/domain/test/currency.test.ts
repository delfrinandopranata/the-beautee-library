import { describe, expect, it } from 'vitest';
import { cashBack, cashFor, currencyOf, formatMoney, internationalPhone, likelyCash, parseMoney, roundCash, toDecimal } from '../src/index.ts';

const SAMPLES = [0, 7, 99, 100, 999, 1000, 12_345, 180_000, 1_234_567, 987_654_321, 1_000_000_000];

describe('TBL-005 currencies', () => {
  it('writes amounts exactly like the number formatter of the runtime', () => {
    const rupiah = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
    const ringgit = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2 });
    for (const n of SAMPLES) {
      expect(formatMoney(n, 'IDR')).toBe(`Rp${rupiah.format(n)}`);
      expect(formatMoney(n, 'MYR')).toBe(`RM${ringgit.format(n / 100)}`);
      if (n) expect(formatMoney(-n, 'MYR')).toBe(`−RM${ringgit.format(n / 100)}`);
    }
  });

  it('reads back what it writes, to the sen', () => {
    for (const currency of ['IDR', 'MYR'] as const)
      for (const n of [...SAMPLES, 1, 5, 10, 105, 12_050]) expect(parseMoney(formatMoney(n, currency), currency), `${n} ${currency}`).toBe(n);
  });

  it.each([
    ['50', 5000],
    ['50.5', 5050],
    ['50,50', 5050],
    ['RM 1,250.05', 125_005],
    ['1,250', 125_000],
    ['0.05', 5],
    ['1.250', null],
    ['12,50,00', null],
    ['50.', null],
    ['', null],
    ['-5', null],
  ])('reads %s ringgit as %s sen', (text, sen) => expect(parseMoney(text, 'MYR')).toBe(sen));

  it.each([
    ['180.000', 180_000],
    ['Rp180,000', 180_000],
    ['180000', 180_000],
    ['1.50', null],
    ['12,5', null],
  ])('reads %s rupiah as %s', (text, amount) => expect(parseMoney(text, 'IDR')).toBe(amount));

  it('gives spreadsheets plain numbers', () => {
    expect(toDecimal(12_050, 'MYR')).toBe(120.5);
    expect(toDecimal(-5, 'MYR')).toBe(-0.05);
    expect(toDecimal(180_000, 'IDR')).toBe(180_000);
  });

  it('suggests the notes of the country at the till', () => {
    expect(likelyCash(187_000, 'IDR')).toEqual([187_000, 190_000, 200_000]);
    expect(likelyCash(11_850, 'MYR')).toEqual([11_850, 12_000, 15_000, 20_000]);
  });

  it('dials and starts in the right country', () => {
    expect(internationalPhone('012-345 6789', 'MYR')).toBe('60123456789');
    expect(internationalPhone('+60 12-345 6789', 'MYR')).toBe('60123456789');
    expect(internationalPhone('0812 3456 7890', 'IDR')).toBe('6281234567890');
    expect(currencyOf('Asia/Kuala_Lumpur')).toBe('MYR');
    expect(currencyOf('Asia/Makassar')).toBe('IDR');
  });
});

describe('cash rounding', () => {
  it('goes to the nearest 5 sen in ringgit and leaves rupiah alone', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => roundCash(1000 + n, 'MYR') - 1000)).toEqual([0, 0, 0, 5, 5, 5, 5, 5, 10, 10, 10]);
    for (const n of SAMPLES) expect(roundCash(n, 'IDR')).toBe(n);
  });

  it('applies only to the cash that pays everything that is due', () => {
    expect(cashFor(1003, 1003, 'MYR')).toEqual({ amount: 1003, cash: 1005 });
    expect(cashFor(1005, 1003, 'MYR')).toEqual({ amount: 1003, cash: 1005 });
    expect(cashFor(2, 2, 'MYR')).toEqual({ amount: 2, cash: 0 });
    expect(cashFor(500, 1003, 'MYR')).toEqual({ amount: 500, cash: 500 });
    expect(cashFor(501, 1003, 'MYR')).toBeNull();
    expect(cashFor(501, 1003, 'IDR')).toEqual({ amount: 501, cash: 501 });
  });

  it('gives back in parts exactly what came in', () => {
    for (let total = 1; total <= 60; total++)
      for (let first = 0; first <= total; first++) expect(cashBack(first, 0, 'MYR') + cashBack(total - first, first, 'MYR')).toBe(roundCash(total, 'MYR'));
  });
});
