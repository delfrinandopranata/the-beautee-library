// Replays a busy day against a Worker on this computer and compares the app's own counters with the free allowance.
// The calls per screen were recorded from the real pages in a browser. The size of the day is an assumption, see DAY.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { cli, isMain } from '../cli.mjs';
import { LOCAL_ONLY, localPort, openState, root, serve } from '../local/server.mjs';

/** One outlet, ten open hours. Change these figures once a real day has been measured. */
export const DAY = {
  catalogueViews: 400,
  availabilitySearches: 120,
  onlineBookings: 60,
  visits: 60,
  practitioners: 10,
  calendarDevices: 3,
  calendarHours: 10,
  /** How often a practitioner's phone refreshes an open visit: every 30 seconds for ten minutes. */
  refreshesPerVisit: 20,
  scheduledRuns: 288,
};
const PARALLEL = 12;
/** Less than this left on a busy day is a problem to fix, not to live with. */
const ENOUGH = 50;

/** Runs `work` for every item, a few at a time. */
async function each(items, work, parallel = PARALLEL) {
  const queue = [...items].entries();
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      for (const [i, item] of queue) await work(item, i);
    }),
  );
}
const times = (n) => Array.from({ length: n }, (_, i) => i);

/** Processor time of the Worker process and its children so far, in milliseconds. Null where /proc does not exist. */
function processor(pid) {
  try {
    const all = readdirSync('/proc')
      .filter((d) => /^\d+$/.test(d))
      .flatMap((d) => {
        try {
          const s = readFileSync(`/proc/${d}/stat`, 'utf8');
          const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
          return [{ pid: Number(d), name: s.slice(s.indexOf('(') + 1, s.lastIndexOf(')')), parent: Number(f[1]), ms: (Number(f[11]) + Number(f[12])) * 10 }];
        } catch {
          return [];
        }
      });
    const mine = new Set([pid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of all) if (mine.has(p.parent) && !mine.has(p.pid)) grew = Boolean(mine.add(p.pid));
    }
    return all.filter((p) => mine.has(p.pid) && p.name.startsWith('workerd')).reduce((n, p) => n + p.ms, 0);
  } catch {
    return null;
  }
}

export async function replay({ port = '8792' }) {
  const work = mkdtempSync(resolve(tmpdir(), 'tbl-load-'));
  process.env.E2E_PORT = String(port);
  process.env.E2E_STATE = work;
  let server;
  try {
    server = await serve({ port, state: resolve(work, 'db'), fresh: true });
    const { buildSalon, Visitor } = await import('../../tests/e2e/salon.ts');
    const { base } = server;
    const salon = await buildSalon(base, resolve(work, 'auth'));
    const care = await import('../../tests/e2e/care-scene.ts');
    const money = await import('../../tests/e2e/finance-scene.ts');
    const [owner, desk] = [await care.person('owner'), await care.person('desk')];
    const outlet = care.outlet();
    console.log('Preparing the team.');
    const team = [];
    for (const i of times(DAY.practitioners)) team.push(await care.colleague(`Orang Beban ${i + 1}`));
    await money.ensureDrawer();

    // A scheduled run writes the counters that still wait in memory. Its own cost is part of what is counted.
    let clock = Math.floor(Date.now() / 1000);
    let runs = 0;
    const tick = async (at) => {
      const r = await fetch(`${base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('*/5 * * * *')}&time=${at * 1000}`);
      if (!r.ok) throw new Error(`The scheduled run answered ${r.status}.`);
      await r.text();
      runs++;
    };
    const totals = async () => {
      await tick(Math.floor(Date.now() / 1000));
      const o = await owner.get('/v1/ops');
      // Read from the table itself, because the replayed schedule runs on into tomorrow.
      const db = openState(resolve(work, 'db'));
      const stored = new Map(
        db
          .prepare('SELECT metric, SUM(value) AS value FROM usage_daily GROUP BY metric')
          .all()
          .map((r) => [r.metric, r.value]),
      );
      db.close();
      const sum = (k) => stored.get(k) ?? 0;
      return {
        requests: sum('requests'),
        read: sum('d1_read'),
        written: sum('d1_written'),
        errors: sum('errors'),
        conflicts: sum('conflicts'),
        throttled: sum('throttled'),
        storage: o.storage,
        limits: o.limits,
      };
    };
    const phases = [];
    let last = await totals();
    const first = last;
    const phase = async (name, work_) => {
      const [t, cpu] = [performance.now(), processor(server.pid)];
      await work_();
      const now = await totals();
      const spent = processor(server.pid);
      const p = {
        name,
        requests: now.requests - last.requests,
        rowsRead: now.read - last.read,
        rowsWritten: now.written - last.written,
        seconds: Math.round((performance.now() - t) / 100) / 10,
      };
      p.localCpuMsPerRequest = cpu === null || spent === null ? null : Math.round(((spent - cpu) / Math.max(1, p.requests)) * 10) / 10;
      phases.push(p);
      last = now;
      console.log(`${name}: ${p.requests} requests, ${p.rowsRead} rows read, ${p.rowsWritten} rows written, ${p.seconds} s`);
    };
    const date = (days) => new Date(Date.now() + 7 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);

    await phase('Catalogue views', () =>
      each(times(DAY.catalogueViews), async () => {
        const guest = await new Visitor(base).open();
        await Promise.all([guest.get('/v1/catalog'), guest.get('/v1/reviews?branch=kemang&limit=6')]);
      }),
    );
    const search = (guest, i) =>
      guest.post('/v1/availability', {
        branchId: salon.branch,
        selections: [{ serviceId: i % 2 ? salon.service.cut : salon.service.brows, optionIds: [], staffId: null }],
        date: date(1 + (i % 6)),
      });
    await phase('Searches without a booking', () => each(times(DAY.availabilitySearches - DAY.onlineBookings), async (_, i) => search(await new Visitor(base).open(), i)));
    await phase('Searches with an online booking', () =>
      each(
        times(DAY.onlineBookings),
        async (_, i) => {
          const guest = await new Visitor(base).open();
          const { quote, slots } = await search(guest, i);
          const slot = slots[(i * 7) % slots.length];
          const { holdId } = await guest.post('/v1/holds', { branchId: salon.branch, quoteId: quote.id, offerId: slot.offerId });
          await guest.post('/v1/bookings', {
            holdId,
            contact: { name: `Klien Beban ${i + 1}`, phone: `+62 815 ${String(10_000_000 + i)}`, email: '', preference: 'whatsapp' },
            policyId: quote.policyId,
            acceptTotal: quote.total,
          });
        },
        1,
      ),
    );

    const today = [];
    await phase('Visits booked at the desk', () =>
      each(
        times(DAY.visits),
        async (_, i) => {
          const who = team[i % team.length];
          const v = await care.bookVisit('brows', who.staffId, `Tamu Beban ${i + 1}`, 30 * Math.floor(i / team.length));
          today.push({ v, who });
        },
        1,
      ),
    );
    const from = Date.parse(`${date(0)}T00:00:00+07:00`) / 1000;
    const calendar = () => desk.get(`${outlet}/calendar?from=${from}&to=${from + 86400}`);
    await phase('Calendar screens', () =>
      each(times((DAY.calendarDevices * DAY.calendarHours * 60) / 2), async () => {
        // Two minutes of one open calendar.
        await calendar();
        await Promise.all([calendar(), desk.get('/v1/me/notices?limit=30'), desk.get(`${outlet}/handoffs/count`), desk.get(`${outlet}/interventions`)]);
      }),
    );
    await phase('Treatments', () =>
      each(team, async (who) => {
        for (const { v } of today.filter((x) => x.who === who)) {
          await care.startVisit(who.api, v);
          for (const _ of times(DAY.refreshesPerVisit)) await care.work(who.api, v);
          await care.finishVisit(who.api, v);
        }
      }),
    );
    await phase('Checkouts', () =>
      each(
        today,
        async ({ v }, i) => {
          await desk.get(`${outlet}/till`);
          const { id } = await desk.post(`${outlet}/sales`, { visitId: v.id });
          const s = await desk.get(`${outlet}/sales/${id}`);
          await desk.post(`${outlet}/sales/${id}/issue`, { version: s.version, total: s.totals.total });
          await money.pay(id, i % 2 ? 'cash' : 'qris');
          await desk.get(`${outlet}/sales/${id}`);
        },
        1,
      ),
    );
    await phase('Scheduled runs', async () => {
      for (const _ of times(DAY.scheduledRuns - runs)) {
        clock += 300;
        await tick(clock);
      }
    });

    const end = last;
    const checks = {
      visitsCompleted: (await calendar()).visits.filter((v) => v.state === 'completed').length,
      gaps: (await owner.get('/v1/ops')).gaps,
      failedTasks: (await owner.get('/v1/ops')).failed.length,
      tasksWaiting: (await owner.get('/v1/ops')).queue.n,
    };
    const used = { requests: end.requests - first.requests, read: end.read - first.read, written: end.written - first.written };
    const line = (n, limit) => ({
      used: n,
      limit,
      usedPercent: Math.round((n / limit) * 1000) / 10,
      headroomPercent: Math.round((1 - n / limit) * 1000) / 10,
      daysLikeThisInOneDay: Math.floor(limit / n),
    });
    const growth = end.storage - first.storage;
    return {
      kind: 'Local replay of an assumed busy day with generated test data. Counters are the app’s own.',
      at: new Date().toISOString(),
      day: DAY,
      phases,
      headroom: { requests: line(used.requests, end.limits.requests), rowsRead: line(used.read, end.limits.read), rowsWritten: line(used.written, end.limits.written) },
      storage: { limit: end.limits.storage, after: end.storage, grewBy: growth, busyDaysUntilFull: growth > 0 ? Math.floor((end.limits.storage - end.storage) / growth) : null },
      scheduledRuns: runs,
      errors: end.errors - first.errors,
      conflicts: end.conflicts - first.conflicts,
      throttled: end.throttled - first.throttled,
      checks,
    };
  } catch (e) {
    if (server) console.error(server.log().split('\n').slice(-15).join('\n'));
    throw e;
  } finally {
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  const { values } = cli({
    command: 'node scripts/load/busy-day.mjs',
    about: "Replay a busy day on this computer and compare the app's own counters with Cloudflare's free allowance.",
    options: {
      port: { type: 'string', value: 'number', about: 'Port for the Worker' },
      out: { type: 'string', value: 'file', about: 'Where the result goes (default docs/delivery/evidence/busy-day.json)' },
    },
    examples: ['node scripts/load/busy-day.mjs --out /tmp/busy-day.json'],
    docs: 'docs/explanation/CAPACITY.md',
    refusal: LOCAL_ONLY,
  });
  try {
    const { out = 'docs/delivery/evidence/busy-day.json' } = values;
    const port = localPort(values.port);
    // Every visit has to start before midnight at the outlet, because a client can only arrive on the day itself.
    const hour = new Date(Date.now() + 7 * 3600_000).getUTCHours();
    if (hour >= 20) throw new Error('Run this before 20:00 Jakarta time, so that all visits fit into the same day.');
    const r = await replay({ port });
    mkdirSync(dirname(resolve(root, out)), { recursive: true });
    writeFileSync(resolve(root, out), `${JSON.stringify(r, null, 2)}\n`);
    for (const [name, h] of Object.entries(r.headroom)) console.log(`${name}: ${h.used} of ${h.limit}, ${h.headroomPercent}% left`);
    const fine =
      r.errors === 0 &&
      r.throttled === 0 &&
      r.checks.visitsCompleted === DAY.visits &&
      r.checks.failedTasks === 0 &&
      Object.values(r.checks.gaps).every((n) => n === 0) &&
      Object.values(r.headroom).every((h) => h.headroomPercent >= ENOUGH);
    console.log(fine ? `Every visit was completed and paid, the books match and at least ${ENOUGH}% of every allowance is left. Result: ${out}` : 'FAILED: see the result.');
    process.exitCode = fine ? 0 : 1;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
