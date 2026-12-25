// The first seven migrations already run on a live database with an owner and an outlet.
// Every later one must apply on top of such data and leave it untouched.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const dir = new URL('../packages/data/migrations/', import.meta.url);
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

test('later migrations apply on top of a salon that is already in use', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const apply = (f) => db.exec(readFileSync(new URL(f, dir), 'utf8'));
  for (const f of files.slice(0, 7)) apply(f);
  db.exec(`
    INSERT INTO org (id, name) VALUES ('org', 'Salon');
    INSERT INTO users (id, kind, handle, name, password_hash, totp_secret, totp_step, locale) VALUES ('usr_1', 'staff', 'owner', 'Owner', 'h', 's', 1, 'id');
    INSERT INTO grants (id, user_id, role, branch_id, created_by) VALUES ('grt_1', 'usr_1', 'owner', NULL, 'setup');
    INSERT INTO branches (id, slug, name, time_zone) VALUES ('br_1', 'kemang', 'Kemang', 'Asia/Jakarta');
    INSERT INTO sessions (id, token_hash, user_id, csrf, expires_at) VALUES ('ses_1', 't', 'usr_1', 'c', 9999999999);
    INSERT INTO resources (id, kind, name) VALUES ('st_1', 'person', 'Rani');
    INSERT INTO staff (id, name, slug, title_id, title_en, bio_id, bio_en) VALUES ('st_1', 'Rani', 'rani', '', '', '', '');
  `);
  const tables = ['org', 'users', 'grants', 'branches', 'resources', 'staff'];
  const before = tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all());
  for (const f of files.slice(7)) apply(f);
  tables.forEach((t, i) => {
    const after = db.prepare(`SELECT * FROM ${t}`).all();
    assert.equal(after.length, before[i].length, t);
    before[i].forEach((row, n) => {
      for (const [k, v] of Object.entries(row)) assert.deepEqual(after[n][k], v, `${t}.${k}`);
    });
  });
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});
