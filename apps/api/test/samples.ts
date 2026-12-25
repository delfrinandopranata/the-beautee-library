import * as z from 'zod';
import type { RouteDoc } from '../src/core/router.ts';
import { now } from './helpers.ts';

/** Text that no refusal may ever repeat in a log or an audit row. */
export const SECRET = 'Rahasia Kenanga';

const PATTERNED = [
  'abc',
  'a'.repeat(43),
  '2026-12-31',
  '2026-12',
  'ABCDEFGH',
  'A'.repeat(32),
  '123456',
  `at_${Math.floor(Date.now() / 1000)}`,
  'https://example.test/x',
  'a@example.test',
  '+6281200000000',
  'abcdefghijklmnopqrstuvwxyz',
];

type Json = any;

/** The smallest value that a JSON schema describes. */
function sample(s: Json): unknown {
  if (s.default !== undefined) return s.default;
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.anyOf ?? s.oneOf) return sample((s.anyOf ?? s.oneOf)[0]);
  if (s.allOf) return Object.assign({}, ...s.allOf.map(sample));
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === 'object') return Object.fromEntries((s.required ?? []).map((k: string) => [k, sample(s.properties?.[k] ?? {})]));
  if (type === 'array') return s.prefixItems ? s.prefixItems.map(sample) : Array.from({ length: s.minItems ?? 0 }, () => sample(s.items ?? {}));
  if (type === 'integer' || type === 'number') return Math.max(s.minimum ?? 0, (s.exclusiveMinimum ?? -1) + 1);
  if (type === 'boolean') return true;
  if (type === 'null') return null;
  if (type === 'string') {
    const fits = (v: string) => v.length >= (s.minLength ?? 0) && v.length <= (s.maxLength ?? 9e9) && (!s.pattern || new RegExp(s.pattern).test(v));
    if (!s.pattern && !s.format && fits(SECRET)) return SECRET;
    return PATTERNED.find((v) => fits(v) && (s.format !== 'email' || v.includes('@')) && (s.format !== 'uri' || v.startsWith('https'))) ?? 'x'.repeat(s.minLength ?? 1);
  }
  return SECRET;
}

/** A valid value for one part of a route, or null where a rule goes beyond the schema and the test must supply one. */
export function valid(schema: RouteDoc['body'], change: Record<string, unknown> = {}): Json {
  if (!schema) return {};
  const built = schema();
  const raw = sample(z.toJSONSchema(built, { io: 'input', unrepresentable: 'any' }));
  const value = { ...(raw as object), ...change };
  return built.safeParse(value).success ? value : null;
}
export const soon = () => now() + 86_400;
