import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { command, pictures, update } from './visual-update.mjs';

const folder = (t) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'tbl-visual-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(resolve(dir, 'buttons-light.png'), 'approved');
  return dir;
};

test('a failed layout suite leaves every baseline picture alone and fails the command', (t) => {
  const dir = folder(t);
  const before = pictures(dir);
  const result = update({ dir, run: () => 1 });
  assert.equal(result.code, 1);
  assert.match(result.message, /^Refused/);
  assert.deepEqual(pictures(dir), before);
});
test('a passing run names the pictures that changed', (t) => {
  const dir = folder(t);
  const result = update({
    dir,
    run: () => {
      writeFileSync(resolve(dir, 'buttons-light.png'), 'new');
      return 0;
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.message, /buttons-light\.png/);
});
test('pictures cannot run without the layout suite', () => {
  const config = readFileSync(new URL('../tests/visual/playwright.config.ts', import.meta.url), 'utf8');
  assert.match(config, /name: 'pictures'.*dependencies: \['layout'\]/);
  assert.match(config, /updateSnapshots: 'none'/);
  for (const check of [true, false]) assert.ok(!command(check).includes('--no-deps'));
  assert.ok(!command(true).some((a) => a.startsWith('--update-snapshots')));
});
