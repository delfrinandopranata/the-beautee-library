// Builds, checks, migrates and publishes the app. A rehearsal does everything that needs no Cloudflare account.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { cli } from '../cli.mjs';
import { ENVIRONMENTS, inspect, parseJsonc, planSecrets, readDeployOutput, readSecretList } from './config.mjs';

const root = resolve(import.meta.dirname, '../..');
const { values, args } = cli({
  command: 'node scripts/deploy/deploy.mjs',
  about: 'Build, check, migrate and publish the app to Cloudflare.',
  args: [{ name: 'environment', about: 'Where to publish', choices: ENVIRONMENTS }],
  options: {
    rehearse: { type: 'boolean', about: 'Do everything that needs no Cloudflare account, and publish nothing' },
    yes: { type: 'boolean', short: 'y', about: 'Publish to production from a terminal without the question' },
  },
  environment: [
    ['SETUP_TOKEN', 'Needed for the first deploy, opens /setup'],
    ['SESSION_PEPPER', 'Used once, when the Worker has none yet'],
    ['SMOKE_URL', 'Address to check afterwards, when Wrangler names none'],
  ],
  examples: ['node scripts/deploy/deploy.mjs preview --rehearse', 'node scripts/deploy/deploy.mjs preview'],
  docs: 'scripts/deploy/README.md',
});
const rehearse = Boolean(values.rehearse);
const [target] = args;
const scratch = mkdtempSync(join(tmpdir(), 'beautee-deploy-'));
const outputFile = join(scratch, 'wrangler.ndjson');
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

function stop(message) {
  console.error(`\nStopped: ${message}`);
  process.exit(1);
}

function run(command, commandArgs, { capture = false, env = {} } = {}) {
  console.log(`\n> ${command} ${commandArgs.join(' ')}`);
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', ...env },
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) stop(result.error.message);
  if (result.status !== 0) stop(`"${command} ${commandArgs.join(' ')}" failed.`);
  return result.stdout ?? '';
}

const wrangler = (wranglerArgs, options) => run('pnpm', ['--filter', './apps/api', 'exec', 'wrangler', ...wranglerArgs], options);

async function smoke(url, release) {
  const checks = [
    ['/', (res, body) => res.ok && body.includes('<html')],
    [
      '/v1/health',
      (res, body) => {
        const health = JSON.parse(body);
        if (!res.ok || health.ok !== true || health.environment !== target) return false;
        // The address can go on answering with the version before for a while.
        if (health.release !== release) throw new Error(`still answers with release ${health.release}`);
        return true;
      },
    ],
  ];
  for (const [path, passes] of checks) {
    let last = 'no answer';
    let passed = false;
    // A new address or version can take a while to answer everywhere: three minutes at most.
    for (let attempt = 0; attempt < 36 && !passed; attempt++) {
      if (attempt) await new Promise((done) => setTimeout(done, 5000));
      try {
        const res = await fetch(new URL(path, url), { signal: AbortSignal.timeout(10_000) });
        passed = passes(res, await res.text());
        last = `HTTP ${res.status}`;
      } catch (error) {
        last = error.message;
      }
    }
    if (!passed) return `${path} did not pass (${last}).`;
    console.log(`Smoke check passed: ${path}`);
  }
  return null;
}

const config = parseJsonc(readFileSync(join(root, 'apps/api/wrangler.jsonc'), 'utf8'));
const { problems, pending } = inspect(config, target);
if (problems.length) stop(problems.join('\n'));
for (const item of pending) console.warn(`Not set up yet: ${item}`);
if (pending.length && !rehearse) stop('finish the account setup in scripts/deploy/README.md first.');

// Cloudflare's builds have no terminal and go on without a question.
if (target === 'production' && !rehearse && !values.yes && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await ask.question('This changes the live site that clients use. Type production to go on: ');
  ask.close();
  if (answer.trim() !== 'production') stop('nothing was published.');
}

const sha = run('git', ['rev-parse', 'HEAD'], { capture: true }).trim();
if (!rehearse && run('git', ['status', '--porcelain'], { capture: true }).trim()) {
  stop('the working tree has uncommitted changes, so the release could not be traced to a commit.');
}

// With placeholder ids the application guard has nothing real to compare.
if (!pending.length) run('pnpm', ['guard:env', target]);
run('pnpm', ['build']);
wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--env', target, '--persist-to', join(scratch, 'd1')], {
  env: { CI: 'true' },
});
wrangler(['deploy', '--dry-run', '--env', target, '--outdir', join(scratch, 'bundle')]);

if (rehearse) {
  console.log(`\nRehearsal passed for ${target} at ${sha}. Nothing was deployed.`);
  process.exit(0);
}

// Cloudflare's own builds deploy to the connected Worker whatever the configuration calls it.
// `secret list` ignores that name, and asking the wrong Worker would replace a live pepper.
const connected = process.env.WRANGLER_CI_OVERRIDE_NAME;
// Wrangler would join --name and --env into another name, so only one of them is passed.
const worker = connected ? ['--name', connected] : ['--env', target];
const listed = spawnSync('pnpm', ['--filter', './apps/api', 'exec', 'wrangler', 'secret', 'list', ...worker, '--format', 'json'], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
});
let existing;
try {
  existing = readSecretList(listed);
} catch (error) {
  console.error(listed.stderr);
  stop(error.message);
}
const { upload, problem } = planSecrets(existing, process.env.SETUP_TOKEN, () => randomBytes(32).toString('base64url'), process.env.SESSION_PEPPER);
if (problem) stop(problem);
const secretsFile = join(scratch, 'secrets.json');
writeFileSync(secretsFile, JSON.stringify(upload), { mode: 0o600 });

console.log('\nRecovery point before the migrations:');
wrangler(['d1', 'time-travel', 'info', 'DB', '--env', target]);
wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--env', target], { env: { CI: 'true' } });
const secretArgs = Object.keys(upload).length ? ['--secrets-file', secretsFile] : [];
wrangler(['deploy', '--env', target, '--message', sha, '--var', `RELEASE:${sha}`, ...secretArgs], { env: { WRANGLER_OUTPUT_FILE_PATH: outputFile } });

const deployed = readDeployOutput(readFileSync(outputFile, 'utf8'));
const url = process.env.SMOKE_URL || deployed.url;
if (!url) stop('deployed, but no address was found to check. Set SMOKE_URL and check it by hand.');
const failure = await smoke(url, sha);
if (failure) {
  stop(
    `${failure}\nThe new version is live. To return to the previous code, run:\n` +
      `  pnpm --filter ./apps/api exec wrangler rollback ${worker.join(' ')}\n` +
      'This leaves the database as it is. Do not restore an older database over live sales.',
  );
}
console.log(`\nDeployed ${sha} to ${target} at ${url} (version ${deployed.version ?? 'unknown'}).`);
