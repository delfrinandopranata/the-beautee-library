import { expect, test } from 'vitest';
import { spans } from './spans.ts';

test('times that follow each other become one span, and a gap starts a new one', () => {
  expect(spans([540, 555, 570, 840, 900, 915])).toEqual([
    { from: 540, to: 570 },
    { from: 840, to: 840 },
    { from: 900, to: 915 },
  ]);
});

test('order and repeats do not matter, and one time or none is fine', () => {
  expect(spans([570, 540, 555, 540])).toEqual([{ from: 540, to: 570 }]);
  expect(spans([600])).toEqual([{ from: 600, to: 600 }]);
  expect(spans([])).toEqual([]);
});
