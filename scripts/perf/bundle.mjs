import { spawnSync } from 'node:child_process';
import { mkdtempSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = fileURLToPath(new URL('../../apps/api', import.meta.url));

/** The value after `--name`, if it was given. */
export function option(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** Build the Worker exactly as a deployment would, into a temporary folder. Nothing is uploaded. */
export function bundle() {
  const out = mkdtempSync(resolve(tmpdir(), 'tbl-perf-'));
  const r = spawnSync('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', out, '--env='], {
    cwd: api,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
  });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  // Node reads .mjs as a module without looking twice.
  renameSync(resolve(out, 'index.js'), resolve(out, 'index.mjs'));
  return resolve(out, 'index.mjs');
}
