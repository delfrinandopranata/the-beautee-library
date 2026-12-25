// A backup has to open again, a drill has to notice damage, and a broken migration has to stop a release.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDatabase, localEnv, options, root, wrangler } from './local/server.mjs';
import { newOwner, open, seal } from './recovery/lib.mjs';
import { contradictions, verify } from './recovery/verify.mjs';

const script = (name, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args], { encoding: 'utf8' });
const migrations = new URL('../packages/data/migrations/', import.meta.url);
const database = () => {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(migrations).sort()) if (f.endsWith('.sql')) db.exec(readFileSync(new URL(f, migrations), 'utf8'));
  return db;
};
const salon = () => {
  const db = database();
  db.exec(`
    INSERT INTO org (id, name) VALUES ('org', 'Salon');
    INSERT INTO users (id, kind, handle, name, password_hash, totp_secret, totp_step, locale) VALUES ('usr_1', 'staff', 'owner@example.test', 'Owner', 'h', 's', 1, 'id');
    INSERT INTO grants (id, user_id, role, branch_id, created_by) VALUES ('grt_1', 'usr_1', 'owner', NULL, 'setup');
    INSERT INTO branches (id, slug, name, time_zone) VALUES ('br_1', 'kemang', 'Kemang', 'Asia/Jakarta');
  `);
  return db;
};
/** The checks that a database fails by itself. */
const broken = (db) =>
  Object.entries(contradictions(db))
    .filter(([, found]) => found.length)
    .map(([name]) => name);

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
test('a backup opens only with its passphrase and only undamaged', () => {
  const plain = Buffer.from("INSERT INTO clients VALUES ('Sari');");
  const sealed = seal(plain, 'a passphrase of some length', { place: 'preview', created: '2026-01-01T00:00:00Z', release: 'abc' });
  assert.equal(sealed.includes('Sari'), false);
  const back = open(sealed, 'a passphrase of some length');
  assert.deepEqual(back.plain, plain);
  assert.equal(back.header.place, 'preview');
  assert.throws(() => open(sealed, 'another passphrase entirely'), /passphrase is wrong/);
  // The last byte of the tag, a byte of the contents, and the readable header.
  for (const i of [sealed.length - 1, sealed.length - 20, sealed.indexOf('preview')]) {
    const bad = Buffer.from(sealed);
    bad[i] ^= 1;
    assert.throws(() => open(bad, 'a passphrase of some length'));
  }
  assert.throws(() => open(Buffer.from('PRAGMA defer_foreign_keys=TRUE;'), 'a passphrase of some length'), /not a backup file/);
});

test('a drill accepts a sound database, also a new one, and names what is wrong with a damaged one', () => {
  const db = salon();
  assert.deepEqual(broken(db), []);
  assert.ok(Object.values(verify(db, db, salon(), { real: true }).checks).every(Boolean));
  // A posted journal with one side missing, as a partial restore would leave it.
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${name}`);
  db.exec(`
    INSERT INTO journals (id, branch_id, date, source_type, source_id, posted, created_by) VALUES ('j1', 'br_1', '2026-01-01', 'manual', 'x', 1, 'usr_1');`);
  assert.deepEqual(broken(db), ['journals']);
  db.exec('DELETE FROM grants');
  assert.ok(broken(db).includes('relations'));
  const visit = (id, state) =>
    db.exec(`INSERT INTO visits (id, branch_id, code, source, state, starts, ends, hold_expires, holder, quote_total, price_state, quote_max, created_by)
      VALUES ('${id}', 'br_1', '${id}', 'reception', '${state}', 10, 9999999999, 0, 'x', 0, 'agreed', 0, 'x')`);
  db.exec('PRAGMA foreign_keys = OFF');
  visit('v1', 'confirmed');
  visit('v2', 'cancelled');
  assert.ok(broken(db).includes('bookings'));
  const claim = (id, visitId) => db.exec(`INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) VALUES ('${id}','br_1','${visitId}','i','r',10,20)`);
  claim('c1', 'v1');
  claim('c2', 'v2');
  // A cancelled visit no longer holds its time.
  assert.equal(broken(db).includes('claims'), false);
  claim('c3', 'v1');
  assert.ok(broken(db).includes('claims'));
});

test('after the pepper is lost a new owner can be invited with the same email', async () => {
  const db = salon();
  db.exec("INSERT INTO sessions (id, token_hash, user_id, csrf, expires_at) VALUES ('ses_1', 't', 'usr_1', 'c', 9999999999)");
  const { token, sql } = newOwner('owner@example.test', "O'Neil", 1000);
  db.exec(sql);
  const invite = db.prepare('SELECT * FROM invites WHERE used_at IS NULL AND revoked_at IS NULL').get();
  // The app's own hash, so the link is found.
  const app = await import('../apps/api/src/core/crypto.ts');
  assert.equal(invite.token_hash, await app.sha256(token));
  assert.equal(invite.expires_at, 1000 + 72 * 3600);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE handle = 'owner@example.test' OR status = 'active'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL').get().n, 0);
});

test('a migration that fails stops the release and leaves the database at the last good one', { timeout: 120_000 }, () => {
  const scratch = mkdtempSync(join(tmpdir(), 'beautee-broken-'));
  try {
    cpSync(fileURLToPath(migrations), join(scratch, 'migrations'), { recursive: true });
    const good = readdirSync(migrations).filter((f) => f.endsWith('.sql')).length;
    writeFileSync(join(scratch, 'migrations/9999_broken.sql'), 'CREATE TABLE half_done (id TEXT PRIMARY KEY) STRICT;\nALTER TABLE no_such_table ADD COLUMN x TEXT;\n');
    const config = join(scratch, 'wrangler.json');
    writeFileSync(
      config,
      JSON.stringify({
        name: 'broken',
        compatibility_date: '2026-12-17',
        d1_databases: [{ binding: 'DB', database_name: 'broken', database_id: 'broken', migrations_dir: 'migrations' }],
      }),
    );
    // The same command that a deploy runs before it uploads any code. It stops there unless this answers 0.
    const r = spawnSync('pnpm', ['--filter', './apps/api', 'exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--config', config], {
      cwd: root,
      encoding: 'utf8',
      env: localEnv(),
    });
    assert.notEqual(r.status, 0);
    const state = join(scratch, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
    const db = new DatabaseSync(
      join(
        state,
        readdirSync(state).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite'),
      ),
      { readOnly: true },
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM d1_migrations').get().n, good);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'half_done'").get().n, 0);
    db.close();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
