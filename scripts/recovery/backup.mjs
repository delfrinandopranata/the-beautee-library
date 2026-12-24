// Usage: BACKUP_PASSPHRASE=… node scripts/recovery/backup.mjs <preview|production> [--out folder]
// Saves the whole database as one encrypted file. Requests wait while Cloudflare exports, so run it after closing time.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { root } from '../local/server.mjs';
import { passphrase, seal } from './lib.mjs';

const args = process.argv.slice(2);
const place = args[0];
const at = args.indexOf('--out');
const folder = resolve(root, at < 0 ? 'private-exports' : args[at + 1]);
if (!['preview', 'production'].includes(place)) {
  console.error('Usage: node scripts/recovery/backup.mjs <preview|production> [--out folder]');
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), 'beautee-backup-'));
try {
  const secret = passphrase();
  const plain = join(scratch, 'export.sql');
  const done = spawnSync('pnpm', ['--filter', './apps/api', 'exec', 'wrangler', 'd1', 'export', 'DB', '--remote', '--env', place, '--skip-confirmation', '--output', plain], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  });
  if (done.error) throw done.error;
  if (done.status !== 0) throw new Error(`The export failed:\n${(done.stderr || done.stdout).slice(-2000)}`);
  const created = new Date().toISOString();
  const release = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, `beautee-${place}-${created.replace(/[:.]/g, '-')}.backup`);
  const sealed = seal(readFileSync(plain), secret, { place, created, release });
  writeFileSync(file, sealed, { mode: 0o600, flag: 'wx' });
  console.log(`Saved ${file} (${sealed.length} bytes). Copy it to storage outside Cloudflare, then run:\n  node scripts/recovery/drill.mjs --file "${file}"`);
} catch (error) {
  console.error(`No backup was made. ${error.message}`);
  process.exitCode = 1;
} finally {
  // The unencrypted export holds client details, so it never outlives this script.
  rmSync(scratch, { recursive: true, force: true });
}
