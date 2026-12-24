// Usage: BACKUP_PASSPHRASE=… node scripts/recovery/drill.mjs <file.backup> [--record <preview|production> --by <name>]
// Restores a backup into an empty database on this computer, checks it and says how long that took.
// Nothing online changes, except one line in recovery_drills when --record is given.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { contents, drillRecord, open, passphrase, verify, wrangler } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const file = args[0];
const record = option('--record');
const by = option('--by');
if (!file || file.startsWith('--') || (record && (!['preview', 'production'].includes(record) || !by))) {
  console.error('Usage: node scripts/recovery/drill.mjs <file.backup> [--record <preview|production> --by <name>]');
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), 'beautee-drill-'));
const started = Math.floor(Date.now() / 1000);
const clock = performance.now();
try {
  const { header, plain } = open(readFileSync(resolve(file)), passphrase());
  console.log(`Backup of ${header.place} from ${header.created}, code ${header.release.slice(0, 12)}`);
  const dump = join(scratch, 'restore.sql');
  writeFileSync(dump, plain, { mode: 0o600 });
  // A configuration of its own, so no command here can reach a real database.
  const config = join(scratch, 'wrangler.json');
  mkdirSync(join(scratch, 'src'));
  writeFileSync(config, JSON.stringify({ name: 'drill', compatibility_date: '2026-12-17', d1_databases: [{ binding: 'DB', database_name: 'drill', database_id: 'drill' }] }));
  wrangler(['d1', 'execute', 'DB', '--local', '--config', config, '--yes', '--file', dump]);
  const again = join(scratch, 'again.sql');
  wrangler(['d1', 'export', 'DB', '--local', '--config', config, '--skip-confirmation', '--output', again]);

  const before = contents(plain.toString('utf8'));
  const after = contents(readFileSync(again, 'utf8'));
  const same = before.length === after.length && before.every((line, i) => line === after[i]);
  const results = [{ name: `All ${before.length} statements came back unchanged`, broken: same ? [] : ['export differs'] }];

  const state = join(scratch, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject');
  const stored = readdirSync(state).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const db = new DatabaseSync(join(state, stored), { readOnly: true });
  results.push(...verify(db));
  db.close();

  for (const r of results) console.log(`${r.broken.length ? '✗' : '✓'} ${r.name}${r.broken.length ? `: ${r.broken.length} (${r.broken.slice(0, 5).join(', ')})` : ''}`);
  const passed = results.every((r) => r.broken.length === 0);
  const seconds = (performance.now() - clock) / 1000;
  console.log(`${passed ? 'Passed' : 'FAILED'} in ${seconds.toFixed(1)} seconds. Data newer than ${header.created} is not in this backup.`);
  if (record) {
    const line = join(scratch, 'record.sql');
    writeFileSync(line, drillRecord({ started, finished: Math.floor(Date.now() / 1000), release: header.release, results, passed, by }));
    wrangler(['d1', 'execute', 'DB', '--remote', '--env', record, '--yes', '--file', line]);
    console.log(`Recorded in ${record}.`);
  }
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error(`The drill stopped. ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
