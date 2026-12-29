import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { every, jobList, runScheduled } from '../src/core/jobs.ts';
import { DAILY_LIMITS, type Metric } from '../src/core/usage.ts';
import { ok, openDay } from './care-helpers.ts';
import { url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, type Client, contact, day, guest, key, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
const ran = { essential: 0, optional: 0 };
every('probe-essential', true, async () => {
  ran.essential++;
});
every('probe-optional', false, async () => {
  ran.optional++;
});
const JOBS = jobList().length;

const utcDay = () => new Date(now() * 1000).toISOString().slice(0, 10);
const used = (metric: Metric, value: number) =>
  sql('INSERT INTO usage_daily (day, metric, value) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET value = excluded.value', utcDay(), metric, Math.round(value));
const run = async (times: number, step: number, cron: string, vars: object = {}) => {
  // The schedule fires on round times.
  const start = Math.ceil(now() / step) * step;
  for (let i = 0; i < times; i++) await runScheduled({ ...env, ...vars } as Env, { waitUntil: () => {} }, start + i * step, cron);
};

beforeAll(async () => {
  openDay();
  w = await world();
});
beforeEach(async () => {
  await sql('DELETE FROM usage_daily');
  Object.assign(ran, { essential: 0, optional: 0 });
});

describe('TBL-094 near a limit', () => {
  it('gives every job its turn on the five-minute and on the half-hour schedule', async () => {
    await run(JOBS, 300, '*/5 * * * *');
    expect(ran).toEqual({ essential: 1, optional: 1 });
    await run(JOBS, 1800, '*/30 * * * *');
    expect(ran).toEqual({ essential: 2, optional: 2 });
  });

  it.each(['requests', 'd1_read', 'd1_written'] as const)('pauses only nonessential jobs once %s runs low', async (metric) => {
    await used(metric, DAILY_LIMITS[metric] * 0.8);
    await run(JOBS, 300, '*/5 * * * *');
    expect(ran.optional).toBe(1);
    await used(metric, DAILY_LIMITS[metric] * 0.86);
    await run(JOBS, 300, '*/5 * * * *');
    expect(ran.optional).toBe(1);
    expect(ran.essential).toBeGreaterThan(1);
  });

  it('holds each environment to its own part of the account', async () => {
    await used('requests', DAILY_LIMITS.requests * 0.18);
    await run(JOBS, 300, '*/5 * * * *', { ALLOWANCE_SHARE: '0.8' });
    expect(ran.optional).toBe(1);
    await run(JOBS, 300, '*/5 * * * *', { ALLOWANCE_SHARE: '0.2' });
    expect(ran.optional).toBe(1);
  });

  it('keeps the highest storage of the day instead of adding it up', async () => {
    const size = async () => (await sql("SELECT value FROM usage_daily WHERE metric = 'storage'"))[0].value as number;
    await run(1, 300, '*/5 * * * *');
    const first = await size();
    expect(first).toBeGreaterThan(100_000);
    await run(3, 300, '*/5 * * * *');
    expect(await size()).toBeLessThan(first * 1.5);
  });

  it('pauses new public bookings at 95%, while the desk and guests who already booked carry on', async () => {
    const early = await guest();
    const mine = ok(await bookOnline(w, early, at(2, '09:00'), [pick(w.service.cut)]));
    // This guest holds a time when the limit is reached, and may finish.
    const late = await guest();
    const q = ok(await late.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(2) }));
    const h = ok(await late.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: `at_${at(2, '11:00')}` }));

    await used('d1_read', DAILY_LIMITS.d1_read * 0.96);
    const g = await guest();
    const ask = { branchId: w.branch, selections: [pick(w.service.cut)], date: day(2) };
    expect(await g.ask('/v1/availability', ask)).toMatchObject({ status: 409, body: { code: 'online_booking_off' } });
    expect((await g.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: `at_${at(2, '13:00')}` })).body.code).toBe('online_booking_off');

    expect(ok(await late.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.quote.policyId, acceptTotal: q.quote.total })).state).toBe('confirmed');
    expect(ok(await early.get('/v1/visit-link')).code).toBe(mine.code);
    ok(await bookDesk(w, at(2, '13:00'), [pick(w.service.cut)]));

    // A new day starts with a full allowance.
    await sql('DELETE FROM usage_daily');
    expect((await g.ask('/v1/availability', ask)).status).toBe(200);
  });
});

describe('TBL-094 the paper fallback after an interruption', () => {
  // The runbook asks the desk to write down a reference and a provisional time, and to check it against the calendar afterwards.
  const enter = (c: Client, clock: string, reference: string, k: string) =>
    c.post(
      url(w, 'visits'),
      {
        selections: [pick(w.service.cut, w.staff.rani)],
        start: at(3, clock),
        contact: contact('Dewi'),
        source: 'reception',
        termsExplained: true,
        note: `Kertas ${reference}`,
      },
      k,
    );

  it('enters a paper request once, however often the desk sends it', async () => {
    const k = key();
    const first = ok(await enter(w.desk, '09:00', 'K-01', k));
    expect(ok(await enter(w.desk, '09:00', 'K-01', k)).visitId).toBe(first.visitId);
    expect(await sql("SELECT request_note FROM visits WHERE request_note LIKE '%K-01%'")).toEqual([{ request_note: 'Kertas K-01' }]);
  });

  it('refuses a paper time that someone else has in the calendar, and names free ones', async () => {
    ok(await bookDesk(w, at(3, '11:00'), [pick(w.service.cut, w.staff.rani)]));
    const r = await enter(w.desk, '11:00', 'K-02', key());
    expect(r.status).toBe(409);
    expect(await sql("SELECT id FROM visits WHERE request_note LIKE '%K-02%'")).toEqual([]);
    const free = ok(await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(3) }));
    const starts = free.slots.map((s: { start: number }) => s.start);
    expect(starts).not.toContain(at(3, '11:00'));
    expect((await enter(w.desk, '14:00', 'K-02', key())).status).toBe(201);
    expect(starts).toContain(at(3, '14:00'));
  });
});
