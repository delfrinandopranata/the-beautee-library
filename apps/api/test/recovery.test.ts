import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDay } from './care-helpers.ts';
import { draft, issue, openDrawer, product, retail, sale, url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, type Client, contact, day, guest, key, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});

afterEach(() => void vi.useRealTimers());

const count = async (query: string, ...args: (string | number)[]) => (await sql(`SELECT COUNT(*) AS n FROM ${query}`, ...args))[0].n as number;
const events = (topic: string, id: string) => count('outbox WHERE topic = ? AND payload LIKE ?', topic, `%${id}%`);
async function held(c: Client, start: number, date: string) {
  const { quote } = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date })).body;
  const body = { branchId: w.branch, quoteId: quote.id, offerId: `at_${start}` };
  const k = key();
  const h = await c.post('/v1/holds', body, k);
  return { quote, h, again: () => c.post('/v1/holds', body, k) };
}
/** The database refuses the last step of a change, as it would when it fails halfway. */
async function broken<T>(work: () => Promise<T>): Promise<T> {
  await sql("CREATE TRIGGER broken BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'network connection lost'); END");
  try {
    return await work();
  } finally {
    await sql('DROP TRIGGER broken');
  }
}

describe('TBL-034 an answer that was lost', () => {
  it('a hold asked for again is the same hold', async () => {
    const c = await guest();
    const { h, again } = await held(c, at(3, '10:00'), day(3));
    expect(h.status).toBe(201);
    const second = await again();
    expect([second.status, second.body]).toEqual([200, h.body]);
    expect(await count("visits WHERE state = 'held'")).toBe(1);
  });

  it('a booking confirmed again, also twice at once and after the hold has run out, is one booking with one event', async () => {
    const c = await guest();
    const { quote, h } = await held(c, at(4, '10:00'), day(4));
    const body = { holdId: h.body.holdId, contact: contact(), policyId: quote.policyId, acceptTotal: quote.total };
    const k = key();
    const both = await Promise.all([c.post('/v1/bookings', body, k), c.post('/v1/bookings', body, k)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(both[0]?.body).toEqual(both[1]?.body);
    await sql('DROP TRIGGER hold_locked');
    await sql('UPDATE visits SET hold_expires = ? WHERE id = ?', now() - 600, h.body.holdId);
    const late = await c.post('/v1/bookings', body, k);
    expect([late.status, late.body]).toEqual([200, both[0]?.body]);
    expect(await count('visits WHERE starts = ?', at(4, '10:00'))).toBe(1);
    expect(await count('guest_links WHERE visit_id = ?', h.body.holdId)).toBe(1);
    expect(await events('visit.confirmed', h.body.holdId)).toBe(1);
    // A new request for the same hold, for example after a reload, books nothing more and says why.
    expect((await c.post('/v1/bookings', body)).body.code).toBe('already_submitted');
  });

  it('a hold that ran out cannot be brought back by what the client says', async () => {
    const c = await guest();
    const { quote, h } = await held(c, at(5, '10:00'), day(5));
    await sql('UPDATE visits SET hold_expires = ? WHERE id = ?', now() - 1, h.body.holdId);
    const body = { holdId: h.body.holdId, contact: contact(), policyId: quote.policyId, acceptTotal: quote.total };
    const early = await c.raw('POST', '/v1/bookings', body, { 'Idempotency-Key': key(), Date: new Date(0).toUTCString() });
    expect(early.body.code).toBe('hold_expired');
    expect((await c.post('/v1/bookings', { ...body, expiresAt: '2099-01-01T00:00:00Z' })).status).toBe(422);
    expect(await events('visit.confirmed', h.body.holdId)).toBe(0);
  });
});

describe('TBL-093 when the connection or the database fails', () => {
  it('a payment sent again is taken once, with the same change', async () => {
    await openDrawer(w);
    const d = await draft(w, { lines: [product(await retail(w, 60_000))] });
    await issue(w, d);
    const body = { method: 'cash', amount: 60_000, given: 100_000, version: (await sale(w, d.id)).version };
    const k = key();
    const first = await w.desk.post(url(w, `sales/${d.id}/tenders`), body, k);
    const again = await w.desk.post(url(w, `sales/${d.id}/tenders`), body, k);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body).toEqual(first.body);
    // Someone who starts over, instead of repeating, meets the paid bill.
    expect((await w.desk.post(url(w, `sales/${d.id}/tenders`), body)).status).toBe(409);
    expect(await sql('SELECT amount FROM tenders WHERE invoice_id = ?', d.id)).toEqual([{ amount: 60_000 }]);
    expect((await sale(w, d.id)).totals.due).toBe(0);
  });

  it('a check-in sent again is one arrival', async () => {
    openDay();
    // The clock can move by more than the 12 hours a sign-in lasts.
    await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
    const v = (await bookDesk(w, at(0, '15:00'), [pick(w.service.cut)])).body;
    const k = key();
    const path = `/v1/branches/${w.branch}/visits/${v.visitId}/arrive`;
    const first = await w.desk.post(path, { verified: 'known' }, k);
    const again = await w.desk.post(path, { verified: 'known' }, k);
    expect([first.status, again.status, again.headers.get('Idempotent-Replay')]).toEqual([200, 200, 'true']);
    expect(again.body).toEqual(first.body);
    expect(await events('visit.arrived', v.visitId)).toBe(1);
    expect(await count("audit WHERE action = 'visit.arrive' AND target = ?", v.visitId)).toBe(1);
  });

  it('a change that failed halfway left nothing, and the same request works afterwards', async () => {
    const c = await guest();
    const { quote, h } = await held(c, at(6, '10:00'), day(6));
    const body = { holdId: h.body.holdId, contact: contact('Ratna'), policyId: quote.policyId, acceptTotal: quote.total };
    const k = key();
    const clients = await count('clients');
    const failed = await broken(() => c.post('/v1/bookings', body, k));
    expect([failed.status, failed.body.code]).toEqual([503, 'temporarily_unavailable']);
    expect(await sql('SELECT state FROM visits WHERE id = ?', h.body.holdId)).toEqual([{ state: 'held' }]);
    expect(await count('clients')).toBe(clients);
    expect(await count('idempotency WHERE key = ?', k)).toBe(0);
    expect(await events('visit.confirmed', h.body.holdId)).toBe(0);
    expect((await c.post('/v1/bookings', body, k)).status).toBe(201);
    expect(await events('visit.confirmed', h.body.holdId)).toBe(1);
  });

  it('an outage does not decide a contested time: whoever reaches the server first has it', async () => {
    const start = at(7, '10:00');
    const [cut, other] = [await guest(), await guest()];
    const { quote } = (await cut.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date: day(7) })).body;
    const body = { branchId: w.branch, quoteId: quote.id, offerId: `at_${start}` };
    const k = key();
    expect((await broken(() => cut.post('/v1/holds', body, k))).status).toBe(503);
    expect((await bookOnline(w, other, start, [pick(w.service.cut, w.staff.rani)])).status).toBe(201);
    expect((await cut.post('/v1/holds', body, k)).body.code).toMatch(/slot_unavailable|resource_conflict/);
    expect(await count("visits WHERE starts = ? AND state <> 'cancelled'", start)).toBe(1);
  });
});
