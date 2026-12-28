import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../apps/api/src', import.meta.url));

/**
 * Who did something is stored as 'staff:' and the account's id. Comparing only the joined text makes the database read
 * every account, clients included, for every row. The id has to be compared as well, because it has an index.
 */
test('the name behind an actor is found by id and not by reading every account', () => {
  const slow = [];
  for (const file of readdirSync(src, { recursive: true })) {
    if (!file.endsWith('.ts')) continue;
    readFileSync(join(src, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const compared = [...line.matchAll(/= 'staff:' \|\| \w+\.id|'staff:' \|\| (?:\w+\.)?id = /g)].length;
        const found = [...line.matchAll(/\bid = substr\([^,]+, 7\)/g)].length;
        if (compared > found) slow.push(`${file}:${i + 1}`);
      });
  }
  assert.deepEqual(slow, []);
});
