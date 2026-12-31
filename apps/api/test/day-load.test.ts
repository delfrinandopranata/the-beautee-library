import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Db } from '../src/core/db.ts';
import { runScheduled } from '../src/core/jobs.ts';
import { routes } from '../src/core/router.ts';
import { DAILY_LIMITS, STORAGE_LIMIT } from '../src/core/usage.ts';
import { type Booked, begin, finish, ok, openDay } from './care-helpers.ts';
import { cart, issue, openDrawer, payWith, url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, Client, day, guest, now, pick, type World, world } from './helpers.ts';
import { DAYS, PER_DAY, pastWork } from './history.ts';

/**
 * TBL-094. The free plan counts every row a query looks at, so a screen that reads all past work gets
 * dearer each day until the allowance is gone by noon. These tests run against ten months of history.
 */
let w: World;
const total = { requests: 0, read: 0, written: 0 };
let size = 0;

interface Cost {
  requests: number;
  read: number;
  written: number;
}
/** What the database and the Worker had to do while `run` was busy. */
async function cost<T>(run: () => Promise<T>): Promise<Cost & { result: T }> {
  const was = { ...total };
  const result = await run();
  return { requests: total.requests - was.requests, read: total.read - was.read, written: total.written - was.written, result };
}
const times = (c: Cost, n: number): Cost => ({ requests: c.requests * n, read: c.read * n, written: c.written * n });
const add = (list: Cost[]): Cost =>
  list.reduce((a, c) => ({ requests: a.requests + c.requests, read: a.read + c.read, written: a.written + c.written }), { requests: 0, read: 0, written: 0 });

beforeAll(async () => {
  openDay();
  // Late in the month, when figures of the month so far read the most. On its first days there would be nothing to add up.
  let ahead = 1;
  while (!day(ahead).endsWith('-28')) ahead++;
  vi.setSystemTime(at(ahead, '08:30') * 1000);
  w = await world();
  await pastWork(w);
  const db = Db.prototype as unknown as { track(meta: D1Meta): void };
  const track = db.track;
  db.track = function (meta) {
    total.read += meta.rows_read ?? 0;
    total.written += meta.rows_written ?? 0;
    size = meta.size_after ?? size;
    return track.call(this, meta);
  };
  const raw = Client.prototype.raw;
  Client.prototype.raw = function (...args) {
    total.requests++;
    return raw.apply(this, args);
  };
}, 60_000);

/** Reports over a period and searches through all clients. People open these now and then. Nothing polls them for a long period. */
const HEAVY: Record<string, number> = {
  '/v1/branches/:branchId/ledger': 45_000,
  '/v1/branches/:branchId/reports/margin': 60_000,
  '/v1/branches/:branchId/reports/retention': 45_000,
  '/v1/branches/:branchId/reports/overview': 25_000,
  '/v1/branches/:branchId/reports/months': 30_000,
  '/v1/reports/outlets': 3_000,
  '/v1/branches/:branchId/payouts': 30_000,
  '/v1/branches/:branchId/duplicates': 30_000,
  '/v1/branches/:branchId/reports/capacity': 30_000,
  '/v1/branches/:branchId/reports/durations': 8_000,
  '/v1/branches/:branchId/reports/waits': 8_000,
  '/v1/branches/:branchId/reports/together': 8_000,
  '/v1/branches/:branchId/privacy/access-log': 15_000,
  '/v1/branches/:branchId/ledger.csv': 15_000,
  '/v1/privacy/retention': 10_000,
  '/v1/ops': 4_000,
};
const EVERYDAY = 1000;

describe('TBL-094 load', () => {
  it('every screen stays inside its read budget with ten months of history', async () => {
    // The month is only added up when there is a target.
    ok(await w.owner.put(url(w, 'sales-target'), { amount: 500_000_000 }));
    const over: string[] = [];
    let answered = 0;
    for (const r of routes.filter((x) => x.method === 'get')) {
      const path = r.path.replace(':branchId', w.branch).replace(':date', day(0)).replace(':slug', 'kemang');
      // Details of one record look up that record. The lists below are what grows.
      if (path.includes(':')) continue;
      const ask = (query: string) => cost(() => w.owner.get(`${path}${query}`));
      let c = await ask('');
      if (c.result.status === 422) c = await ask(path.endsWith('/calendar') ? `?from=${at(0, '00:00')}&to=${at(1, '00:00')}` : `?from=${day(-30)}&to=${day(0)}`);
      expect(c.result.status, r.path).toBeLessThan(500);
      if (c.result.status === 200) answered++;
      if (c.read > (HEAVY[r.path] ?? EVERYDAY)) over.push(`${r.path} read ${c.read}`);
    }
    // The owner has no visits of their own, so this one is asked by who does.
    const own = await cost(() => w.rani.get(url(w, 'my-month')));
    expect(ok(own.result).before.visits).toBeGreaterThan(50);
    expect(own.read).toBeLessThan(9000);
    expect(over).toEqual([]);
    expect(answered).toBeGreaterThan(60);
  }, 60_000);

  it('a busy day of 80 visits stays under the 70% where the operating plan asks for a closer look', async () => {
    const b = (path: string) => url(w, path);
    const poll = async (c: Client, path: string) => {
      const r = await cost(() => c.get(path));
      expect(r.result.status, path).toBe(200);
      return r;
    };
    const visits: Cost[] = [];
    const pending: { v: Booked; worker: Client; start: number; booking: Cost }[] = [];
    // Six guests from first look to paid bill, half of them online and half by phone.
    for (const [i, time] of ['09:00', '10:30', '12:00'].entries())
      for (const [j, staffId] of [w.staff.rani, w.staff.mira].entries()) {
        const worker = j ? w.mira : w.rani;
        const c = await cost(async () => {
          const g = await guest();
          const start = at(0, time);
          if (now() > start) throw new Error('The day runs forward only');
          const online = (i + j) % 2 === 0;
          const selections = [pick(w.service.cut, staffId)];
          const made = ok(await (online && start - now() > 7200 ? bookOnline(w, g, start, selections) : bookDesk(w, start, selections)));
          return { id: made.visitId, code: made.code, client: g, care: b(`care/visits/${made.visitId}`), own: '' } satisfies Booked;
        });
        const v = c.result;
        pending.push({ v, worker, start: at(0, time), booking: c });
      }
    await openDrawer(w);
    const paid = async (v: Booked, worker: Client, ref: string) => {
      await finish(worker, v);
      const s = ok(await w.desk.post(b('sales'), { visitId: v.id }));
      const d = ok(await w.desk.put(b(`sales/${s.id}/cart`), { ...cart(), version: ok(await w.desk.get(b(`sales/${s.id}`))).version }));
      await issue(w, d);
      await payWith(w, d.id, 'qris', ref);
    };
    for (let i = 0; i < pending.length; i += 2) {
      const pair = pending.slice(i, i + 2);
      vi.setSystemTime((pair[0]?.start ?? 0) * 1000);
      const starts = [];
      for (const p of pair) starts.push(await cost(() => begin(w, p.worker, p.v)));
      vi.setSystemTime(((pair[0]?.start ?? 0) + 3300) * 1000);
      for (const [j, p] of pair.entries()) {
        const end = await cost(() => paid(p.v, p.worker, `Q-${i}-${j}`));
        const clean = await cost(async () => {
          for (const r of ok(await p.worker.get(b('resets'))).open) ok(await p.worker.post(b(`resets/${r.id}`), { done: r.tasks.map((t: { id: string }) => t.id) }));
        });
        visits.push(add([p.booking, starts[j] as Cost, end, clean]));
      }
    }
    // One round in which every job has its turn: first with the events of these six visits, then with nothing to do.
    const round = () =>
      cost(async () => {
        for (let i = 0; i < 10; i++) await runScheduled(env, { waitUntil: () => {} }, now() + i * 300);
      });
    const events = await round();
    const idle = await round();

    // What the screens ask for while they are open, at the pace set in apps/web. Today has only the six visits above,
    // so screens that list a day are measured on yesterday, which had 40, and count twice where they list the whole outlet.
    const hours = 10;
    const every = (seconds: number) => (hours * 3600) / seconds;
    const bell = async (c: Client) => [times(await poll(c, '/v1/me/notices?limit=30'), every(120)), times(await poll(c, b('handoffs/count')), every(120))];
    const floor = add([
      times(await poll(w.desk, b('tasks')), every(300)),
      times(await poll(w.desk, `${b('calendar')}?from=${at(-1, '00:00')}&to=${at(0, '00:00')}`), 2 * every(60)),
      times(await poll(w.desk, b('interventions')), every(120)),
      ...(await bell(w.desk)),
    ]);
    const queue = add([times(await poll(w.desk, b('arrivals')), every(60)), times(await poll(w.desk, b('queue')), every(45)), ...(await bell(w.desk))]);
    const till = add([times(await poll(w.desk, b('till')), every(60)), ...(await bell(w.desk))]);
    const phone = add([
      times(await poll(w.rani, b(`my-day?date=${day(-1)}`)), every(60)),
      times(await poll(w.rani, '/v1/me/notices?limit=30'), every(120)),
      times(await poll(w.rani, b('tasks')), every(300)),
    ]);
    const owner = add([
      times(await poll(w.owner, `${b('reports/overview')}?from=${day(-1)}&to=${day(-1)}`), 2 * every(300)),
      times(await poll(w.owner, b('reports/attention')), every(120)),
      // Adds up the whole month, so it is asked for once an hour at most.
      times(await poll(w.owner, b('sales-target')), hours),
      times(await poll(w.owner, b('board')), every(300)),
      times(await poll(w.owner, b('tasks')), every(300)),
      ...(await bell(w.owner)),
    ]);
    const g = await guest();
    const look = add([await cost(() => g.get('/v1/session')), await cost(() => g.get('/v1/catalog'))]);
    const search = await cost(() => g.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(1) }));
    const average = times(add(visits), 1 / visits.length);
    const month = `?from=${day(-30)}&to=${day(0)}`;
    const reports: Cost[] = [];
    for (const path of ['ledger', 'reports/margin', 'reports/retention', 'reports/capacity', 'reports/overview', 'payouts', 'duplicates'])
      reports.push(await cost(() => w.owner.get(`${b(path)}${month}`)));

    const parts: Record<string, Cost> = {
      '80 visits, booked to paid': times(average, 80),
      '300 people browsing, 5 searches each': add([times(look, 300), times(search, 1500)]),
      'Calendar at the desk': floor,
      'Queue at the desk': queue,
      'Two tills': times(till, 2),
      '4 phones on My day, 20 visits each': times(phone, 4),
      'Overview of the owner': owner,
      'Every long report, twice': times(add(reports), 2),
      'Events of 80 visits': times({ ...add([events, times(idle, -1)]), requests: 0 }, 80 / visits.length),
      'Schedule, 288 runs': times({ ...idle, requests: 10 }, 28.8),
    };
    const sum = add(Object.values(parts));
    const share = 0.8;
    const used = {
      requests: sum.requests / (DAILY_LIMITS.requests * share),
      read: sum.read / (DAILY_LIMITS.d1_read * share),
      written: sum.written / (DAILY_LIMITS.d1_written * share),
    };
    const line = (name: string, c: Cost) => `${name} | ${Math.round(c.requests)} | ${Math.round(c.read)} | ${Math.round(c.written)}`;
    const yearly = (size / (DAYS * PER_DAY)) * 80 * 365;
    console.log(
      [
        'Part | Requests | Rows read | Rows written',
        ...Object.entries(parts).map(([k, c]) => line(k, c)),
        line('Total', sum),
        `Share of production's part | ${Object.values(used)
          .map((x) => `${(x * 100).toFixed(1)}%`)
          .join(' | ')}`,
        `One visit | ${line('', average)}`,
        `Storage: ${(size / 1e6).toFixed(1)} MB for ${DAYS * PER_DAY} visits, ${(yearly / 1e6).toFixed(0)} MB a year at 80 a day`,
      ].join('\n'),
    );
    for (const [limit, x] of Object.entries(used)) expect(x, limit).toBeLessThan(0.7);
    expect(size).toBeLessThan(STORAGE_LIMIT * 0.5);
  }, 60_000);

  it('a large team does not make a page dearer than the people it shows', async () => {
    const people = 40;
    const seq = (n: number) => `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < ${n})`;
    const services = Object.values(w.service)
      .map((x) => `SELECT '${x}' AS id`)
      .join(' UNION ');
    for (const q of [
      `INSERT INTO resources (id, kind, name) ${seq(people)} SELECT 'stf_l' || n, 'person', 'Rekan ' || n FROM s`,
      `INSERT INTO staff (id, name, slug, profile_state) ${seq(people)} SELECT 'stf_l' || n, 'Rekan ' || n, 'rekan-' || n, 'published' FROM s`,
      `INSERT INTO assignments (branch_id, resource_id) ${seq(people)} SELECT '${w.branch}', 'stf_l' || n FROM s`,
      `INSERT INTO staff_skills (id, staff_id, service_id, branch_id, valid_from, verified_by) ${seq(people)} SELECT 'skl_l' || n || v.id, 'stf_l' || n, v.id, '${w.branch}', '2020-01-01', 'x' FROM s JOIN (${services}) v`,
      `INSERT INTO roster_rules (id, branch_id, staff_id, weekday, kind, starts, ends, valid_from) ${seq(people * 7)} SELECT 'rul_l' || n, '${w.branch}', 'stf_l' || ((n - 1) / 7 + 1), n % 7, 'work', 540, 1080, '2020-01-01' FROM s`,
    ])
      await env.DB.prepare(q).run();
    const over: string[] = [];
    // A few rows for each of the people: who they are, their services and their days. Never everyone's for each of them.
    for (const [path, most] of [
      ['desk/services', 500],
      ['launch', 2_500],
    ] as const) {
      const c = await cost(() => w.owner.get(url(w, path)));
      expect(c.result.status, path).toBe(200);
      if (c.read > most) over.push(`${path} read ${c.read}`);
    }
    const g = await guest();
    const c = await cost(() => g.get('/v1/catalog'));
    if (c.read > 1_000) over.push(`catalog read ${c.read}`);
    expect(over).toEqual([]);
  }, 60_000);
});
