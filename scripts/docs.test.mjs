// The documents follow Diátaxis: every page has one kind, stands in the index, and its links lead somewhere.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (path) => readFileSync(resolve(root, path), 'utf8');
const KINDS = ['tutorials', 'how-to', 'reference', 'explanation'];
const pages = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'], { cwd: root, encoding: 'utf8' })
  .stdout.trim()
  .split('\n')
  .filter((f) => existsSync(resolve(root, f)));
/** The name that GitHub gives a heading. */
const anchor = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
const prose = (text) => text.replace(/```[\s\S]*?```/g, '');

test('every link between documents leads to a file and a heading that exist', () => {
  const broken = [];
  for (const page of pages)
    for (const [, target] of prose(at(page)).matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
      const [path, hash] = target.split('#');
      const file = path ? resolve(root, dirname(page), path) : resolve(root, page);
      if (!existsSync(file)) broken.push(`${page}: ${target}`);
      else if (hash && file.endsWith('.md')) {
        const headings = [...prose(readFileSync(file, 'utf8')).matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1]));
        if (!headings.includes(hash)) broken.push(`${page}: ${target}`);
      }
    }
  assert.deepEqual(broken, []);
});

test('every document has one of the four kinds and stands under it in the index', () => {
  const folders = readdirSync(resolve(root, 'docs'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && readdirSync(resolve(root, 'docs', d.name)).length > 0)
    .map((d) => d.name);
  assert.deepEqual(folders.sort(), [...KINDS, 'delivery'].sort());
  const parts = at('docs/INDEX.md').split(/^## /m);
  for (const kind of KINDS) {
    const part = parts.find((p) => p.toLowerCase().startsWith(kind));
    assert.ok(part, kind);
    for (const file of readdirSync(resolve(root, 'docs', kind))) assert.ok(part.includes(`](${kind}/${file})`), `${kind}/${file} is missing from docs/INDEX.md`);
  }
});

test('the list of commands names every command', () => {
  const list = at('docs/reference/COMMANDS.md');
  const scripts = JSON.parse(at('package.json')).scripts;
  const found = readdirSync(resolve(root, 'scripts'), { recursive: true })
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && /\bcli\(\{/.test(at(`scripts/${f}`)))
    .map((f) => `node scripts/${f}`);
  for (const command of found) {
    const short = Object.keys(scripts).find((name) => scripts[name] === command);
    assert.ok(list.includes(`\`${command}\``) || (short && new RegExp(`\`pnpm (run )?${short}\``).test(list)), command);
  }
});
