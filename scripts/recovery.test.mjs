import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDatabase, localEnv, options, wrangler } from './local/server.mjs';
import { verify } from './recovery/verify.mjs';

const script = (name, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args], { encoding: 'utf8' });
const migrations = new URL('../packages/data/migrations/', import.meta.url);
const database = () => {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(migrations).sort()) if (f.endsWith('.sql')) db.exec(readFileSync(new URL(f, migrations), 'utf8'));
  return db;
};

test('the drill and the load replay refuse every remote target', () => {
  for (const file of ['recovery/drill.mjs', 'load/busy-day.mjs'])
    for (const args of [['--remote'], ['--env', 'production'], ['--url', 'https://example.test'], ['--port', 'example.test:443']]) {
      const r = script(file, ...args);
      assert.equal(r.status, 1, `${file} ${args}`);
      assert.match(r.stderr, /Refused/);
    }
  assert.throws(() => wrangler(['d1', 'export', 'DB']), /Refused/);
  assert.throws(() => wrangler(['d1', 'export', 'DB', '--local', '--remote']), /Refused/);
  assert.throws(() => wrangler(['d1', 'export', 'DB', '--local', '--env=preview']), /Refused/);
  assert.deepEqual(options(['--port', '8791'], ['port']), { port: '8791' });
});
test('child processes get no Cloudflare credentials, and the local database is the placeholder', () => {
  const env = localEnv({ CLOUDFLARE_API_TOKEN: 'x', CF_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'x', PATH: '/bin' });
  assert.deepEqual(Object.keys(env).sort(), ['CI', 'PATH', 'WRANGLER_SEND_METRICS']);
  assert.match(localDatabase().database_id, /^0{8}-/);
});
test('the comparison notices a lost protection, a lost row and a restore of nothing', () => {
  const source = database();
  const lost = database();
  lost.exec('DROP TRIGGER claim_guard');
  const r = verify(source, lost, lost);
  assert.deepEqual(r.missing, ['trigger claim_guard']);
  assert.equal(r.checks.protections, false);
  // An empty source proves nothing, so it never passes.
  assert.equal(r.checks.bookings, false);
  assert.equal(r.checks.deposits, false);
  source.exec("INSERT INTO usage_daily (day, metric, value) VALUES ('2026-01-01', 'requests', 1)");
  assert.deepEqual(verify(source, database(), database()).different, ['usage_daily']);
});
