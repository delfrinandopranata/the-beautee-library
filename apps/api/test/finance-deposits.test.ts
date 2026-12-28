import { beforeAll, describe, expect, it } from 'vitest';
import { booked, openDay, pass } from './care-helpers.ts';
import { account, drain } from './desk-helpers.ts';
import { balance, booksBalance, complete, draft, issue, ok, openDrawer, payCash, prepaid, sale, sold, storedValue, url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, day, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 100_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  await openDrawer(w);
});
let hour = 9;
let days = 4;
/** The next free start. */
const slot = () => {
  if (hour > 15) {
    hour = 9;
    days++;
  }
  const t = at(days, `${String(hour).padStart(2, '0')}:00`);
  hour += 2;
  return t;
};
/** An online booking that waits for its deposit. */
async function held() {
  const c = await guest();
  const b = await bookOnline(w, c, slot(), [pick(w.service.colour, w.staff.rani)]);
  if (b.status !== 201) throw new Error(JSON.stringify(b.body));
  const id = b.body.visitId as string;
  const [v] = await sql('SELECT state, deposit_required AS due, code FROM visits WHERE id = ?', id);
  expect(v).toMatchObject({ state: 'held', due: 150_000 });
  return { id, client: c, code: v.code as string };
}
const verify = (visitId: string, reference: string | null, change: object = {}, k = key()) =>
  w.desk.post(url(w, 'deposits/verify'), { visitId, channel: 'transfer', amount: 150_000, reference, seenInMerchantRecord: true, ...change }, k);
const state = async (id: string) => (await sql('SELECT state FROM visits WHERE id = ?', id))[0].state;

describe('TBL-062 deposits', () => {
  it('confirms the visit in the same step as the verified transfer', async () => {
    const v = await held();
    const queue = ok(await w.desk.get(url(w, 'deposits')));
    expect(queue.awaiting.map((a: any) => a.id)).toContain(v.id);
    const k = key();
    expect((await verify(v.id, 'BCA-1', {}, k)).body.outcome).toBe('confirmed');
    expect((await verify(v.id, 'BCA-1', {}, k)).status).toBe(200);
    expect(await state(v.id)).toBe('confirmed');
    expect((await sql('SELECT COUNT(*) AS n FROM tenders WHERE visit_id = ?', v.id))[0].n).toBe(1);
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'visit.confirmed' AND payload LIKE ?", `%${v.id}%`))[0].n).toBe(1);
  });

  it('confirms only once the whole deposit is there', async () => {
    const v = await held();
    expect((await verify(v.id, 'PART-1', { amount: 50_000 })).body.outcome).toBe('partial');
    expect(await state(v.id)).toBe('held');
    expect((await verify(v.id, 'PART-2', { amount: 100_000 })).body.outcome).toBe('confirmed');
  });

  it('asks no deposit for what a package already paid for, and counts each package visit once', async () => {
    await storedValue(w, true);
    const me = await account('Paketan');
    const plan = {
      kind: 'package',
      nameId: 'Paket warna',
      nameEn: 'Colour course',
      price: 500_000,
      serviceIds: [w.service.colour],
      branchIds: [w.branch],
      visits: 2,
      validDays: 90,
    };
    const planId = ok(await w.manager.post('/v1/plans', plan)).id;
    ok(await w.manager.post(`/v1/plans/${planId}/state`, { kind: 'package', state: 'active' }));
    await sold(w, { clientId: me.clientId, lines: [prepaid('package', planId)] });
    const colour = pick(w.service.colour, w.staff.rani);
    const quoted = async (c: typeof me, picks: object[]) => ok(await c.ask('/v1/availability', { branchId: w.branch, selections: picks, date: day(30) })).quote.deposit;
    // Someone else pays the deposit, and what the package does not cover still needs one.
    expect(await quoted((await guest()) as typeof me, [colour])).toBe(150_000);
    expect(await quoted(me, [colour])).toBe(0);
    expect(await quoted(me, [colour, pick(w.service.cut, w.staff.rani)])).toBe(90_000);
    const first = await bookOnline(w, me, at(30, '09:00'), [colour]);
    expect(first.body).toMatchObject({ state: 'confirmed', deposit: 0 });
    // Set aside in the same step, and not a second time by the news of the booking.
    const uses = () => sql('SELECT state FROM package_uses WHERE visit_id = ?', first.body.visitId);
    expect(await uses()).toEqual([{ state: 'reserved' }]);
    await drain();
    expect(await uses()).toHaveLength(1);
    expect((await bookOnline(w, me, at(30, '13:00'), [colour])).body.state).toBe('confirmed');
    expect((await bookOnline(w, me, at(31, '09:00'), [colour])).body).toMatchObject({ state: 'awaiting_deposit', deposit: 150_000 });
    // A quote from before the package was used up is looked at again, not taken.
    await sql("UPDATE package_uses SET state = 'released' WHERE visit_id = ?", first.body.visitId);
    const q = ok(await me.ask('/v1/availability', { branchId: w.branch, selections: [colour], date: day(31) }));
    expect(q.quote.deposit).toBe(0);
    expect((await bookOnline(w, me, at(32, '09:00'), [colour])).body.state).toBe('confirmed');
    expect((await me.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: q.slots[0].offerId })).body.code).toBe('quote_changed');
  });

  it('sends money that arrives after the hold ended to review, without taking a place or counting as revenue', async () => {
    const v = await held();
    pass(24 * 60);
    await sql('UPDATE sessions SET expires_at = expires_at + 86400, seen_at = ?', now());
    const claims = await sql('SELECT COUNT(*) AS n FROM claims');
    const deposits = await balance(w, '2100');
    expect((await verify(v.id, 'LATE-1')).body.outcome).toBe('review');
    expect(await state(v.id)).not.toBe('confirmed');
    expect(await sql('SELECT COUNT(*) AS n FROM claims')).toEqual(claims);
    expect(await balance(w, '2100')).toBe(deposits);
    expect(await balance(w, '2900')).toBe(-150_000);
    expect(await balance(w, '4000')).toBe(0);
    const queue = ok(await w.desk.get(url(w, 'deposits')));
    const [late] = queue.unmatched;
    expect(late).toMatchObject({ reference: 'LATE-1', amount: 150_000 });
    // The client books again and the same money moves over once.
    const next = await held();
    const moved = await Promise.all([1, 2].map(() => w.desk.post(url(w, `deposits/${late.id}/attach`), { visitCode: next.code })));
    expect(moved.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await state(next.id)).toBe('confirmed');
    expect(await balance(w, '2900')).toBe(0);
    await complete(next.id);
    const d = await draft(w, {}, next.id);
    expect((await issue(w, d)).due).toBe(150_000);
    await payCash(w, d.id);
    expect(await balance(w, '4000')).toBe(-300_000);
    expect(await booksBalance()).toBe(true);
  });

  it('gives a released deposit back with approval from another person', async () => {
    const v = await held();
    ok(await verify(v.id, 'BACK-1'));
    ok(await v.client.post(`/v1/bookings/${v.id}/cancel`, { version: (await sql('SELECT version FROM visits WHERE id = ?', v.id))[0].version, acceptFee: 0 }));
    const back = ok(await w.desk.get(url(w, 'deposits'))).toReturn.find((x: any) => x.id === v.id);
    expect(back.amount).toBe(150_000);
    ok(await w.desk.post(url(w, `deposits/${v.id}/refund`), { kind: 'visit', reason: 'Batal tepat waktu' }));
    expect((await w.desk.post(url(w, `deposits/${v.id}/refund`), { kind: 'visit', reason: 'Lagi' })).body.code).toBe('nothing_held');
    const [r] = await sql("SELECT r.id FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE t.visit_id = ? AND r.state = 'pending'", v.id);
    expect((await w.desk.post(url(w, `refunds/${r.id}/decide`), { approve: true })).status).toBe(403);
    ok(await w.manager.post(url(w, `refunds/${r.id}/decide`), { approve: true }));
    ok(await w.desk.post(url(w, `refunds/${r.id}/payout`), { sent: true, reference: 'OUT-1' }));
    expect(ok(await w.desk.get(url(w, 'deposits'))).toReturn.some((x: any) => x.id === v.id)).toBe(false);
    expect(await booksBalance()).toBe(true);
  });

  it('shows the client where a returned deposit is, and has the desk tell a guest once it was sent', async () => {
    const v = await held();
    const back = async () => ok(await v.client.get(`/v1/visits/${v.id}`)).deposit.back;
    const told = async () => {
      await drain();
      return ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: any) => n.visitId === v.id && n.kind === 'deposit_returned');
    };
    ok(await verify(v.id, 'SEEN-1'));
    expect(await back()).toBeNull();
    ok(await v.client.post(`/v1/bookings/${v.id}/cancel`, { version: (await sql('SELECT version FROM visits WHERE id = ?', v.id))[0].version, acceptFee: 0 }));
    const waiting = { returning: 150_000, returned: 0, kept: 0, undecided: 0 };
    expect(await back()).toEqual(waiting);
    ok(await w.desk.post(url(w, `deposits/${v.id}/refund`), { kind: 'visit', reason: 'Batal tepat waktu' }));
    const [r] = await sql("SELECT r.id FROM refunds r JOIN tenders t ON t.id = r.tender_id WHERE t.visit_id = ? AND r.state = 'pending'", v.id);
    ok(await w.manager.post(url(w, `refunds/${r.id}/decide`), { approve: true }));
    // Approved is not sent. Nobody is told that money left before it did.
    expect(await back()).toEqual(waiting);
    expect(await told()).toEqual([]);
    ok(await w.desk.post(url(w, `refunds/${r.id}/payout`), { sent: true, reference: 'OUT-SEEN' }));
    expect(await back()).toEqual({ ...waiting, returning: 0, returned: 150_000 });
    ok(await bookDesk(w, at(2, '10:00'), [pick(w.service.cut, w.staff.mira)]));
    const [message, ...more] = await told();
    expect(more).toEqual([]);
    expect(message).toMatchObject({ code: v.code, params: { amount: 150_000 } });
    // The visit was weeks away, but the news is from today. It comes before confirmations of visits still to come.
    const kinds = ok(await w.desk.get(url(w, 'handoffs'))).items.map((n: any) => n.kind);
    expect(kinds).toContain('visit_confirmed');
    expect(kinds.indexOf('deposit_returned')).toBeLessThan(kinds.indexOf('visit_confirmed'));
    // The message says it all, so no new private link is made for it.
    expect(ok(await w.desk.post(url(w, `handoffs/${message.id}/compose`), {})).link).toBeNull();
  });

  it('keeps a withheld deposit as revenue only after a person decided', async () => {
    const v = await held();
    ok(await verify(v.id, 'KEEP-1'));
    await sql("INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_w', ?, 'withheld', 150000, 'x')", v.id);
    await sql("UPDATE visits SET state = 'no_show', version = version + 1 WHERE id = ?", v.id);
    expect(await balance(w, '4300')).toBe(0);
    expect(ok(await w.desk.get(url(w, 'deposits'))).toReview.map((x: any) => x.id)).toContain(v.id);
    const back = async () => ok(await v.client.get(`/v1/visits/${v.id}`)).deposit.back;
    expect(await back()).toEqual({ returning: 0, returned: 0, kept: 0, undecided: 150_000 });
    expect((await w.desk.post(url(w, `deposits/${v.id}/review`), { decision: 'keep', reason: 'Tidak datang' })).status).toBe(403);
    ok(await w.manager.post(url(w, `deposits/${v.id}/review`), { decision: 'keep', reason: 'Tidak datang' }));
    expect(await back()).toEqual({ returning: 0, returned: 0, kept: 150_000, undecided: 0 });
    expect((await w.owner.post(url(w, `deposits/${v.id}/review`), { decision: 'return', reason: 'Ubah' })).body.code).toBe('already_decided');
    expect(await balance(w, '4300')).toBe(-150_000);
  });

  it('is closed to other roles and outlets', async () => {
    const v = await held();
    const ubud = await member('ubud', [{ role: 'reception', branchId: w.other }]);
    const body = { visitId: v.id, channel: 'transfer', amount: 150_000, reference: 'X-100', seenInMerchantRecord: true };
    expect((await w.rani.post(url(w, 'deposits/verify'), body)).status).toBe(403);
    expect((await ubud.post(url(w, 'deposits/verify'), body)).status).toBe(403);
    expect((await ubud.post(url(w, 'deposits/verify', w.other), body)).status).toBe(404);
  });
});

describe('TBL-063 merchant references', () => {
  it('needs a look at the merchant record: a claim or picture from the client settles nothing', async () => {
    const v = await held();
    expect((await w.desk.post(url(w, 'deposits/verify'), { visitId: v.id, channel: 'qris', amount: 150_000, reference: 'SHOT-1' })).status).toBe(422);
    expect((await verify(v.id, 'SHOT-1', { seenInMerchantRecord: false })).status).toBe(422);
    expect((await verify(v.id, null, { channel: 'qris' })).body.code).toBe('reference_required');
    expect(
      (await v.client.post(url(w, 'deposits/verify'), { visitId: v.id, channel: 'qris', amount: 150_000, reference: 'SHOT-1', seenInMerchantRecord: true })).status,
    ).toBeGreaterThanOrEqual(401);
    expect(await state(v.id)).toBe('held');
    expect((await sql('SELECT COUNT(*) AS n FROM tenders WHERE visit_id = ?', v.id))[0].n).toBe(0);
  });

  it('lets one merchant reference pay for one booking, however it is typed', async () => {
    const [a, b] = [await held(), await held()];
    const r = await Promise.all([verify(a.id, 'qr 77 01', { channel: 'qris' }), verify(b.id, 'QR7701', { channel: 'qris' })]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect([await state(a.id), await state(b.id)].sort()).toEqual(['confirmed', 'held']);
    const loser = r[0]?.status === 201 ? b.id : a.id;
    expect((await verify(loser, 'QR7701', { channel: 'qris' })).body.code).toBe('reference_used');
  });

  it('keeps a payment at the till pending until it is verified', async () => {
    const v = await booked(w, slot(), [pick(w.service.cut, w.staff.mira)]);
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    let s = await sale(w, d.id);
    const t = ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'qris', amount: 180_000, version: s.version }));
    s = await sale(w, d.id);
    expect(s).toMatchObject({ state: 'issued', totals: { paid: 0, due: 180_000 } });
    const check = (body: object) => w.desk.post(url(w, `sales/${d.id}/tenders/${t.id}/verify`), { amount: 180_000, seenInMerchantRecord: true, version: s.version, ...body });
    expect((await check({ reference: 'QR7701' })).body.code).toBe('reference_used');
    expect((await check({ reference: 'QR7702', amount: 200_000 })).body.code).toBe('tender_exceeds_due');
    ok(await check({ reference: 'QR7702' }));
    expect(await sale(w, d.id)).toMatchObject({ state: 'settled', totals: { due: 0 } });
  });

  it('never stores a card number as a reference', async () => {
    const v = await held();
    expect((await verify(v.id, '4111 1111 1111 1111', { channel: 'card' })).body.code).toBe('card_number_refused');
  });
});
