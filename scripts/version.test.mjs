import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { disagreements, files, isVersion, next } from './version.mjs';

test('only semantic versions are accepted', () => {
  for (const v of ['0.0.4', '1.2.3', '10.20.30', '1.0.0-alpha.1', '1.0.0-0A.is.legal']) assert.equal(isVersion(v), true, v);
  for (const v of ['1', '1.2', '01.1.1', '1.2.3-01', 'v1.2.3', '1.2.3.4', '']) assert.equal(isVersion(v), false, v);
});

test('commits decide the next version', () => {
  assert.equal(next('1.4.2', ['fix: a', 'feat: b']), '1.5.0');
  assert.equal(next('1.4.2', ['fix: a', 'docs: b']), '1.4.3');
  assert.equal(next('1.4.2', ['fix!: a']), '2.0.0');
  assert.equal(next('0.4.2', ['feat: a\n\nBREAKING CHANGE: b']), '0.5.0');
  assert.equal(next('0.4.2', ['docs: a', 'Tidy the page']), '0.4.2');
});

test('a package or changelog that lags behind is named', () => {
  assert.deepEqual(disagreements('0.2.0', [['a', '0.2.0']], '# Changelog\n\n## [0.2.0] - 2026-12-28\n'), []);
  assert.equal(disagreements('0.2.0', [['a', '0.1.0']], '## 0.1.0\n').length, 2);
});

test('every package and the changelog of this repository agree', () => {
  const at = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const found = files().map((f) => [f, JSON.parse(at(f)).version]);
  assert.ok(found.length >= 6);
  assert.deepEqual(disagreements(found[0][1], found, at('CHANGELOG.md')), []);
});
