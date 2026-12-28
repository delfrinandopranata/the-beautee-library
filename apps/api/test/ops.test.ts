import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { version } from '../../../package.json';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { dispatch, every, MAX_ATTEMPTS, onEvent, runScheduled } from '../src/core/jobs.ts';
import { DAILY_LIMITS, DEFER_AT } from '../src/core/usage.ts';
import { notice } from '../src/modules/notices.ts';
import { openDay, pass } from './care-helpers.ts';
import { ok, url } from './finance-helpers.ts';
import { at, bookOnline, guest, key, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let broken = false;
beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 100_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  onEvent('test.notice', async (ctx, e) => {
    if (broken) throw new Error('Sari +62 812 0000 0000 could not be reached');
    return { write: [notice(ctx, { audience: 'staff', userId: w.manager.userId }, { kind: 'visit_confirmed', key: `test:${e.id}`, branchId: w.branch })] };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  broken = false;
});

const system = (when = now(), d1: D1Database = env.DB): Ctx => ({
  env,
  db: new Db(d1),
  actor: { kind: 'system', id: 'system', csrf: '' },
  requestId: 'job_test',
  locale: 'id',
  now: when,
  ip: '',
  req: new Request('https://internal/cron'),
  setHeader: () => {},
  defer: () => {},
});
const queue = (id: string, request: string) =>
  sql("INSERT INTO outbox (id, topic, branch_id, dedupe, due_at, request_id) VALUES (?, 'test.notice', ?, ?, ?, ?)", id, w.branch, id, now(), request);
const task = async (id: string) => (await sql('SELECT state, attempts, last_error FROM outbox WHERE id = ?', id))[0];
const sent = async (id: string) => (await sql('SELECT COUNT(*) AS n FROM notifications WHERE event_id = ?', `test:${id}`))[0].n;
/** Fail one task until it gives up. */
async function kill(id: string, request: string): Promise<string[]> {
  const lines: string[] = [];
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((x: unknown) => void lines.push(String(x)));
  await queue(id, request);
  broken = true;
  for (let i = 0; i < MAX_ATTEMPTS; i++) await dispatch(system(now() + i * 7200), 50);
  broken = false;
  vi.restoreAllMocks();
  return lines;
}
const ops = async () => ok(await w.owner.get('/v1/ops'));
const kinds = async () => (await ops()).warnings.map((x: any) => x.kind);

describe('TBL-009 background tasks', () => {
  it('a worker crash leaves one recoverable event, which is delivered once', async () => {
    await queue('evt_crash', 'req_crash');
    // The run takes the task, then dies before anything can be written back.
    let calls = 0;
    const dying = new Proxy(env.DB, {
      get(d1, name) {
        if (name === 'batch') {
          return () => {
            calls++;
            return Promise.reject(new Error('worker gone'));
          };
        }
        const v = Reflect.get(d1, name);
        return typeof v === 'function' ? v.bind(d1) : v;
      },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(dispatch(system(now(), dying))).rejects.toThrow('worker gone');
    expect(calls).toBeGreaterThan(0);
    expect(await task('evt_crash')).toMatchObject({ state: 'leased', attempts: 1 });
    expect(await sent('evt_crash')).toBe(0);
    // Nobody else takes it while the lease runs. Afterwards two runs at once still deliver it once.
    await dispatch(system(now() + 60), 50);
    expect(await sent('evt_crash')).toBe(0);
    await Promise.all([dispatch(system(now() + 300), 50), dispatch(system(now() + 300), 50)]);
    expect(await task('evt_crash')).toMatchObject({ state: 'sent' });
    expect(await sent('evt_crash')).toBe(1);
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE id = 'evt_crash'"))[0].n).toBe(1);
  });

  it('retrying a failed task delivers it once, also when two people press at the same time', async () => {
    await kill('evt_dead', 'req_dead');
    expect(await task('evt_dead')).toMatchObject({ state: 'dead', attempts: MAX_ATTEMPTS });
    const page = await ops();
    expect(page.failed.map((x: any) => x.id)).toContain('evt_dead');
    expect(page.warnings.map((x: any) => x.kind)).toContain('failed_tasks');
    const k = key();
    const both = await Promise.all([w.owner.post('/v1/ops/tasks/evt_dead/retry', {}, k), w.owner.post('/v1/ops/tasks/evt_dead/retry')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await dispatch(system(), 50);
    await dispatch(system(now() + 300), 50);
    expect(await task('evt_dead')).toMatchObject({ state: 'sent', last_error: null });
    expect(await sent('evt_dead')).toBe(1);
    // A task that is done cannot be started again.
    expect((await w.owner.post('/v1/ops/tasks/evt_dead/retry')).body.code).toBe('not_failed');
  });

  it('a failed task can be left alone with a reason, and is never tried again', async () => {
    await kill('evt_leave', 'req_leave');
    expect((await w.owner.post('/v1/ops/tasks/evt_leave/leave', { reason: 'because Sari said so' })).status).toBe(422);
    const k = key();
    ok(await w.owner.post('/v1/ops/tasks/evt_leave/leave', { reason: 'done_by_hand' }, k));
    expect((await w.owner.post('/v1/ops/tasks/evt_leave/leave', { reason: 'done_by_hand' }, k)).headers.get('Idempotent-Replay')).toBe('true');
    await dispatch(system(now() + 9000), 50);
    expect(await task('evt_leave')).toMatchObject({ state: 'suppressed', last_error: 'done_by_hand' });
    expect(await sent('evt_leave')).toBe(0);
    expect((await sql("SELECT detail FROM audit WHERE action = 'ops.task_leave'"))[0].detail).toBe('{"reason":"done_by_hand"}');
  });
});

describe('TBL-095 tracing a problem', () => {
  it('a failed notification is found by its request, and the log names nobody', async () => {
    const lines = await kill('evt_trace', 'req_trace');
    expect(lines).toHaveLength(MAX_ATTEMPTS);
    for (const l of lines) expect(JSON.parse(l)).toMatchObject({ requestId: 'req_trace', eventId: 'evt_trace', topic: 'test.notice' });
    expect(JSON.parse(lines.at(-1) ?? '')).toMatchObject({ event: 'event_dead' });
    expect(lines.join()).not.toMatch(/Sari|812 ?0000/);
    const found = ok(await w.owner.get('/v1/ops/requests/req_trace'));
    expect(found.tasks).toMatchObject([{ id: 'evt_trace', state: 'dead', attempts: MAX_ATTEMPTS }]);
    expect(JSON.stringify(found)).not.toMatch(/Sari|812 ?0000/);
    ok(await w.owner.post('/v1/ops/tasks/evt_trace/leave', { reason: 'not_needed' }));
  });

  it('a late payment is found by its request and waits for a decision', async () => {
    const lines: string[] = [];
    for (const level of ['info', 'warn', 'error', 'log'] as const) vi.spyOn(console, level).mockImplementation((x: unknown) => void lines.push(String(x)));
    const c = await guest();
    const b = await bookOnline(w, c, at(4, '09:00'), [pick(w.service.colour, w.staff.rani)]);
    expect(b.status).toBe(201);
    pass(24 * 60);
    await sql('UPDATE sessions SET expires_at = expires_at + 86400, seen_at = ?', now());
    expect(await kinds()).toContain('stuck_holds');
    const paid = await w.desk.post(url(w, 'deposits/verify'), { visitId: b.body.visitId, channel: 'transfer', amount: 150_000, reference: 'LATE-9', seenInMerchantRecord: true });
    expect(paid.body.outcome).toBe('review');
    const request = paid.headers.get('X-Request-Id') ?? '';
    const found = ok(await w.owner.get(`/v1/ops/requests/${request}`));
    expect(found.changes).toMatchObject([{ action: 'deposit.verify', target: b.body.visitId, who: 'desk' }]);
    expect(JSON.stringify(found)).not.toMatch(/Sari|0000|LATE-9/);
    expect(lines.join()).not.toMatch(/Sari|0000 0000|LATE-9/);
    const page = await ops();
    expect(page.lateMoney).toMatchObject({ n: 1 });
    expect(page.warnings.map((x: any) => x.kind)).toContain('late_money');
    // The money itself is in the books, so there is no gap.
    expect(page.gaps).toEqual({ bills: 0, payments: 0, journals: 0, statements: 0 });
  });

  it('an unexpected failure is logged with its request and without the values', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((x: unknown) => void lines.push(String(x)));
    // In single quotes, in double quotes, with an apostrophe, without quotes and on a line that looks like a place in the code.
    const said = [
      "near 'Sari +62 812 0000 0000': syntax error",
      'Unexpected token S, "Sari +62 812 0000 0000" is not valid JSON',
      "no such column: 'Sari's friend' 812",
      'cannot store Sari 812',
      'failed\n    at Sari (sari@example.com:812:1)',
    ];
    for (const message of said) {
      vi.spyOn(Db.prototype, 'many').mockRejectedValueOnce(new Error(message));
      const r = await w.owner.get('/v1/ops');
      expect(r.status).toBe(500);
      const line = lines.map((l) => JSON.parse(l)).find((l) => l.requestId === r.body.requestId);
      expect(line).toMatchObject({ event: 'internal_error', name: 'Error' });
      expect(line.at).toMatch(/:\d+:\d+/);
      expect(JSON.stringify(r.body)).not.toMatch(/sari|812 ?0000/i);
    }
    expect(lines.map((l) => JSON.parse(l)).flatMap((l) => (l.event === 'internal_error' ? [l.problem] : []))).toEqual([
      'syntax error',
      'not valid json',
      'no such column',
      'other',
      'other',
    ]);
    expect(
      lines
        .map((l) => JSON.parse(l))
        .map(({ requestId: _, ...rest }) => JSON.stringify(rest))
        .join(),
    ).not.toMatch(/sari|812 |example\.com/i);
  });
});

describe('TBL-094 the allowance', () => {
  const ran = { optional: 0, essential: 0 };
  every('test.optional', false, async () => void ran.optional++);
  every('test.essential', true, async () => void ran.essential++);
  /** Enough runs, five minutes apart, for every job to come round. */
  const round = async () => {
    for (let i = 0; i < 16; i++) await runScheduled(env, { waitUntil: () => {} }, now() + i * 300);
  };
  const day = () => new Date(now() * 1000).toISOString().slice(0, 10);
  it('counts requests, rows and scheduled runs, and pauses optional work under pressure', async () => {
    await runScheduled(env, { waitUntil: () => {} }, now());
    const before = await ops();
    expect(before.days).toHaveLength(14);
    expect(before.days[0]).toMatchObject({ day: day() });
    expect(before.days[0].requests).toBeGreaterThan(0);
    expect(before.days[0].read).toBeGreaterThan(0);
    expect(before.days[0].scheduled).toBeGreaterThan(0);
    expect(before.paused).toBe(false);
    expect(before.storage).toBeGreaterThan(0);
    await sql("INSERT INTO usage_daily (day, metric, value) VALUES (?, 'requests', ?) ON CONFLICT DO UPDATE SET value = excluded.value", day(), DAILY_LIMITS.requests * DEFER_AT);
    const tight = await ops();
    expect(tight).toMatchObject({ paused: true });
    expect(tight.warnings.map((x: any) => x.kind)).toContain('allowance_paused');
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((x: unknown) => void lines.push(String(x)));
    // Over a whole round no optional job runs, while due events are still delivered.
    await queue('evt_tight', 'req_tight');
    await round();
    expect(await sent('evt_tight')).toBe(1);
    expect(ran).toEqual({ optional: 0, essential: expect.any(Number) });
    expect(ran.essential).toBeGreaterThan(0);
    expect(lines.join()).toContain('allowance_low');
    await sql("UPDATE usage_daily SET value = 96000 WHERE metric = 'requests' AND day = ?", day());
    expect(await kinds()).toContain('allowance_critical');
    await sql("UPDATE usage_daily SET value = 10 WHERE metric = 'requests' AND day = ?", day());
    await round();
    expect(ran.optional).toBeGreaterThan(0);
  });

  it('is for owners only', async () => {
    for (const c of [w.manager, w.desk, w.finance, w.rani]) {
      expect((await c.get('/v1/ops')).status).toBe(403);
      expect((await c.get('/v1/ops/requests/req_trace')).status).toBe(403);
      expect((await c.post('/v1/ops/tasks/evt_dead/retry')).status).toBe(403);
      expect((await c.post('/v1/ops/tasks/evt_dead/leave', { reason: 'not_needed' })).status).toBe(403);
    }
    expect((await (await guest()).get('/v1/ops')).status).toBe(401);
  });

  it('looks a reference up through an index', async () => {
    const plan = await sql("EXPLAIN QUERY PLAN SELECT id FROM outbox WHERE request_id = 'x'");
    expect(plan.map((p) => p.detail).join()).toContain('outbox_request');
    expect((await sql("EXPLAIN QUERY PLAN SELECT id FROM audit WHERE request_id = 'x'")).map((p) => p.detail).join()).toContain('audit_request');
  });
});

describe('TBL-095 reconciliation and drills', () => {
  it('reports a payment that is missing from the books', async () => {
    await sql(
      "INSERT INTO tenders (id, branch_id, purpose, method, amount, state, reference, created_by) VALUES ('tnd_gap', ?, 'deposit', 'qris', 5000, 'verified', 'GAP-1', 'system')",
      w.branch,
    );
    const page = await ops();
    expect(page.gaps.payments).toBe(1);
    expect(page.warnings.map((x: any) => x.kind)).toContain('book_gaps');
  });

  it('names the version of the app in every place that shows it', async () => {
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
    expect((await ops()).version).toBe(version);
    expect(ok(await w.owner.get('/v1/health')).version).toBe(version);
    expect(ok(await w.owner.get('/v1/openapi.json')).info.version).toBe(version);
  });

  it('records a recovery drill, which passes only when every check held', async () => {
    const checks = { bookings: true, claims: true, consents: true, deposits: true, journals: true, relations: true, protections: true };
    const drill = { startedAt: now() - 1800, finishedAt: now() - 60, release: 'abc123', checks };
    expect(await kinds()).toContain('drill_missing');
    expect(ok(await w.owner.post('/v1/ops/drills', { ...drill, checks: { ...checks, deposits: false } })).passed).toBe(false);
    expect(await kinds()).toContain('drill_failed');
    expect((await w.owner.post('/v1/ops/drills', { ...drill, finishedAt: drill.startedAt })).body.code).toBe('time_order');
    expect((await w.owner.post('/v1/ops/drills', { ...drill, finishedAt: now() + 9000 })).body.code).toBe('date_future');
    expect((await w.manager.post('/v1/ops/drills', drill)).status).toBe(403);
    expect(ok(await w.owner.post('/v1/ops/drills', { ...drill, finishedAt: now() })).passed).toBe(true);
    const page = await ops();
    expect(page.drills[0]).toMatchObject({ passed: true, who: 'owner', release: 'abc123', checks });
    for (const kind of ['drill_missing', 'drill_failed']) expect(page.warnings.map((x: any) => x.kind)).not.toContain(kind);
  });
});

describe('TBL-063 automatic payments', () => {
  it('are off: starting and confirming are refused, nothing changes and there is no callback address', async () => {
    const [t] = await sql("SELECT id FROM tenders WHERE reference = 'LATE-9'");
    const before = await sql('SELECT * FROM tenders ORDER BY id');
    for (const step of ['start', 'confirm']) {
      const r = await w.desk.post(url(w, `tenders/${t.id}/automatic`), { step });
      expect(r).toMatchObject({ status: 409, body: { code: 'automatic_payment_off' } });
    }
    expect((await w.stock.post(url(w, `tenders/${t.id}/automatic`), { step: 'start' })).status).toBe(403);
    expect((await w.desk.post(url(w, 'tenders/tnd_nothing/automatic'), { step: 'start' })).status).toBe(404);
    expect(await sql('SELECT * FROM tenders ORDER BY id')).toEqual(before);
    expect(ok(await w.owner.get(url(w, 'finance-settings'))).automaticPayments).toBe(false);
    const paths = Object.keys(ok(await w.owner.get('/v1/openapi.json')).paths);
    expect(paths.filter((p) => /callback|webhook|provider/i.test(p))).toEqual([]);
  });
});
