import { describe, expect, it } from 'vitest';
import { currencyOf, formatMoney, internationalPhone, likelyCash, parseMoney, toDecimal } from '../src/index.ts';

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
