import { beforeAll, describe, expect, it } from 'vitest';
import { qrisChecksum } from '../src/modules/finance/settings.ts';
import { openDay, pass } from './care-helpers.ts';
import { account, drain } from './desk-helpers.ts';
import { balance, ok, openDrawer, url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, type Client, guest, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 100_000, freeCancelMinutes: 40_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  await openDrawer(w);
});
let n = 3;
async function held() {
  const client = await guest();
  const id = ok(await bookOnline(w, client, at(++n, '10:00'), [pick(w.service.colour, w.staff.rani)])).visitId as string;
  return { id, client };
}
const say = (c: Client, id: string) => c.post(`/v1/bookings/${id}/deposit-claim`);
const claims = (id: string) =>
  sql("SELECT amount, tender_id, actor, closed_at IS NOT NULL AS closed FROM deposit_events WHERE visit_id = ? AND kind = 'pending' ORDER BY closed_at IS NULL", id);
const queue = async (c = w.finance) => ok(await c.get(url(w, 'deposits')));
const verify = (visitId: string, reference: string, amount = 150_000) =>
  w.desk.post(url(w, 'deposits/verify'), { visitId, channel: 'transfer', amount, reference, seenInMerchantRecord: true });

describe('TBL-062 how to pay a deposit', () => {
  it('is shown to the client who still has to pay it, and to nobody else', async () => {
    const seen = async (v: { id: string; client: Client }) => ok(await v.client.get(`/v1/visits/${v.id}`)).deposit.ways;
    const v = await held();
    expect(await seen(v)).toBeNull();
    const start = '00020101021126180014ID.CO.QRIS.WWW5303360540105802ID6304';
    const qris = start + qrisChecksum(start);
    const { version } = ok(await w.owner.get(url(w, 'finance-settings')));
    const bank = 'BCA 123 456 7890\nThe Beautee Library';
    ok(await w.owner.put(url(w, 'finance-settings'), { serviceBps: 0, qrisPayload: qris, qrisName: 'Beautee', bankDetails: bank, version }));
    expect(await seen(v)).toEqual({ qris, qrisName: 'Beautee', bank });
    expect((await (await guest()).get(`/v1/visits/${v.id}`)).status).toBe(404);
    // Once it is paid there is nothing left to pay.
    expect(ok(await verify(v.id, 'BCA-W1')).outcome).toBe('confirmed');
    expect(await seen(v)).toBeNull();
  });
});

describe('TBL-062 reminding a guest who still has to pay', () => {
  const messages = async (id: string) => ok(await w.desk.get(url(w, 'handoffs'))).items.filter((m: any) => m.visitId === id);
  it('gives the desk a message with the amount, the time limit and a link that works', async () => {
    const v = await held();
    await drain();
    const [m, ...more] = await messages(v.id);
    expect(more).toEqual([]);
    const [visit] = await sql('SELECT hold_expires FROM visits WHERE id = ?', v.id);
    expect(m).toMatchObject({ kind: 'visit_awaiting_deposit', params: { amount: 150_000, expires: visit?.hold_expires } });
    // It has minutes, so it comes before messages about earlier visits.
    ok(await bookDesk(w, at(2, '10:00'), [pick(w.service.cut, w.staff.mira)]));
    await drain();
    const kinds = ok(await w.desk.get(url(w, 'handoffs'))).items.map((x: any) => x.kind);
    expect(kinds).toContain('visit_confirmed');
    expect(kinds[0]).toBe('visit_awaiting_deposit');
    const { link } = ok(await w.desk.post(url(w, `handoffs/${m.id}/compose`)));
    const later = await guest();
    later.visitToken = link.split('#')[1];
    expect(ok(await later.get('/v1/visit-link'))).toMatchObject({ state: 'held', deposit: { required: 150_000 } });
  });

  it('stops once the client says it was sent, a payment is recorded or the hold ends', async () => {
    const [said, paid, over] = [await held(), await held(), await held()];
    await drain();
    for (const v of [said, paid, over]) expect(await messages(v.id)).toHaveLength(1);
    const [late] = await messages(over.id);
    ok(await say(said.client, said.id));
    expect(await messages(said.id)).toEqual([]);
    // Finance found nothing, so the client is asked again.
    ok(await w.finance.post(url(w, `deposits/${said.id}/claim`), { open: false }));
    expect(await messages(said.id)).toHaveLength(1);
    ok(await verify(paid.id, 'BCA-R1', 50_000));
    expect(await messages(paid.id)).toEqual([]);
    await sql('DROP TRIGGER IF EXISTS hold_locked');
    await sql('UPDATE visits SET hold_expires = unixepoch() - 1 WHERE id = ?', over.id);
    expect(await messages(over.id)).toEqual([]);
    expect((await w.desk.post(url(w, `handoffs/${late.id}/compose`))).body.code).toBe('message_outdated');
  });

  it('leaves a client with an account to their own inbox', async () => {
    const c = await account('Intan');
    const id = ok(await bookOnline(w, c, at(++n, '10:00'), [pick(w.service.colour, w.staff.rani)])).visitId as string;
    await drain();
    expect(await messages(id)).toEqual([]);
    const { items } = ok(await c.get('/v1/me/notices'));
    expect(items[0]).toMatchObject({ kind: 'visit_awaiting_deposit', visitId: id });
  });
});

describe('TBL-062 giving back a time that waits for its deposit', () => {
  const release = async (v: { id: string; client: Client }) => {
    const seen = ok(await v.client.get(`/v1/visits/${v.id}`));
    return { seen, answer: await v.client.post(`/v1/bookings/${v.id}/cancel`, { version: seen.version, acceptFee: 0 }) };
  };
  it('costs nothing, also inside the late window, and frees the time at once', async () => {
    const client = await guest();
    const soon = at(1, '10:00');
    const book = (c: Client) => bookOnline(w, c, soon, [pick(w.service.colour, w.staff.rani)]);
    const id = ok(await book(client)).visitId as string;
    const { seen, answer } = await release({ id, client });
    expect(seen).toMatchObject({ state: 'held', canCancel: true, canChange: false, cancellation: { fee: 0 } });
    expect(ok(answer)).toMatchObject({ state: 'cancelled', fee: 0 });
    expect((await book(await guest())).status).toBe(201);
    // It never was a visit, so the practitioner hears nothing.
    await drain();
    expect(await sql("SELECT kind FROM notifications WHERE visit_id = ? AND audience = 'staff'", id)).toEqual([]);
  });

  it('is not possible while money may be on its way', async () => {
    const v = await held();
    ok(await say(v.client, v.id));
    const { seen, answer } = await release(v);
    expect(seen.canCancel).toBe(false);
    expect(answer.body.code).toBe('deposit_claimed');
    const paid = await held();
    ok(await verify(paid.id, 'BCA-P1', 50_000));
    expect(ok(await paid.client.get(`/v1/visits/${paid.id}`)).canCancel).toBe(false);
  });
});

describe('TBL-062 a transfer the client says they sent', () => {
  it('is written down once and shown to finance, and is never counted as money', async () => {
    const v = await held();
    const money = async () => [await sql('SELECT COUNT(*) AS n FROM journals'), await sql('SELECT COUNT(*) AS n FROM tenders'), await balance(w, '2100'), await balance(w, '2900')];
    const before = await money();
    const twice = await Promise.all([say(v.client, v.id), say(v.client, v.id)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(twice.find((r) => r.status === 409)?.body.code).toBe('deposit_claimed');
    expect(await claims(v.id)).toMatchObject([{ amount: 150_000, tender_id: null, closed: 0 }]);
    expect(await money()).toEqual(before);
    const [row] = (await queue()).awaiting.filter((x: any) => x.id === v.id);
    expect(row).toMatchObject({ received: 0, required: 150_000, claimedAt: expect.any(Number) });
    expect(ok(await v.client.get(`/v1/visits/${v.id}`))).toMatchObject({ state: 'held', deposit: { required: 150_000, verified: 0, claimedAt: expect.any(Number) } });
    // Only the check in the bank record confirms the visit. It also closes the claim.
    expect(ok(await verify(v.id, 'BCA-C1')).outcome).toBe('confirmed');
    expect(await claims(v.id)).toMatchObject([{ closed: 1 }]);
    expect((await say(v.client, v.id)).body.code).toBe('hold_ended');
    expect((await balance(w, '2100')) - Number(before[2])).toBe(-150_000);
  });

  it('asks only for the rest after a part payment, and can be said again after the salon found nothing', async () => {
    const v = await held();
    expect(ok(await verify(v.id, 'BCA-C2', 50_000)).outcome).toBe('partial');
    expect(ok(await say(v.client, v.id)).amount).toBe(100_000);
    const path = url(w, `deposits/${v.id}/claim`);
    expect((await w.finance.post(path, { open: false })).status).toBe(200);
    expect((await w.finance.post(path, { open: false })).body.code).toBe('invalid_transition');
    expect((await queue()).awaiting.find((x: any) => x.id === v.id).claimedAt).toBeNull();
    // This time the client called, and the desk writes it down.
    expect((await w.desk.post(path, { open: true })).status).toBe(200);
    expect(await claims(v.id)).toMatchObject([{ closed: 1 }, { closed: 0, actor: `staff:${w.desk.userId}` }]);
  });

  it('stays on the list after the hold ended, so money that did arrive is found and goes to review', async () => {
    const v = await held();
    ok(await say(v.client, v.id));
    const silent = await held();
    pass(60);
    await sql('UPDATE sessions SET expires_at = expires_at + 3600, seen_at = ?', now());
    const ended = (await queue()).claimed;
    expect(ended.map((x: any) => x.id)).not.toContain(silent.id);
    expect(ended.find((x: any) => x.id === v.id)).toMatchObject({ required: 150_000, received: 0, claimedAt: expect.any(Number) });
    expect((await say(silent.client, silent.id)).body.code).toBe('hold_ended');
    expect(ok(await v.client.get(`/v1/visits/${v.id}`))).toMatchObject({ state: 'expired', deposit: { claimedAt: expect.any(Number) } });
    expect(ok(await verify(v.id, 'BCA-C3')).outcome).toBe('review');
    expect((await queue()).claimed.map((x: any) => x.id)).not.toContain(v.id);
  });

  it('is closed to strangers, other roles and other outlets', async () => {
    const v = await held();
    expect((await say(await guest(), v.id)).status).toBe(404);
    const other = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await other.post(url(w, `deposits/${v.id}/claim`, w.other), { open: true })).status).toBe(404);
    for (const c of [w.rani, w.stock, other]) expect((await c.post(url(w, `deposits/${v.id}/claim`), { open: true })).status).toBe(403);
    expect(await claims(v.id)).toEqual([]);
  });
});
