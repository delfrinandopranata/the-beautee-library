import { beforeAll, describe, expect, it } from 'vitest';
import { account, drain, noticesOf } from './desk-helpers.ts';
import { at, bookOnline, contact, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const cut = () => [pick(w.service.cut)];
const base = () => `/v1/branches/${w.branch}/handoffs`;
const waiting = async (visitId: string) => (await w.desk.get(base())).body.items.filter((h: any) => h.visitId === visitId);

describe('the private link of an online booking (TBL-041)', () => {
  it('a guest can come back with the link, and the desk has a message with a link to pass on', async () => {
    const g = await guest();
    const v = (await bookOnline(w, g, at(3, '09:00'), cut())).body;
    // A different browser that holds nothing but the copied link.
    const later = await guest();
    later.visitToken = v.token;
    expect((await later.get('/v1/visit-link')).body.code).toBe(v.code);

    await drain();
    await drain();
    const list = await waiting(v.visitId);
    expect(list).toMatchObject([{ kind: 'visit_confirmed', client: contact().name, contact: 'whatsapp' }]);
    const text = (await w.desk.post(`${base()}/${list[0].id}/compose`)).body;
    const sent = text.link.split('#')[1];
    const again = await guest();
    again.visitToken = sent;
    expect((await again.get('/v1/visit-link')).body.code).toBe(v.code);
    // Preparing the message leaves the link the guest copied in place.
    expect((await later.get('/v1/visit-link')).status).toBe(200);

    for (const table of ['outbox', 'audit', 'visit_events', 'notifications', 'guest_links']) {
      const kept = JSON.stringify(await sql(`SELECT * FROM ${table}`));
      expect(kept).not.toContain(v.token);
      expect(kept).not.toContain(sent);
    }
  });

  it('leaves out clients with an account and guests who want no message', async () => {
    const me = await account('Ayu');
    const own = (await bookOnline(w, me, at(4, '09:00'), cut())).body;
    const g = await guest();
    const start = at(4, '11:00');
    const q = (await g.ask('/v1/availability', { branchId: w.branch, selections: cut(), date: new Date((start + 7 * 3600) * 1000).toISOString().slice(0, 10) })).body.quote;
    const hold = (await g.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${start}` })).body;
    const quiet = (await g.post('/v1/bookings', { holdId: hold.holdId, contact: { ...contact(), preference: 'none' }, policyId: q.policyId, acceptTotal: q.total })).body;
    await drain();
    expect(await waiting(own.visitId)).toEqual([]);
    expect(await waiting(quiet.visitId)).toEqual([]);
    expect((await noticesOf(quiet.visitId)).filter((n) => n.audience === 'desk')).toEqual([]);
  });
});
