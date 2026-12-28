// Time the code of the busiest routes, without the database and without a Cloudflare account.
// "First" is the first request of a new process, "usual" the median once the code is warm. A Worker on the
// free plan is often cold, so both matter. Numbers are only comparable on the same machine.
import { spawnSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cli, WRONG_USE } from '../cli.mjs';
import { bundle, median } from './bundle.mjs';
import { openDatabase } from './d1.mjs';

const BASE = 'http://localhost:1';
// The bucket only has to exist for the photo switch. No route here reads it.
const env = (DB) => ({ DB, PHOTOS: {}, ENVIRONMENT: 'local', RELEASE: 'perf', SESSION_PEPPER: 'perf-pepper-perf-pepper-perf-pepper', SETUP_TOKEN: 'perf-setup-token-000000' });
const exec = { waitUntil: (p) => p, passThroughOnException() {} };
const day = (n) => new Date(Date.now() + (7 * 3600 + n * 86400) * 1000).toISOString().slice(0, 10);
const at = (n, clock) => Date.parse(`${day(n)}T${clock}:00+07:00`) / 1000;

async function load(file, database, fresh) {
  // The Workers runtime has this comparison built in.
  webcrypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
  const db = openDatabase(database, { fresh });
  const { default: worker } = await import(pathToFileURL(file).href);
  return { db, fetch: (request) => worker.fetch(request, env(db.binding), exec) };
}

/** Node loads its own fetch and crypto code on first use. Workers have both built in, so that is not measured. */
async function warmNode(db) {
  const { subtle } = webcrypto;
  const bytes = new TextEncoder().encode('x');
  const key = await subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  await Promise.all([subtle.digest('SHA-256', bytes), subtle.sign('HMAC', key, bytes)]);
  const r = new Request(BASE, { method: 'POST', headers: { Cookie: 'a=b', 'Content-Type': 'application/json' }, body: '{}' });
  await r.text();
  await new Response('{}', { headers: new Headers({ 'Set-Cookie': 'a=b' }) }).text();
  new URL(r.url);
  await db.binding.batch([db.binding.prepare('SELECT 1')]);
}

/** The same test salon as the browser tests, with a day of visits, in one SQLite file. */
async function prepare(file, out) {
  const { db, fetch } = await load(file, resolve(out, 'salon.sqlite'), true);
  globalThis.fetch = (url, init) => fetch(new Request(url, init));
  process.env.SETUP_TOKEN = env(null).SETUP_TOKEN;
  const { buildSalon, Visitor } = await import('../../tests/e2e/salon.ts');
  const salon = await buildSalon(BASE, resolve(out, 'auth'));
  const person = async (role) => {
    const v = new Visitor(BASE);
    for (const c of JSON.parse(readFileSync(resolve(out, 'auth', `${role}.json`), 'utf8')).cookies) v.cookies.set(c.name, c.value);
    return v.open();
  };
  const desk = await person('desk');
  const visits = [];
  const book = (service, staff, start, i) =>
    desk.post(`/v1/branches/${salon.branch}/visits`, {
      selections: [{ serviceId: salon.service[service], optionIds: [], staffId: salon.staff[staff] }],
      start,
      contact: { name: `Klien ${i + 1}`, phone: `+62 812 0000 ${String(1000 + i)}`, email: '', preference: 'whatsapp' },
      source: 'reception',
      termsExplained: true,
    });
  for (let i = 0; i < 24; i++) {
    const service = i % 3 === 2 ? 'manicure' : 'cut';
    const staff = ['rani', 'mira', 'sinta'][i % 3];
    visits.push(await book(service, staff, at(3, `${String(8 + Math.floor(i / 3) * 2).padStart(2, '0')}:00`), i));
  }
  const soon = await book('cut', 'rani', (Math.floor(Date.now() / 900_000) + 2) * 900, 24);
  await desk.post(`/v1/branches/${salon.branch}/visits/${soon.visitId}/arrive`, { verified: 'known' });
  const sale = await desk.post(`/v1/branches/${salon.branch}/sales`, { visitId: soon.visitId });
  const { sale: draft } = { sale: await desk.get(`/v1/branches/${salon.branch}/sales/${sale.id}`) };
  const guest = await new Visitor(BASE).open();
  const cookies = async (v) => ({ cookie: [...v.cookies].map(([k, x]) => `${k}=${x}`).join('; '), csrf: v.csrf });
  const who = { guest: await cookies(guest), desk: await cookies(desk), rani: await cookies(await person('practitioner')), owner: await cookies(await person('owner')) };
  writeFileSync(resolve(out, 'scene.json'), JSON.stringify({ salon, visits, sale: { id: sale.id, version: draft.version }, who }));
  db.close();
}

/** What a working day asks for most. */
function routesOf({ salon, visits, sale }) {
  const b = `/v1/branches/${salon.branch}`;
  const selections = [{ serviceId: salon.service.cut, optionIds: [], staffId: null }];
  return [
    ['session, guest', 'guest', 'GET', '/v1/session'],
    ['session, team', 'desk', 'GET', '/v1/session'],
    ['catalog', 'guest', 'GET', `/v1/catalog?branch=kemang`],
    ['availability', 'guest', 'POST', '/v1/availability', { branchId: salon.branch, selections, date: day(3) }],
    [
      'desk booking',
      'desk',
      'POST',
      `${b}/visits`,
      (n) => ({
        selections: [{ serviceId: salon.service.brows, optionIds: [], staffId: salon.staff.sinta }],
        start: at(5, '00:00') + n * 1800,
        contact: { name: 'Klien', phone: `+62 813 0000 ${String(1000 + n)}`, email: '', preference: 'whatsapp' },
        source: 'reception',
        termsExplained: true,
      }),
    ],
    ['calendar', 'desk', 'GET', `${b}/calendar?from=${at(3, '00:00')}&to=${at(4, '00:00')}`],
    ['visit', 'desk', 'GET', `${b}/visits/${visits[0]?.visitId}`],
    ['checkout', 'desk', 'PUT', `${b}/sales/${sale.id}/cart`, (n) => ({ clientId: null, lines: [], discounts: [], version: sale.version + n })],
    ['till', 'desk', 'GET', `${b}/till`],
    ['queue', 'desk', 'GET', `${b}/queue`],
    ['practitioner day', 'rani', 'GET', `${b}/my-day?date=${day(3)}`],
    ['service page', 'guest', 'GET', '/s/id/kemang'],
  ];
}

async function measure(file, out, name, ...more) {
  const scene = JSON.parse(readFileSync(resolve(out, 'scene.json'), 'utf8'));
  const [, who, method, path, body] = routesOf(scene).find((r) => r[0] === name);
  const own = resolve(out, `run-${process.pid}.sqlite`);
  copyFileSync(resolve(out, 'salon.sqlite'), own);
  const { db, fetch } = await load(file, own, false);
  const request = (n) =>
    new Request(`${BASE}${path}`, {
      method,
      headers: {
        Origin: BASE,
        Cookie: scene.who[who].cookie,
        'X-CSRF-Token': scene.who[who].csrf,
        'CF-Connecting-IP': `10.1.${n >> 8}.${n & 255}`,
        ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'Idempotency-Key': `perf-${n}-00000000` }),
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(typeof body === 'function' ? body(n) : body) }),
    });
  await warmNode(db);
  const times = [];
  const { Session } = await import('node:inspector/promises');
  const session = more.includes('--profile') ? new Session() : null;
  const cold = more.includes('--first');
  const rounds = cold ? 1 : name === 'desk booking' ? 40 : 200;
  const from = Math.floor(rounds / 2);
  for (let n = 0; n < rounds; n++) {
    if (session && n === from) {
      session.connect();
      await session.post('Profiler.enable');
      await session.post('Profiler.setSamplingInterval', { interval: 100 });
      await session.post('Profiler.start');
    }
    const r = request(n);
    db.spent.ms = 0;
    const t = performance.now();
    const response = await fetch(r);
    await response.text();
    times.push(performance.now() - t - db.spent.ms);
    if (response.status >= 300) throw new Error(`${name} answered ${response.status}`);
  }
  const result = { first: times[0], usual: median(times.slice(from)) };
  if (session) {
    const { profile } = await session.post('Profiler.stop');
    const label = new Map(profile.nodes.map((n) => [n.id, `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').at(-1)}:${n.callFrame.lineNumber + 1}`]));
    const sum = new Map();
    for (const [i, id] of profile.samples.entries()) sum.set(label.get(id), (sum.get(label.get(id)) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000 / (rounds - from));
    result.top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 25);
  }
  db.close();
  rmSync(own);
  console.log(JSON.stringify(result));
}

const mode = process.argv[2];
if (mode === '--prepare') await prepare(process.argv[3], process.argv[4]);
else if (mode === '--measure') await measure(...process.argv.slice(3));
else {
  const { values } = cli({
    command: 'node scripts/perf/routes.mjs',
    about: 'Time the code of the busiest routes, without the database.',
    options: {
      bundle: { type: 'string', value: 'file.js', about: 'Time this bundle and build none' },
      profile: { type: 'string', value: 'route', about: 'List where this route spends its time' },
      first: { type: 'boolean', about: 'With --profile, look at the first request only' },
    },
    examples: ['node scripts/perf/routes.mjs', 'node scripts/perf/routes.mjs --profile calendar --first'],
    docs: 'docs/explanation/CAPACITY.md',
  });
  const file = values.bundle ? resolve(values.bundle) : bundle();
  const out = mkdtempSync(resolve(tmpdir(), 'tbl-perf-'));
  const child = (...args) => {
    const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '--no-warnings', fileURLToPath(import.meta.url), ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr || r.stdout);
    return r.stdout.trim().split('\n').at(-1);
  };
  child('--prepare', file, out);
  const names = routesOf(JSON.parse(readFileSync(resolve(out, 'scene.json'), 'utf8'))).map((r) => r[0]);
  const only = values.profile;
  if (only && !names.includes(only)) {
    console.error(`Unknown route "${only}". Use ${names.join(', ')}.`);
    process.exitCode = WRONG_USE;
  } else if (only) {
    for (const [name, ms] of JSON.parse(child('--measure', file, out, only, '--profile', ...(values.first ? ['--first'] : []))).top)
      console.log(`${ms.toFixed(3).padStart(8)} ms  ${name}`);
  } else {
    console.log('Milliseconds of code per request, without the database\n\nroute                 first    usual');
    for (const name of names) {
      const runs = Array.from({ length: 5 }, () => JSON.parse(child('--measure', file, out, name)));
      console.log(
        `${name.padEnd(18)} ${median(runs.map((r) => r.first))
          .toFixed(2)
          .padStart(8)} ${median(runs.map((r) => r.usual))
          .toFixed(2)
          .padStart(8)}`,
      );
    }
  }
  rmSync(out, { recursive: true });
}
