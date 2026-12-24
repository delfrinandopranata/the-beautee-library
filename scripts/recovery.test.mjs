// A backup has to open again, a drill has to notice damage, and a broken migration has to stop a release.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { drillRecord, newOwner, open, seal, verify } from './recovery/lib.mjs';

const root = resolve(import.meta.dirname, '..');
const migrations = join(root, 'packages/data/migrations');

function salon() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(migrations).sort()) if (f.endsWith('.sql')) db.exec(readFileSync(join(migrations, f), 'utf8'));
  db.exec(`
    INSERT INTO org (id, name) VALUES ('org', 'Salon');
    INSERT INTO users (id, kind, handle, name, password_hash, totp_secret, totp_step, locale) VALUES ('usr_1', 'staff', 'owner@example.test', 'Owner', 'h', 's', 1, 'id');
    INSERT INTO grants (id, user_id, role, branch_id, created_by) VALUES ('grt_1', 'usr_1', 'owner', NULL, 'setup');
    INSERT INTO branches (id, slug, name, time_zone) VALUES ('br_1', 'kemang', 'Kemang', 'Asia/Jakarta');
  `);
  return db;
}
const broken = (db) =>
  verify(db)
    .filter((r) => r.broken.length)
    .map((r) => r.name);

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

test('a drill accepts a sound database and names what is wrong with a damaged one', () => {
  const db = salon();
  assert.deepEqual(broken(db), []);
  // A posted journal with one side missing, as a partial restore would leave it.
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${name}`);
  db.exec(`
    INSERT INTO journals (id, branch_id, date, source_type, source_id, posted, created_by) VALUES ('j1', 'br_1', '2026-01-01', 'manual', 'x', 1, 'usr_1');`);
  assert.deepEqual(broken(db), ['Every posted journal balances']);
  db.exec('DELETE FROM grants');
  assert.ok(broken(db).includes('An owner can sign in'));
  const visit = (id, state) =>
    db.exec(`INSERT INTO visits (id, branch_id, code, source, state, starts, ends, hold_expires, holder, quote_total, price_state, quote_max, created_by)
      VALUES ('${id}', 'br_1', '${id}', 'reception', '${state}', 10, 9999999999, 0, 'x', 0, 'agreed', 0, 'x')`);
  db.exec('PRAGMA foreign_keys = OFF');
  visit('v1', 'confirmed');
  visit('v2', 'cancelled');
  assert.ok(broken(db).includes('Upcoming visits still hold their time'));
  const claim = (id, visitId) => db.exec(`INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) VALUES ('${id}','br_1','${visitId}','i','r',10,20)`);
  claim('c1', 'v1');
  claim('c2', 'v2');
  // A cancelled visit no longer holds its time.
  assert.equal(broken(db).includes('Nobody and nothing is booked twice'), false);
  claim('c3', 'v1');
  assert.ok(broken(db).includes('Nobody and nothing is booked twice'));
  assert.ok(broken(db).includes('Foreign keys resolve'));
});

test('the result of a drill is stored without client details', () => {
  const db = salon();
  db.exec(drillRecord({ started: 1, finished: 9, release: 'abc', results: [{ name: "Client's deposits", broken: ['cli_1'] }], passed: false, by: "O'Neil" }));
  const row = db.prepare('SELECT * FROM recovery_drills').get();
  assert.equal(row.passed, 0);
  assert.equal(row.actor, "O'Neil");
  assert.deepEqual(JSON.parse(row.checks), [{ name: "Client's deposits", broken: 1 }]);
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
    cpSync(migrations, join(scratch, 'migrations'), { recursive: true });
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
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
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
