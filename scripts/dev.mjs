// Start the whole app locally: apply migrations, build or serve the web app, run the Worker.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cli, WRONG_USE } from './cli.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const api = resolve(root, 'apps/api');
const { values } = cli({
  command: 'pnpm dev',
  about: 'Start the whole app on this computer, with its own database. Ctrl-C stops it.',
  options: {
    port: { type: 'string', value: 'number', about: 'Run only the Worker on this port, serving the built web app' },
    state: { type: 'string', value: 'folder', about: 'Keep the database in this folder (default apps/api/.wrangler/state)' },
    fresh: { type: 'boolean', about: 'Empty that database first' },
  },
  examples: ['pnpm dev   # http://localhost:5173, with live reload', 'pnpm dev --port 8801 --state /tmp/salon/db --fresh'],
  docs: 'docs/reference/CODE-MAP.md',
});
const wrong = (message) => {
  console.error(`${message}\nSee pnpm dev --help`);
  process.exit(WRONG_USE);
};
const port = values.port ?? '8787';
if (!/^\d{4,5}$/.test(port) || Number(port) > 65535) wrong(`"${port}" is not a port between 1000 and 65535.`);
const state = resolve(root, values.state ?? 'apps/api/.wrangler/state');
const alone = values.port !== undefined;
// The folder is deleted whole, so it may hold nothing but a local database.
if (values.fresh && existsSync(state) && readdirSync(state).some((f) => f !== 'v3')) wrong(`${state} holds other files, so --fresh does not empty it. Choose an empty folder.`);

const vars = resolve(api, '.dev.vars');
if (!existsSync(vars)) {
  const secret = () => randomBytes(32).toString('base64url');
  writeFileSync(vars, `SESSION_PEPPER=${secret()}\nSETUP_TOKEN=${secret()}\n`, { mode: 0o600 });
  console.log('Created apps/api/.dev.vars with random local secrets. SETUP_TOKEN opens /setup.');
}
if (values.fresh) rmSync(state, { recursive: true, force: true });

// Wrangler's own collector of traces can stall every request for seconds on a slow machine. Nothing here reads it.
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', X_LOCAL_OBSERVABILITY: 'false' };
const once = (command, args, cwd) => {
  const r = spawnSync(command, args, { cwd, stdio: 'inherit', env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
// A build older than its sources would be tested and shown as if it were the current one.
const changed = (path) => {
  const s = statSync(path);
  return s.isDirectory() ? Math.max(0, ...readdirSync(path).map((f) => changed(resolve(path, f)))) : s.mtimeMs;
};
const built = resolve(root, 'apps/web/dist/index.html');
const sources = ['src', 'public', 'index.html', 'sw.js', 'vite.config.ts', 'site-texts.ts'].map((f) => `apps/web/${f}`).concat('packages/i18n/src', 'packages/domain/src');
if (!existsSync(built) || (alone && sources.some((f) => changed(resolve(root, f)) > statSync(built).mtimeMs))) once('pnpm', ['--filter', '@tbl/web', 'build'], root);
once('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], api);

const children = [
  spawn('pnpm', ['exec', 'wrangler', 'dev', '--port', port, '--inspector-port', '0', '--persist-to', state, '--test-scheduled', '--show-interactive-dev-session=false'], {
    cwd: api,
    stdio: 'inherit',
    env,
  }),
  ...(alone ? [] : [spawn('pnpm', ['--filter', '@tbl/web', 'dev'], { cwd: root, stdio: 'inherit' })]),
];
const stop = () => {
  for (const c of children) c.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children)
  c.on('exit', (code) => {
    stop();
    process.exitCode = code ?? 0;
  });
