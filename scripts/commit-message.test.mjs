import assert from 'node:assert/strict';
import test from 'node:test';
import { isAutomatic, parse } from './commit-message.mjs';

const problems = (message) => parse(message).problems;

test('messages of the specification pass', () => {
  for (const message of [
    'feat: allow provided config object to extend other configs\n\nBREAKING CHANGE: `extends` key is now used for extending other config files',
    'feat!: send an email to the customer when a product is shipped',
    'feat(api)!: send an email to the customer when a product is shipped',
    'docs: correct spelling of CHANGELOG',
    'fix: prevent racing of requests\n\nIntroduce a request id.\n\nReviewed-by: Z\nRefs: #123',
    'FIX(web): keep the menu on its line',
  ])
    assert.deepEqual(problems(message), [], message);
});

test('type, scope and breaking changes are read', () => {
  assert.deepEqual(parse('feat(web): show the next visit\n# a note of Git'), { type: 'feat', scope: 'web', description: 'show the next visit', breaking: false, problems: [] });
  assert.equal(parse('fix!: x').breaking, true);
  assert.equal(parse('fix: x\n\nBREAKING-CHANGE: y').breaking, true);
});

test('other messages are refused with a reason', () => {
  assert.match(problems('Tidy the page')[0], /type\(scope\): description/);
  assert.match(problems('')[0], /type\(scope\): description/);
  assert.match(problems('fix:no space')[0], /type\(scope\): description/);
  assert.match(problems('feature: x')[0], /Unknown type "feature"/);
  assert.match(problems('constructor: x')[0], /Unknown type/);
  assert.match(problems('fix: x\nbody')[0], /empty line/);
  assert.match(problems('fix: x\n\nBreaking change: y')[0], /capitals/);
  assert.match(problems(`fix: ${'x'.repeat(100)}`)[0], /105 characters/);
});

test('messages that Git writes itself are left alone', () => {
  assert.equal(isAutomatic("Merge branch 'main'"), true);
  assert.equal(isAutomatic('Merged the lists'), false);
});
