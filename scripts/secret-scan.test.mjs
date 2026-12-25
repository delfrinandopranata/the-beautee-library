import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWED, scan, scanText, secretFile } from './secret-scan.mjs';

const value = (n) => `a1B${randomBytes(n).toString('hex')}`.slice(0, n);
const kinds = (text) => scanText(text).map((f) => f.kind);

// The samples are put together here, so that this file never holds one in full.
test('finds each kind of secret, at its line', () => {
  const samples = {
    'private key': `-----BEGIN ${'PRIVATE'} KEY-----`,
    'GitHub token': `ghp${'_'}${value(36)}`,
    'Cloudflare token': `cfut${'_'}${value(40)}`,
    'AWS key': `AK${'IA'}ABCDEFGH23456789`,
    'Google key': `AI${'za'}${value(35)}`,
    'Slack token': `xo${'xb'}-${value(24)}`,
    'payment key': `Mid-${'server'}-${value(24)}`,
    'npm token': `np${'m_'}${value(36)}`,
    'AI service key': `sk-${'ant'}-${value(30)}`,
    'signed token': `ey${'J'}${value(20)}.ey${'J'}${value(30)}.${value(30)}`,
    'password in an address': `postgres://salon:${value(12)}@db.example.test/main`,
    'named secret': `SESSION_PEPPER=${value(43)}`,
  };
  for (const [kind, text] of Object.entries(samples))
    assert.ok(
      scanText(`first\n${text}\n`).some((f) => f.kind === kind && f.line === 2),
      kind,
    );
});

test('leaves ordinary code, placeholders and hashes alone', () => {
  for (const text of [
    'const token = await randomToken();',
    "headers: { 'X-CSRF-Token': csrf }",
    'token_hash TEXT NOT NULL UNIQUE',
    "password: 'lampu taman ungu 27'",
    `SETUP_TOKEN=${'x'.repeat(43)}`,
    'uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'http://localhost:8799/v1/health',
    "secret: 'replace-with-a-long-random-value'",
  ])
    assert.deepEqual(kinds(text), [], text);
});

test('knows files that are secret by their nature', () => {
  for (const f of ['.env', 'apps/api/.dev.vars', 'apps/api/.dev.vars.production', 'deploy/key.pem', 'data/salon.sqlite']) assert.ok(secretFile(f), f);
  for (const f of ['.env.example', 'apps/api/.dev.vars.example', 'tests/e2e/env.ts', 'scripts/guard-env.mjs', 'apps/web/src/lib/password.ts']) assert.ok(!secretFile(f), f);
});

test('finds every random hexadecimal value, and leaves repeated samples alone', () => {
  for (let i = 0; i < 500; i++) assert.deepEqual(kinds(`API_TOKEN=${value(43)}`), ['named secret']);
  assert.deepEqual(kinds('API_TOKEN=0000000000000000000000000000000a'), []);
});

test('reads tracked files only, never prints the value, and lets one named find through', () => {
  const root = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    const secret = value(43);
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/a.ts'), `ok\nconst API_TOKEN = '${secret}';\n`);
    writeFileSync(join(root, '.dev.vars'), 'A=1\n');
    writeFileSync(join(root, 'notes.txt'), `API_TOKEN=${secret}\n`);
    git('init', '-q');
    git('add', 'src/a.ts', '.dev.vars');
    const { files, found } = scan(root, []);
    assert.equal(files, 2);
    assert.deepEqual(found, [
      { file: '.dev.vars', line: 0, kind: 'secret file' },
      { file: 'src/a.ts', line: 2, kind: 'named secret' },
    ]);
    assert.ok(!JSON.stringify(found).includes(secret));
    assert.deepEqual(
      scan(root, [{ file: 'src/a.ts', kind: 'named secret', reason: 'sample' }]).found.map((f) => f.file),
      ['.dev.vars'],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('this repository is clean, and every exception has a reason', () => {
  assert.deepEqual(scan(fileURLToPath(new URL('..', import.meta.url))).found, []);
  for (const a of ALLOWED) assert.ok(a.reason.length > 10, a.file);
});
