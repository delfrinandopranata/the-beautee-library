import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The text of the runbook, so that the steps in it are the steps tested here.
import RUNBOOK from '../../../docs/operations/RUNBOOK.md?raw';
import { dispatch } from '../src/core/jobs.ts';
import { openDay, pass } from './care-helpers.ts';
import { openDrawer } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, contact, day, guest, now, pick, sql, type World, world } from './helpers.ts';
import { drain, ok, system, url } from './insight-helpers.ts';

let w: World;
let lines: string[] = [];
const NAME = 'Sekarwangi';
const PHONE = '+62 813 5555 0199';
const NOTE = 'Catatan pribadi klien';
const REFERENCE = 'BCA-LATE-778812';
// Written so that a random id can never match.
const PRIVATE = /sekarwangi|\bsari\b|\+62|5555 0199|catatan|bca-|@/i;

beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 200_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  await openDrawer(w);
});
beforeEach(() => {
  lines = [];
  for (const level of ['info', 'warn', 'error', 'log'] as const) vi.spyOn(console, level).mockImplementation((...x: unknown[]) => void lines.push(x.map(String).join(' ')));
});
afterEach(() => vi.restoreAllMocks());

/** Log lines that carry one request id. Nothing in any line may point at a person or a payment. */
function logged(requestId: string) {
  expect(lines.join('\n')).not.toMatch(PRIVATE);
  return lines.map((l) => JSON.parse(l)).filter((l) => l.requestId === requestId);
}
/** Run a named query of the runbook with nothing but the request id. */
async function step(name: string, requestId: string) {
  const query = new RegExp(`-- ${name}\\n([\\s\\S]*?)\`\`\``).exec(RUNBOOK)?.[1];
  if (!query) throw new Error(`The runbook has no step ${name}`);
  const rows = await sql(query.replaceAll('REQUEST_ID', requestId));
  expect(JSON.stringify(rows)).not.toMatch(PRIVATE);
  return rows;
}
const request = (r: { headers: Headers }) => r.headers.get('X-Request-Id') ?? '';
const person = { ...contact(NAME), phone: PHONE, email: 'sekar@client.test' };

describe('following one request to its outcome (TBL-095)', () => {
  /** The store refuses notices, with an error that repeats what it was given. */
  const breakNotices = () => sql(`CREATE TRIGGER broken BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'cannot tell ${NAME} on ${PHONE} about ${NOTE}'); END`);

  it('a failed notification: every attempt, the reason and the delivery carry the request that caused it', async () => {
    const b = await bookDesk(w, at(3, '10:00'), [pick(w.service.cut)], { contact: person, note: NOTE });
    ok(b);
    const id = request(b);
    await breakNotices();
    await dispatch(system(), 50);
    expect(logged(id)).toMatchObject([{ event: 'event_retry', topic: 'visit.confirmed', attempts: 1 }]);
    expect(await step('events', id)).toMatchObject([{ topic: 'visit.confirmed', state: 'pending', attempts: 1 }]);
    expect(await step('notices', id)).toEqual([]);

    await sql('DROP TRIGGER broken');
    await drain(now() + 3600);
    expect(logged(id).map((l) => [l.event, l.attempts])).toEqual([
      ['event_retry', 1],
      ['event_recovered', 2],
    ]);
    const events = await step('events', id);
    expect(events.find((e) => e.topic === 'visit.confirmed')).toMatchObject({ state: 'sent', attempts: 2, last_error: null });
    // The reminders planned by that delivery belong to the same request.
    expect(events.filter((e) => e.topic === 'visit.reminder')).toHaveLength(2);
    expect((await step('notices', id)).map((n) => [n.kind, n.audience, n.handled_at]).sort()).toEqual([
      ['team_visit_new', 'staff', null],
      ['visit_confirmed', 'desk', null],
    ]);
    expect(await step('changes', id)).toMatchObject([{ action: 'visit.create' }]);
  });

  it('a notification that keeps failing ends as dead, and goes out after the documented repair', async () => {
    const b = await bookDesk(w, at(3, '13:00'), [pick(w.service.cut)], { contact: person });
    ok(b);
    const id = request(b);
    await breakNotices();
    for (let i = 0; i < 8; i++) await dispatch(system(now() + i * 3601), 50);
    const seen = logged(id);
    expect(seen.map((l) => l.event)).toEqual([...Array(5).fill('event_retry'), 'event_dead']);
    expect(await step('events', id)).toMatchObject([{ state: 'dead', attempts: 6 }]);
    await sql('DROP TRIGGER broken');
    await step('send again', id);
    await drain(now() + 60);
    expect((await step('events', id)).find((e) => e.topic === 'visit.confirmed')).toMatchObject({ state: 'sent' });
    expect((await step('notices', id)).filter((n) => n.audience === 'desk')).toHaveLength(1);
  });

  it('a notification whose worker stopped every time says so', async () => {
    const b = await bookDesk(w, at(4, '10:00'), [pick(w.service.cut)]);
    const id = request(b);
    await sql("UPDATE outbox SET state = 'leased', attempts = 6, lease_until = 1, lease_by = 'gone' WHERE request_id = ?", id);
    await dispatch(system(), 50);
    expect(logged(id)).toMatchObject([{ event: 'event_dead', reason: 'attempts_exhausted' }]);
  });

  it('an offer made because of a cancellation stays under the request that cancelled', async () => {
    const cut = [pick(w.service.cut, w.staff.rani)];
    const b = ok(await bookDesk(w, at(6, '10:00'), cut));
    ok(await w.desk.post(url(w, 'waitlist'), { selections: cut, dateFrom: day(6), dateTo: day(6), contactOk: true, contact: person }));
    const c = await w.desk.post(url(w, `visits/${b.visitId}/close`), { reason: 'salon', version: 2 });
    ok(c);
    await drain();
    expect((await step('events', request(c))).map((e) => e.topic).sort()).toEqual(['visit.cancelled', 'waitlist.expiry']);
    expect((await step('notices', request(c))).map((n) => n.kind).sort()).toEqual(['team_visit_cancelled', 'visit_cancelled', 'waitlist_offer']);
  });

  it('a late deposit: from the payment to the review queue and on to where the money went', async () => {
    const colour = [pick(w.service.colour, w.staff.rani)];
    const c = await guest();
    const b = await bookOnline(w, c, at(5, '10:00'), colour);
    ok(b);
    const [{ due }] = await sql('SELECT deposit_required AS due FROM visits WHERE id = ?', b.body.visitId);
    expect(due).toBe(150_000);
    pass(24 * 60);
    await sql('UPDATE sessions SET expires_at = expires_at + 86400, seen_at = ?', now());
    lines = [];
    const pay = await w.desk.post(url(w, 'deposits/verify'), { visitId: b.body.visitId, channel: 'transfer', amount: 150_000, reference: REFERENCE, seenInMerchantRecord: true });
    expect(ok(pay).outcome).toBe('review');
    const id = request(pay);
    expect(logged(id)).toEqual([{ event: 'deposit_late', requestId: id, tenderId: pay.body.id, visitId: b.body.visitId }]);
    expect(await step('changes', id)).toMatchObject([{ action: 'deposit.verify', target: b.body.visitId }]);
    expect(await step('late payment', id)).toMatchObject([{ tender_id: pay.body.id, state: 'unmatched', paid_for: b.body.visitId, now_for: b.body.visitId, refund_state: null }]);
    const history = () => step('late payment history', id);
    expect((await history()).map((h) => [h.action, h.request_id])).toEqual([
      ['hold.create', expect.any(String)],
      ['booking.awaiting_deposit', request(b)],
      ['deposit.verify', id],
    ]);

    // Another booking of the same client takes the money.
    const next = await bookOnline(w, await guest(), at(6, '13:00'), colour);
    ok(next);
    const [{ code }] = await sql('SELECT code FROM visits WHERE id = ?', next.body.visitId);
    const moved = await w.desk.post(url(w, `deposits/${pay.body.id}/attach`), { visitCode: code });
    ok(moved);
    expect(await step('late payment', id)).toMatchObject([{ state: 'verified', paid_for: b.body.visitId, now_for: next.body.visitId }]);
    expect((await history()).at(-1)).toMatchObject({ action: 'deposit.attach', request_id: request(moved) });
  });

  it('a late deposit given back shows its refund', async () => {
    const b = await bookOnline(w, await guest(), at(7, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    ok(b);
    pass(24 * 60);
    await sql('UPDATE sessions SET expires_at = expires_at + 86400, seen_at = ?', now());
    const body = { visitId: b.body.visitId, channel: 'transfer', amount: 150_000, reference: `${REFERENCE}-2`, seenInMerchantRecord: true };
    const pay = await w.desk.post(url(w, 'deposits/verify'), body);
    ok(pay);
    ok(await w.desk.post(url(w, `deposits/${pay.body.id}/refund`), { kind: 'payment', reason: NOTE }));
    const [r] = await sql('SELECT id FROM refunds WHERE tender_id = ?', pay.body.id);
    ok(await w.manager.post(url(w, `refunds/${r.id}/decide`), { approve: true, note: NOTE }));
    ok(await w.desk.post(url(w, `refunds/${r.id}/payout`), { sent: true, reference: `${REFERENCE}-3` }));
    const id = request(pay);
    expect(await step('late payment', id)).toMatchObject([{ refund_id: r.id, refund_state: 'succeeded' }]);
    expect((await step('late payment history', id)).map((h) => h.action)).toEqual([
      'hold.create',
      'booking.awaiting_deposit',
      'deposit.verify',
      'refund.request',
      'refund.approve',
      'refund.sent',
    ]);
    expect(logged(id)).toHaveLength(1);
  });
});
