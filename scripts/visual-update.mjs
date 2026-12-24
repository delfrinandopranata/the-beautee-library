// Approve new baseline pictures of the component gallery.
//   pnpm visual:update                      check the layout, then write the pictures that changed
//   node scripts/visual-update.mjs --check  check the layout, then compare the pictures without writing
//
// The pictures depend on the layout suite in tests/visual/playwright.config.ts: while a checkout button is
// covered, too small or off the screen, the picture tests never start and no baseline changes.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const BASELINE = resolve(root, 'tests/visual/baseline');

export const command = (check) => ['playwright', 'test', '--config', 'tests/visual/playwright.config.ts', '--project=pictures', ...(check ? [] : ['--update-snapshots=changed'])];

export function pictures(dir = BASELINE) {
  if (!existsSync(dir)) return new Map();
  return new Map(
    readdirSync(dir).map((f) => [
      f,
      createHash('sha256')
        .update(readFileSync(resolve(dir, f)))
        .digest('hex'),
    ]),
  );
}

/** Runs the suites and says what happened to the pictures. `run` returns an exit code. */
export function update({ check = false, dir = BASELINE, run }) {
  const before = pictures(dir);
  const code = run(command(check));
  const after = pictures(dir);
  const changed = [...after].filter(([name, hash]) => before.get(name) !== hash).map(([name]) => name);
  if (code !== 0 && changed.length === 0)
    return { code: 1, message: check ? 'The checks failed.' : 'Refused: the checks failed, so the baseline pictures are unchanged. Fix the screen first.' };
  if (code !== 0) return { code: 1, message: `The run stopped after changing ${changed.join(', ')}. Do not commit these pictures.` };
  if (check) return { code: 0, message: 'The layout and the pictures match.' };
  return { code: 0, message: changed.length ? `Updated ${changed.length}: ${changed.join(', ')}. Look at each one before you commit it.` : 'Nothing changed.' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = { ...process.env, E2E_PORT: process.env.E2E_PORT ?? '8883' };
  const result = update({
    check: process.argv.includes('--check'),
    run: (args) => spawnSync('pnpm', ['exec', ...args], { cwd: root, stdio: 'inherit', env }).status ?? 1,
  });
  console.log(result.message);
  process.exitCode = result.code;
}
