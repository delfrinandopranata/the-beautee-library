import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { colour, nearest, read } from './cli.mjs';
import { seal } from './recovery/lib.mjs';

const spec = {
  command: 'node try.mjs',
  about: 'Tries things.',
  args: [{ name: 'place', about: 'Where', choices: ['preview', 'production'] }],
  options: { out: { type: 'string', value: 'folder', about: 'Where to write' }, check: { type: 'boolean', short: 'c', about: 'Only look' } },
  examples: ['node try.mjs preview'],
};

test('help wins over every other argument and names each option', () => {
  for (const argv of [['-h'], ['--help'], ['nowhere', '--wrong', '--help']]) {
    const { help } = read(spec, argv);
    for (const part of ['Tries things.', 'node try.mjs <place> [options]', '--out <folder>', '-c, --check', '-h, --help', 'preview or production'])
      assert.ok(help.includes(part), part);
  }
});

test('options and arguments can stand in any order', () => {
  const expected = { values: { out: 'x', check: true }, args: ['preview'] };
  assert.deepEqual(read(spec, ['preview', '--out', 'x', '--check']), expected);
  assert.deepEqual(read(spec, ['--out=x', '-c', 'preview']), expected);
});

test('a mistake is named, with the likely correction', () => {
  assert.match(read(spec, []).problem, /Missing <place>/);
  assert.match(read(spec, ['prevew']).problem, /Did you mean preview\?/);
  assert.match(read(spec, ['moon']).problem, /Use preview or production/);
  assert.match(read(spec, ['preview', '--chek']).problem, /Did you mean --check\?/);
  assert.match(read(spec, ['preview', '--out']).problem, /--out needs a value/);
  assert.match(read(spec, ['preview', '--out', '--check']).problem, /--out needs a value/);
  assert.match(read(spec, ['preview', '--check=no']).problem, /takes no value/);
  assert.match(read(spec, ['preview', 'again']).problem, /Unexpected argument "again"/);
});

test('a word far from every choice gets no guess, and colour needs a terminal', () => {
  assert.equal(nearest('zzzzzz', ['preview']), undefined);
  assert.equal(colour({ isTTY: false }, {}), false);
  assert.equal(colour({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.equal(colour({ isTTY: true }, {}), true);
});

const commands = [
  'commit-message',
  'version',
  'dev',
  'secret-scan',
  'guard-env',
  'visual-update',
  'deploy/deploy',
  'recovery/backup',
  'recovery/drill',
  'recovery/new-owner',
  'recovery/unseal',
  'load/busy-day',
  'perf/startup',
  'perf/routes',
];
const start = (name, args, options) =>
  spawnSync(process.execPath, [fileURLToPath(new URL(`${name}.mjs`, import.meta.url)), ...args], { encoding: 'utf8', timeout: 20_000, ...options });

test('every command explains itself on --help and refuses an unknown option, before it does anything', () => {
  for (const name of commands) {
    const help = start(name, ['--help']);
    assert.equal(help.status, 0, name);
    assert.match(help.stdout, /\nUsage\n/, name);
    assert.equal(help.stderr, '', name);
    const wrong = start(name, ['--no-such-option']);
    assert.equal(wrong.status, 2, name);
    assert.match(wrong.stderr, /Unknown option --no-such-option\.[\s\S]*--help/, name);
    assert.equal(wrong.stdout, '', name);
  }
});

test('no command is missing from the list above', () => {
  const found = readdirSync(new URL('.', import.meta.url), { recursive: true })
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
    .filter((f) => /\bcli\(\{/.test(readFileSync(new URL(f, import.meta.url), 'utf8')))
    .map((f) => f.replace('.mjs', ''));
  assert.deepEqual(found.sort(), [...commands].sort());
});

test('a fresh start never empties a folder that holds other files', () => {
  const folder = mkdtempSync(join(tmpdir(), 'beautee-fresh-'));
  try {
    writeFileSync(join(folder, 'letter.txt'), 'keep me');
    const r = start('dev', ['--port', '8999', '--state', folder, '--fresh']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /holds other files/);
    assert.equal(readFileSync(join(folder, 'letter.txt'), 'utf8'), 'keep me');
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a backup opens with a passphrase from a file or from standard input', () => {
  const folder = mkdtempSync(join(tmpdir(), 'beautee-secret-'));
  try {
    const secret = 'a passphrase of some length';
    writeFileSync(join(folder, 'a.backup'), seal(Buffer.from('SELECT 1;'), secret, { place: 'preview', created: '2026-01-01T00:00:00Z', release: 'abc' }));
    writeFileSync(join(folder, 'secret'), `${secret}\n`);
    const env = { ...process.env, BACKUP_PASSPHRASE: '' };
    assert.equal(start('recovery/unseal', [join(folder, 'a.backup'), join(folder, '1.sql'), '--passphrase-file', join(folder, 'secret')], { env }).status, 0);
    assert.equal(start('recovery/unseal', [join(folder, 'a.backup'), join(folder, '2.sql'), '--passphrase-file', '-'], { env, input: secret }).status, 0);
    assert.equal(readFileSync(join(folder, '2.sql'), 'utf8'), 'SELECT 1;');
    const none = start('recovery/unseal', [join(folder, 'a.backup'), join(folder, '3.sql')], { env });
    assert.equal(none.status, 1);
    assert.match(none.stderr, /--passphrase-file/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
