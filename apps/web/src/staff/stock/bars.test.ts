import { describe, expect, it } from 'vitest';
import { shopBars } from './bars.ts';

describe('the bars on a shelf label (TBL-071)', () => {
  it('draws the printed example of each shop code', () => {
    expect(shopBars('5901234123457')).toBe('10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101');
    expect(shopBars('9638 5074')).toBe('1010001011010111101111010110111010101001110111001010001001011100101');
    // Twelve digits are read as thirteen with a nought in front.
    expect(shopBars('036000291452')).toBe(shopBars('0036000291452'));
  });

  it('draws nothing for a wrong check digit or a code of the salon itself', () => {
    for (const code of ['', '5901234123458', 'SER-01', '12345', '96385075']) expect(shopBars(code)).toBeNull();
  });
});
