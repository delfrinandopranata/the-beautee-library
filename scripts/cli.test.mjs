import assert from 'node:assert/strict';
import test from 'node:test';
import { colour, nearest, read } from './cli.mjs';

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
