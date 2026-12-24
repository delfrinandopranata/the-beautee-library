import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { messages } from '../src/index.ts';

const root = new URL('../../../apps/api/src/', import.meta.url);
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f, text: readFileSync(new URL(f, root), 'utf8') }));
const CODE = /^[a-z_]+\.[a-z_]+$/;

/** The values a template such as `drawer.cash_${body.kind}` can take: those the same route accepts for that field. */
function valuesOf(text: string, at: number, field: string): string[] {
  const before = text.slice(0, at);
  const last = (list: RegExpMatchArray[]) => list.at(-1)?.[1] ?? '';
  const listed = last([...before.matchAll(new RegExp(`\\b${field}: z\\.enum\\(\\[([^\\]]+)\\]`, 'g'))]);
  if (listed) return [...listed.matchAll(/'(\w+)'/g)].map((m) => m[1] ?? '');
  const route = before.slice(Math.max(0, before.lastIndexOf('path:')));
  return [...route.matchAll(new RegExp(`\\b${field}: z\\.literal\\('(\\w+)'\\)`, 'g'))].map((m) => m[1] ?? '');
}

function auditActions(): { codes: Map<string, string>; unread: string[] } {
  const codes = new Map<string, string>();
  const unread: string[] = [];
  for (const { f, text } of files) {
    // Everything after `action:` up to the next field, which covers plain codes and "a ? 'x' : 'y'".
    for (const m of text.matchAll(/\baction: ([^,\n]+)/g)) for (const c of (m[1] ?? '').matchAll(/'([^']+)'/g)) if (CODE.test(c[1] ?? '')) codes.set(c[1] ?? '', f);
    for (const m of text.matchAll(/auditRead\(ctx, '([^']+)'/g)) codes.set(m[1] ?? '', f);
    for (const m of text.matchAll(/\baction: `([a-z_]+\.[a-z_]*)\$\{\w+\.(\w+)\}([a-z_]*)`/g)) {
      const values = valuesOf(text, m.index, m[2] ?? '');
      if (!values.length) unread.push(`${f}: ${m[0]}`);
      for (const v of values) codes.set(`${m[1]}${v}${m[3]}`, f);
    }
    const templates = text.match(/\baction: `/g)?.length ?? 0;
    const understood = text.match(/\baction: `[a-z_]+\.[a-z_]*\$\{\w+\.\w+\}[a-z_]*`/g)?.length ?? 0;
    if (templates !== understood) unread.push(`${f}: a template this test cannot read`);
  }
  return { codes, unread };
}

it('says in words what every recorded change was, in both languages', () => {
  const { codes, unread } = auditActions();
  expect(unread).toEqual([]);
  expect(codes.size).toBeGreaterThan(200);
  expect([...codes].filter(([c]) => !(`audit.${c}` in messages.id) || !(`audit.${c}` in messages.en)).map(([c, f]) => `${c} (${f})`)).toEqual([]);
});

it('puts every recorded change under one subject of the filter', () => {
  const source = files.find((x) => x.f === 'modules/audit.ts')?.text ?? '';
  const block = source.slice(source.indexOf('AUDIT_SUBJECTS = {'), source.indexOf('} as const'));
  const prefixes = [...block.matchAll(/'(\w+)'/g)].map((m) => m[1]);
  expect(new Set(prefixes).size).toBe(prefixes.length);
  expect([...new Set([...auditActions().codes.keys()].map((c) => c.split('.')[0]))].filter((p) => !prefixes.includes(p))).toEqual([]);
});

it('names every kind of task the app runs in the background', () => {
  const topics = new Set<string>();
  for (const { text } of files) {
    for (const m of text.matchAll(/(?:onEvent\(|topic: |visitEvent\()'([a-z_.]+)'/g)) topics.add(m[1] ?? '');
  }
  expect(topics.size).toBeGreaterThan(10);
  expect([...topics].filter((x) => !(`system.task.${x}` in messages.id))).toEqual([]);
});
