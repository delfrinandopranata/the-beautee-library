// Shared by the recovery drill and the load replay: a Worker and a database on this computer, and nothing else.
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from '../guard-env.mjs';

export const root = fileURLToPath(new URL('../..', import.meta.url));
export const api = resolve(root, 'apps/api');

/** Reads `--name value` options and stops on anything that is not listed, so a remote target cannot slip in. */
export function options(argv, allowed) {
  const found = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !allowed.includes(name))
      throw new Error(`Refused: ${argv[i]} is not allowed. This script only works on a database on this computer. Allowed: ${allowed.map((a) => `--${a}`).join(', ')}.`);
    if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value.`);
    found[name] = argv[i + 1];
  }
  if (found.port && !/^\d{4,5}$/.test(found.port)) throw new Error('Refused: --port must be a port on this computer.');
  return found;
}

/** Without account variables a child process cannot reach Cloudflare, even by mistake. */
export const localEnv = (env = process.env) => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^(CLOUDFLARE|CF)_/i.test(k))),
  CI: '1',
  WRANGLER_SEND_METRICS: 'false',
});

/** Runs wrangler against local files. Every call has to say --local. */
export function wrangler(args) {
  if (!args.includes('--local') || args.some((a) => /^(--remote|--env|-e|--preview)(=|$)/.test(a))) throw new Error('Refused: only local databases may be used here.');
  const r = spawnSync('pnpm', ['exec', 'wrangler', ...args], { cwd: api, env: localEnv(), encoding: 'utf8', maxBuffer: 64_000_000 });
  if (r.status !== 0) throw new Error(`wrangler ${args.slice(0, 2).join(' ')} failed:\n${r.stderr || r.stdout}`);
  return r.stdout;
}

/** The part of the configuration that describes the local database. The placeholder id proves that it is not a real one. */
export function localDatabase() {
  const config = parseJsonc(readFileSync(resolve(api, 'wrangler.jsonc'), 'utf8'));
  const [db] = config.d1_databases;
  if (!/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(db.database_id)) throw new Error('Refused: the top level of wrangler.jsonc must point to the local placeholder database.');
  return { compatibility_date: config.compatibility_date, binding: db.binding, database_name: db.database_name, database_id: db.database_id };
}

export async function serve({ port, state, fresh = false, quiet = true }) {
  const base = `http://localhost:${port}`;
  if (
    await fetch(`${base}/v1/health`).then(
      () => true,
      () => false,
    )
  )
    throw new Error(`Port ${port} is in use. Pass another one with --port.`);
  const child = spawn(process.execPath, [resolve(root, 'scripts/dev.mjs'), '--port', String(port), '--state', state, ...(fresh ? ['--fresh'] : [])], {
    cwd: root,
    env: localEnv(),
    stdio: ['ignore', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'],
  });
  let log = '';
  for (const s of [child.stdout, child.stderr])
    s?.on('data', (d) => {
      log = (log + d).slice(-20_000);
    });
  const gone = new Promise((r) => child.once('exit', r));
  const stop = async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    await gone;
  };
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break;
    const up = await fetch(`${base}/v1/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return { base, pid: child.pid, stop, log: () => log };
    await new Promise((r) => setTimeout(r, 250));
  }
  await stop();
  throw new Error(`The local server did not start:\n${log}`);
}

/** The file behind a local D1 database, for reading after the server has stopped. */
export function openState(state, { readOnly = true } = {}) {
  const dir = resolve(state, 'v3/d1/miniflare-D1DatabaseObject');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  if (files.length !== 1) throw new Error(`Expected one database in ${dir}, found ${files.length}.`);
  return new DatabaseSync(resolve(dir, files[0]), { readOnly });
}
