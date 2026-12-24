import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runScheduled } from '../src/core/jobs.ts';
import { DAILY_LIMITS } from '../src/core/usage.ts';
import { sendDue } from '../src/modules/crm/outreach.ts';
import { ok, openDay } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, now, sql, type World, world } from './helpers.ts';
import { feature, system } from './insight-helpers.ts';

let w: World;
const PEOPLE = 200;
beforeAll(async () => {
  openDay();
  w = await world();
  await feature(w, 'marketing');
  await sql("INSERT INTO followup_rules (branch_id, kind, enabled, days, message_id, message_en) VALUES (?, 'birthday', 1, 0, 'Selamat ulang tahun', 'Happy birthday')", w.branch);
  const n = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${PEOPLE})`;
  await sql(`INSERT INTO users (id, kind, handle, name, password_hash, locale) ${n} SELECT 'usc_' || i, 'client', 'k' || i || '@client.test', 'Klien', 'x', 'id' FROM n`);
  await sql(`INSERT INTO clients (id, user_id, name, phone) ${n} SELECT 'cli_' || i, 'usc_' || i, 'Klien', '+62811' || i FROM n`);
  await sql(
    `INSERT INTO consents (id, client_id, origin_client_id, actor, purpose, granted, document, at) ${n} SELECT 'con_' || i, 'cli_' || i, 'cli_' || i, 'x', 'marketing', 1, 'marketing:1', 1 FROM n`,
  );
  await drain();
});
afterEach(() => sql('DELETE FROM usage_daily'));
const wait = (kind = 'birthday') =>
  sql(
    `INSERT INTO outreach (id, branch_id, client_id, kind, dedupe, due_at, created_at) SELECT 'otr_' || id, ?, id, ?, 'x:' || id, ?, ? FROM clients WHERE id LIKE 'cli\\_%' ESCAPE '\\' AND phone LIKE '+62811%' AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.id = 'otr_' || clients.id)`,
    w.branch,
    kind,
    now() - 60,
    now() - 60,
  );
const sent = async () => (await sql("SELECT COUNT(*) AS n FROM outreach WHERE state = 'sent'"))[0].n as number;
const run = (from: number, ticks: number) =>
  (async () => {
    for (let i = 0; i < ticks; i++) await runScheduled(env, { waitUntil: () => {} }, from + i * 300);
  })();
const start = () => Math.ceil(now() / 300) * 300;

describe('sending messages', () => {
  it('sends on every run while messages wait, and stops doing so once the day is more than half used', async () => {
    await wait();
    await sql(
      "INSERT INTO usage_daily (day, metric, value) VALUES (?, 'd1_written', ?) ON CONFLICT DO UPDATE SET value = excluded.value",
      new Date(now() * 1000).toISOString().slice(0, 10),
      DAILY_LIMITS.d1_written * 0.65,
    );
    // Between its turns the job now stays away. Its own turn may fall in these runs once at most.
    await run(start(), 3);
    expect(await sent()).toBeLessThanOrEqual(40);
    await sql('DELETE FROM usage_daily');
    const before = await sent();
    await run(start() + 900, 3);
    expect((await sent()) - before).toBe(120);
  });

  it('one run of 40 messages stays far inside the limits of the free plan', async () => {
    const ctx = system(now());
    await sql("UPDATE outreach SET state = 'waiting', due_at = ? WHERE state = 'waiting'", now() - 60);
    const before = await sent();
    await sendDue(ctx);
    const count = (await sent()) - before;
    expect(count).toBe(40);
    console.log(
      `Rows written per message: ${(ctx.db.usage.written / count).toFixed(1)}, read: ${(ctx.db.usage.read / count).toFixed(1)}, calls to the database: ${ctx.db.usage.queries}`,
    );
    expect(ctx.db.usage.queries).toBe(2);
    expect(ctx.db.usage.written / count).toBeLessThan(20);
    // Nothing to send costs one look.
    await sql("DELETE FROM outreach WHERE state = 'waiting'");
    const idle = system(now());
    await sendDue(idle);
    expect([idle.db.usage.queries, idle.db.usage.written]).toEqual([1, 0]);
    expect(idle.db.usage.read).toBeLessThan(10);
  });

  it('the list for the desk says until when quiet hours last', async () => {
    await sql('INSERT INTO outreach_settings (branch_id, quiet_from, quiet_to, gap_days) VALUES (?, 1260, 540, 7)', w.branch);
    const until = async () => ok(await w.desk.get(`/v1/branches/${w.branch}/outreach/by-hand`)).quietUntil;
    expect(await until()).toBe(null);
    vi.setSystemTime(at(0, '21:30') * 1000);
    const nine = at(1, '09:00');
    await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
    expect(await until()).toBe(nine);
  });
});
