import { expect, test } from 'vitest';
import { matches } from './match.ts';

test('each typed word begins a word of the page or its group', () => {
  expect(matches('cash dr', 'Cash drawer')).toBe(true);
  expect(matches('dr cash', 'Cash drawer')).toBe(true);
  expect(matches('money dep', 'Deposits', 'Money')).toBe(true);
  expect(matches('rawer', 'Cash drawer')).toBe(false);
  expect(matches('cash up', 'Cash drawer')).toBe(false);
});
test('accents, case and punctuation do not matter', () => {
  expect(matches('KLIEN', 'Pesan ke klién')).toBe(true);
  expect(matches('close', 'Open & close')).toBe(true);
});
test('nothing typed fits everything, and only signs fit nothing', () => {
  expect(matches('  ', 'Till')).toBe(true);
  expect(matches('+', 'Till')).toBe(false);
});
