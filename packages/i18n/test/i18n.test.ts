import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { format, messages } from '../src/index.ts';

const slots = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();

it('has the same keys and the same placeholders in both languages, and no empty text', () => {
  expect(Object.keys(messages.en).sort()).toEqual(Object.keys(messages.id).sort());
  for (const [key, text] of Object.entries(messages.id)) {
    const en = messages.en[key as keyof typeof messages.en];
    expect(text.trim(), key).not.toBe('');
    expect(en.trim(), key).not.toBe('');
    expect([...new Set(slots(en))], key).toEqual([...new Set(slots(text))]);
  }
});

it('explains every error code the API can return, in both languages', () => {
  const root = new URL('../../../apps/api/src/', import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const codes = new Set<string>();
  for (const f of files) {
    const text = readFileSync(new URL(f, root), 'utf8');
    for (const m of text.matchAll(/(?:conflict|invalid|guard)\(\s*'([a-z_]+)'/g)) codes.add(m[1] ?? '');
    for (const m of text.matchAll(/new ApiError\(\s*\d+,\s*'([a-z_]+)'/g)) codes.add(m[1] ?? '');
  }
  const skip = new Set(['idempotency_key_required', 'json_required', 'invalid_json', 'too_large']);
  const missing = [...codes].filter((c) => !skip.has(c) && !(`error.${c}` in messages.id));
  expect(missing).toEqual([]);
});

it('fills names and plurals', () => {
  expect(format('{n} {n|visit|visits}', { n: 2 })).toBe('2 visits');
  expect(format('{n} {n|visit|visits}', { n: 1 })).toBe('1 visit');
  expect(format('{missing}')).toBe('{missing}');
});
