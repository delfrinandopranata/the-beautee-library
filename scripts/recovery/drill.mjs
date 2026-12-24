// Recovery drill on this computer: build a salon through the API, export its database, restore the export into
// a new database and prove that nothing is missing. It cannot reach Cloudflare.
//   node scripts/recovery/drill.mjs [--port 8791] [--out docs/delivery/evidence/recovery-drill.json]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { localDatabase, openState, options, root, serve, wrangler } from '../local/server.mjs';
import { verify } from './verify.mjs';

const seconds = (from) => Math.round((performance.now() - from) / 100) / 10;

/** Everything a restore could lose: finished, running, coming and held visits, permissions, a deposit and the books. */
async function salonDay(work, base) {
  process.env.E2E_PORT = new URL(base).port;
  process.env.E2E_STATE = work;
  const { buildSalon } = await import('../../tests/e2e/salon.ts');
  await buildSalon(base, resolve(work, 'auth'));
  const care = await import('../../tests/e2e/care-scene.ts');
  const money = await import('../../tests/e2e/finance-scene.ts');
  const desk = await care.person('desk');
  await money.ensureDrawer();

  const finished = await care.colleague('Orang Latihan Satu');
  const done = await care.bookVisit('cut', finished.staffId, 'Klien Latihan Satu');
  await care.startVisit(finished.api, done);
  await care.finishVisit(finished.api, done);
  const { sale } = await openSale(desk, money.outlet(), done.id);
  await money.pay(sale.id, 'cash');
  const comb = await money.bill([money.product(await money.retail('Sisir latihan', 45_000), 2)]);
  await money.pay(comb.id, 'qris');

  const running = await care.colleague('Orang Latihan Dua');
  await care.startVisit(running.api, await care.bookVisit('manicure', running.staffId, 'Klien Latihan Dua'));
  await care.bookVisit('cut', running.staffId, 'Klien Latihan Tiga', 1440);

  const paid = await money.heldBooking('Klien Latihan Empat', 3);
  const page = await desk.get(`${money.outlet()}/visits/${paid.id}/client-care`);
  for (const [i, c] of page.consents.entries())
    await desk.post(`${money.outlet()}/visits/${paid.id}/client-care/consents`, { purpose: c.purpose, granted: i % 2 === 0, document: c.document });
  await desk.post(`${money.outlet()}/deposits/verify`, { visitId: paid.id, channel: 'transfer', amount: paid.deposit, reference: 'LATIHAN-0001', seenInMerchantRecord: true });
  await money.heldBooking('Klien Latihan Lima', 4);
  return { visit: paid.id, code: paid.code, deposit: paid.deposit };
}
/** The bill of a finished visit, issued exactly as the till proposes it. */
async function openSale(desk, outlet, visitId) {
  const { id } = await desk.post(`${outlet}/sales`, { visitId });
  const s = await desk.get(`${outlet}/sales/${id}`);
  await desk.post(`${outlet}/sales/${id}/issue`, { version: s.version, total: s.totals.total });
  return { sale: { id } };
}

/** The restored app has to work, not only hold the rows. */
async function tryRestored(seen) {
  const { person, outlet } = await import('../../tests/e2e/care-scene.ts');
  const { salon } = await import('../../tests/e2e/env.ts');
  const desk = await person('desk');
  const v = await desk.get(`${outlet()}/visits/${seen.visit}`);
  const deposits = await desk.get(`${outlet()}/deposits`);
  const clash = await desk
    .post(`${outlet()}/visits`, {
      selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: v.items[0].staffId }],
      start: v.starts,
      contact: { name: 'Klien Bentrok', phone: '+62 812 0000 0000', email: '', preference: 'whatsapp' },
      source: 'reception',
      termsExplained: true,
    })
    .then(
      () => false,
      (e) => / answered 409 /.test(e.message),
    );
  return {
    signedIn: true,
    visitFound: v.code === seen.code && v.state === 'confirmed',
    depositStillCounts: v.deposit?.verified === seen.deposit,
    waitingDepositListed: deposits.awaiting.length === 1,
    clashRefused: clash,
  };
}

export async function drill({ port = '8791', out }) {
  const work = mkdtempSync(resolve(tmpdir(), 'tbl-drill-'));
  const database = localDatabase();
  let server;
  try {
    const source = resolve(work, 'source');
    const sourceState = resolve(source, '.wrangler/state');
    mkdirSync(sourceState, { recursive: true });
    // The export command has no option for the state folder, so it gets a configuration that lives next to it.
    writeFileSync(
      resolve(source, 'wrangler.jsonc'),
      JSON.stringify({ name: 'drill', compatibility_date: database.compatibility_date, d1_databases: [{ ...database, compatibility_date: undefined }] }),
    );
    console.log('Building a salon through the API.');
    server = await serve({ port, state: sourceState });
    const seen = await salonDay(work, server.base);
    await server.stop();

    console.log('Exporting its database.');
    const startedAt = new Date();
    let t = performance.now();
    const file = resolve(work, 'export.sql');
    wrangler(['d1', 'export', database.binding, '--local', '--config', resolve(source, 'wrangler.jsonc'), '--output', file]);
    const exportSeconds = seconds(t);

    console.log('Restoring into a new, separate database.');
    const recovery = performance.now();
    t = performance.now();
    const restoredState = resolve(work, 'restored');
    wrangler(['d1', 'execute', database.binding, '--local', '--persist-to', restoredState, '--file', file]);
    const restoreSeconds = seconds(t);

    console.log('Comparing.');
    t = performance.now();
    const [a, b] = [openState(sourceState), openState(restoredState)];
    const dir = resolve(restoredState, 'v3/d1/miniflare-D1DatabaseObject');
    const name = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
    // Recent writes may still be in the file next to the database, so both are copied.
    for (const end of ['', '-wal']) if (existsSync(resolve(dir, name + end))) copyFileSync(resolve(dir, name + end), resolve(work, `scratch.sqlite${end}`));
    const scratch = new DatabaseSync(resolve(work, 'scratch.sqlite'));
    const result = verify(a, b, scratch);
    for (const db of [a, b, scratch]) db.close();
    const compareSeconds = seconds(t);

    console.log('Starting the app on the restored database.');
    t = performance.now();
    server = await serve({ port, state: restoredState });
    const app = await tryRestored(seen);
    await server.stop();
    const appSeconds = seconds(t);

    const passed = Object.values(result.checks).every(Boolean) && result.different.length === 0 && Object.values(app).every(Boolean);
    const evidence = {
      kind: 'Local recovery drill with generated test data. Not a restore of a deployed database.',
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      passed,
      elapsedSeconds: { export: exportSeconds, restore: restoreSeconds, compare: compareSeconds, startAndTryApp: appSeconds, recoveryTotal: seconds(recovery) },
      exportBytes: statSync(file).size,
      ...result,
      app,
    };
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, `${JSON.stringify(evidence, null, 2)}\n`);
    }
    return evidence;
  } catch (e) {
    if (server) console.error(server.log().split('\n').slice(-20).join('\n'));
    throw e;
  } finally {
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { port, out = 'docs/delivery/evidence/recovery-drill.json' } = options(process.argv.slice(2), ['port', 'out']);
    const e = await drill({ port, out: resolve(root, out) });
    for (const [name, ok] of Object.entries({ ...e.checks, ...e.app })) console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}`);
    console.log(`${e.passed ? 'Passed' : 'FAILED'}. Recovery took ${e.elapsedSeconds.recoveryTotal} seconds for ${e.rows} rows. Result: ${out}`);
    process.exitCode = e.passed ? 0 : 1;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
