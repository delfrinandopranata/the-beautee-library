import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { messages } from '../src/index.ts';

it('names the buttons in the training guide as the app does', () => {
  const guide = readFileSync(new URL('../../../docs/operations/TRAINING.md', import.meta.url), 'utf8');
  const named = [...guide.matchAll(/\*\*([^*]+)\*\* \(([^)]+)\)/g)].map((m) => [m[1], m[2]] as const);
  expect(named.length).toBeGreaterThan(35);
  const keys = Object.keys(messages.id) as (keyof typeof messages.id)[];
  expect(named.filter(([id, en]) => !keys.some((k) => messages.id[k] === id && messages.en[k] === en))).toEqual([]);
});
