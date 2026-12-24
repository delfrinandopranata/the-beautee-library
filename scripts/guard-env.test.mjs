import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { check, parseJsonc } from './guard-env.mjs';

const load = () => parseJsonc(readFileSync(new URL('../apps/api/wrangler.jsonc', import.meta.url), 'utf8'));
const withIds = () => {
  const c = load();
  c.env.preview.d1_databases[0].database_id = '11111111-1111-4111-8111-111111111111';
  c.env.production.d1_databases[0].database_id = '22222222-2222-4222-8222-222222222222';
  return c;
};
test('separate environments pass', () => {
  assert.deepEqual(check(withIds(), 'preview'), []);
  assert.deepEqual(check(withIds(), 'production'), []);
});
test('a preview build that references the production database is rejected', () => {
  const c = withIds();
  c.env.preview.d1_databases[0].database_id = c.env.production.d1_databases[0].database_id;
  assert.match(check(c, 'preview').join(), /bound to the production database/);
  const byName = withIds();
  byName.env.preview.d1_databases[0].database_name = 'beautee-production';
  assert.match(check(byName, 'preview').join(), /production database/);
});
test('placeholders are not deployable', () => {
  const c = withIds();
  c.env.production.d1_databases[0].database_id = '00000000-0000-0000-0000-000000000000';
  assert.match(check(c, 'production').join(), /placeholder/);
});
test('the committed configuration keeps both environments apart', () => {
  assert.deepEqual(check(load(), 'preview'), []);
  assert.deepEqual(check(load(), 'production'), []);
});
