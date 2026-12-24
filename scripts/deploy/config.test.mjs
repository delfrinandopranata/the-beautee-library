import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect, parseJsonc, planSecrets, readDeployOutput, readSecretList } from './config.mjs';

const A = '11111111-2222-4333-8444-555555555555';
const B = '66666666-7777-4888-9999-aaaaaaaaaaaa';
const db = (name, id) => ({ d1_databases: [{ binding: 'DB', database_name: name, database_id: id }] });
const good = () => ({
  ...db('beautee-local', '00000000-0000-0000-0000-000000000000'),
  env: { preview: db('beautee-preview', A), production: db('beautee-production', B) },
});

test('accepts isolated environments', () => {
  assert.deepEqual(inspect(good(), 'preview'), { problems: [], pending: [] });
  assert.deepEqual(inspect(good(), 'production'), { problems: [], pending: [] });
});

test('rejects preview pointing at the production database by id or by name', () => {
  const byId = good();
  byId.env.preview.d1_databases[0].database_id = B;
  assert.match(inspect(byId, 'preview').problems[0], /shares database/);
  const byName = good();
  byName.env.preview.d1_databases[0].database_name = 'beautee-production';
  assert.match(inspect(byName, 'preview').problems[0], /shares database/);
});

test('reports placeholder ids as pending, not as shared', () => {
  const config = good();
  for (const e of Object.values(config.env)) e.d1_databases[0].database_id = '00000000-0000-0000-0000-000000000000';
  const result = inspect(config, 'production');
  assert.deepEqual(result.problems, []);
  assert.equal(result.pending.length, 1);
});

test('rejects a missing binding and an unknown environment', () => {
  const config = good();
  config.env.preview.d1_databases = [];
  assert.match(inspect(config, 'preview').problems[0], /no D1 binding/);
  assert.match(inspect(good(), 'staging').problems[0], /Unknown environment/);
  assert.match(inspect(good(), undefined).problems[0], /Unknown environment/);
});

test('rejects metered services at either level and ignores empty ones', () => {
  const inherited = { ...good(), logpush: true };
  assert.match(inspect(inherited, 'preview').problems[0], /logpush/);
  const own = good();
  own.env.preview.r2_buckets = [{ binding: 'PHOTOS' }];
  own.env.preview.queues = { producers: [], consumers: [] };
  const { problems } = inspect(own, 'preview');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /r2_buckets/);
  assert.deepEqual(inspect({ ...good(), r2_buckets: [{ binding: 'PHOTOS' }] }, 'preview').problems, []);
  assert.match(inspect({ ...good(), limits: { cpu_ms: 50 } }, 'preview').problems[0], /cpu_ms/);
});

test('parses comments and trailing commas without touching strings', () => {
  assert.deepEqual(parseJsonc('{ // note\n "u": "https://a.b/*x*/", /* c, */ "l": [1, 2,], "q": "a\\"//b,]", }'), { u: 'https://a.b/*x*/', l: [1, 2], q: 'a"//b,]' });
});

test('finds the deployed address', () => {
  const line = (o) => JSON.stringify(o);
  const out = [line({ type: 'wrangler-session' }), line({ type: 'deploy', version_id: 'v1', targets: ['schedule: */5 * * * *', 'https://x.y.workers.dev'] })].join('\n');
  assert.deepEqual(readDeployOutput(out), { version: 'v1', url: 'https://x.y.workers.dev' });
  assert.equal(readDeployOutput('').url, undefined);
});

test('creates the pepper once and never replaces it', () => {
  const token = 'x'.repeat(24);
  const pepper = () => 'new';
  assert.deepEqual(planSecrets(null, token, pepper).upload, { SESSION_PEPPER: 'new', SETUP_TOKEN: token });
  assert.deepEqual(planSecrets(['SESSION_PEPPER', 'SETUP_TOKEN'], undefined, pepper).upload, {});
  assert.deepEqual(planSecrets(['SESSION_PEPPER'], token, pepper).upload, { SETUP_TOKEN: token });
  // An operator's own pepper counts on the first deploy only.
  const own = 'p'.repeat(43);
  assert.equal(planSecrets(null, token, pepper, own).upload.SESSION_PEPPER, own);
  assert.deepEqual(planSecrets(['SESSION_PEPPER', 'SETUP_TOKEN'], undefined, pepper, own).upload, {});
  assert.match(planSecrets(null, token, pepper, 'short').problem, /32 characters/);
  assert.match(planSecrets(null, undefined, pepper).problem, /not set/);
  assert.match(planSecrets(null, 'short', pepper).problem, /20 characters/);
});

test('treats only a missing Worker as new, never an access error', () => {
  assert.deepEqual(readSecretList({ status: 0, stdout: 'note\n[{"name": "A", "type": "secret_text"}]', stderr: '' }), ['A']);
  assert.equal(readSecretList({ status: 1, stdout: '', stderr: 'Worker does not exist [code: 10007]' }), null);
  assert.throws(() => readSecretList({ status: 1, stdout: '', stderr: 'Authentication error [code: 10000]' }));
});
