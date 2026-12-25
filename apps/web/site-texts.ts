import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Which texts the pages for guests need. The team's screens hold most of the texts, and a guest on a phone
 * should not wait for them. Read from the source: every file the app reaches without opening a team screen.
 */
export function siteKeys(src: string, all: readonly string[]): Set<string> {
  const seen = new Set<string>();
  let text = '';
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    text += code;
    for (const [, lazy, from] of code.matchAll(/(import\(\s*|from\s+|import\s+)['"]([^'"]+)['"]/g)) {
      if (!from || !/^(\.|@\/)/.test(from)) continue;
      const target = from.startsWith('@/') ? resolve(src, from.slice(2)) : resolve(dirname(file), from);
      if (lazy?.startsWith('import(') && target.startsWith(`${src}/staff/`)) continue;
      const found = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find((f) => existsSync(f) && statSync(f).isFile());
      if (found && /\.tsx?$/.test(found)) visit(found);
    }
  };
  visit(resolve(src, 'main.tsx'));
  // Keys written out, and keys completed with a value such as `visit.state.${state}`.
  const literal = new Set([...text.matchAll(/['"`]([a-z_]+(?:\.\w+)+)['"`]/g)].map((m) => m[1]));
  const starts = [...new Set([...text.matchAll(/`([a-z_]+\.[\w.]*)\$\{/g)].map((m) => m[1] ?? ''))];
  return new Set(all.filter((k) => literal.has(k) || starts.some((s) => k.startsWith(s))));
}
