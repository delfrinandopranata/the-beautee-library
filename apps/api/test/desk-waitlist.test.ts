import { beforeAll, describe, expect, it } from 'vitest';
import { account, drain } from './desk-helpers.ts';
import { ok, runJobs } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, contact, day, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const path = (p = '') => `/v1/branches/${w.branch}/waitlist${p}`;
const wish = (n: number, extra: object = {}) => ({ selections: [pick(w.service.cut, w.staff.rani)], dateFrom: day(n), dateTo: day(n), contactOk: true, ...extra });
const add = async (n: number, name: string, extra: object = {}) => (await w.desk.post(path(), { ...wish(n), contact: contact(name), ...extra })).body.id as string;
/** Fill every person all day except for one visit that is then cancelled. */
const freed = async (n: number) => {
  const v = (await bookDesk(w, at(n, '10:00'), [pick(w.service.cut, w.staff.rani)])).body;
  return { ...v, cancel: () => w.desk.post(`/v1/branches/${w.branch}/visits/${v.visitId}/close`, { reason: 'salon', version: 2 }) };
};
const offers = (n: number) =>
  sql(
    'SELECT o.id, o.state, o.expires_at, c.name FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id JOIN clients c ON c.id = w.client_id WHERE o.starts >= ? AND o.starts < ? ORDER BY o.rowid',
    at(n, '00:00'),
    at(n + 1, '00:00'),
  );

describe('waitlist offers (TBL-038)', () => {
  it('offers a freed time to the first in line, and a decline or expiry passes it on', async () => {
    await add(5, 'Afternoon only', { minuteFrom: 13 * 60, minuteTo: 18 * 60 });
    await add(5, 'First');
    await add(5, 'Second');
    await add(5, 'Third');
    const v = await freed(5);
    await v.cancel();
    await drain();
    expect((await offers(5)).map((o) => [o.name, o.state])).toEqual([['First', 'open']]);
    const first = (await offers(5))[0];
    expect((await w.desk.post(`/v1/branches/${w.branch}/offers/${first.id}/decline`)).status).toBe(200);
    await drain();
    expect((await offers(5)).map((o) => [o.name, o.state])).toEqual([
      ['First', 'declined'],
      ['Second', 'open'],
    ]);
    // Nobody answers, so the time runs out.
    const second = (await offers(5))[1];
    await drain(second.expires_at + 1);
    await drain(second.expires_at + 2);
    expect((await offers(5)).map((o) => [o.name, o.state])).toEqual([
      ['First', 'declined'],
      ['Second', 'expired'],
      ['Third', 'open'],
    ]);
    // Both keep their place in line for other times.
    expect((await w.desk.get(path())).body.items.filter((e: any) => ['First', 'Second'].includes(e.client)).map((e: any) => e.state)).toEqual(['waiting', 'waiting']);
  });

  it('an offer guarantees nothing until it is accepted', async () => {
    const me = await account('Wulan');
    expect((await me.post('/v1/waitlist', { branchId: w.branch, ...wish(7) })).status).toBe(201);
    const v = await freed(7);
    await v.cancel();
    await drain();
    const mine = (await me.get('/v1/me/waitlist')).body.items[0];
    expect(mine.offer.starts).toBe(at(7, '10:00'));
    expect((await sql("SELECT COUNT(*) AS n FROM visits WHERE starts = ? AND state IN ('held','confirmed')", at(7, '10:00')))[0].n).toBe(0);
    // Someone else books the time first.
    expect((await bookDesk(w, at(7, '10:00'), [pick(w.service.cut, w.staff.rani)])).status).toBe(201);
    const o = (await me.get(`/v1/offers/${mine.offer.id}`)).body;
    const r = await me.post(`/v1/offers/${o.id}/accept`, { acceptTotal: o.total, policyId: o.policyId });
    expect(r.body).toEqual({ taken: true });
    expect((await me.get('/v1/me/waitlist')).body.items[0]).toMatchObject({ state: 'waiting', offer: null });
  });

  it('a client who joins again changes their wishes and keeps their turn, so one visit brings one offer', async () => {
    const me = await account('Sekali');
    const join = (n: number, to = n, service = w.service.cut) => me.post('/v1/waitlist', { branchId: w.branch, ...wish(n), dateTo: day(to), selections: [pick(service)] });
    const first = (await join(20)).body;
    const [{ created_at }] = await sql('SELECT created_at FROM waitlist WHERE id = ?', first.id);
    const again = await join(20, 21);
    expect([again.status, again.body]).toEqual([200, { id: first.id, updated: true }]);
    expect(await sql('SELECT date_to, created_at, version FROM waitlist WHERE client_id = ?', me.clientId)).toEqual([{ date_to: day(21), created_at, version: 2 }]);
    // Other dates or another service are another wish.
    expect((await join(25)).body.updated).toBe(false);
    expect((await join(20, 20, w.service.colour)).body.updated).toBe(false);
    const again2 = { ...wish(20), selections: [pick(w.service.cut)], clientId: me.clientId };
    expect((await w.desk.post(path(), again2)).body.code).toBe('already_waiting');
    // An open offer is answered first.
    await sql("UPDATE waitlist SET state = 'offered' WHERE id = ?", first.id);
    expect((await join(20)).body.code).toBe('offer_waiting');
    await sql("UPDATE waitlist SET state = 'closed' WHERE client_id = ?", me.clientId);
  });

  it('wishes change without losing the turn, by the client and at the desk', async () => {
    const me = await account('Ganti');
    const { id } = (await me.post('/v1/waitlist', { branchId: w.branch, ...wish(30) })).body;
    const when = (n: number, extra: object = {}) => ({
      dateFrom: day(n),
      dateTo: day(n + 1),
      minuteFrom: 720,
      minuteTo: 1020,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      version: 1,
      ...extra,
    });
    const mine = (c: typeof me, body: object) => c.put(`/v1/me/waitlist/${id}`, body);
    const [before] = await sql('SELECT created_at FROM waitlist WHERE id = ?', id);
    expect((await mine(me, when(33))).status).toBe(200);
    expect((await sql('SELECT date_from, minute_from, created_at, version, preferred_staff_id FROM waitlist WHERE id = ?', id))[0]).toEqual({
      date_from: day(33),
      minute_from: 720,
      created_at: before.created_at,
      version: 2,
      preferred_staff_id: w.staff.rani,
    });
    expect((await mine(me, when(34))).body.code).toBe('stale_version');
    expect((await mine(me, when(34, { version: 2, dateTo: day(33) }))).body.code).toBe('date_order');
    expect((await mine(await account('Bukan'), when(34, { version: 2 }))).status).toBe(404);
    // The desk may change the services too.
    const change = (body: object, by = w.desk) => by.put(path(`/${id}`), { selections: [pick(w.service.colour)], ...when(36), ...body });
    expect((await change({ version: 1 })).body.code).toBe('stale_version');
    expect((await change({ version: 2 })).status).toBe(200);
    const listed = (await w.desk.get(path())).body.items.find((e: any) => e.id === id);
    expect(listed).toMatchObject({ dateFrom: day(36), version: 3, staff: null, at: before.created_at });
    expect(listed.selections[0].serviceId).toBe(w.service.colour);
    // Not onto a second place for the same thing, and not while an offer is open.
    ok(await me.post('/v1/waitlist', { branchId: w.branch, ...wish(40) }));
    expect((await change({ ...when(40), version: 3, selections: [pick(w.service.cut)] })).body.code).toBe('already_waiting');
    await sql("UPDATE waitlist SET state = 'offered' WHERE id = ?", id);
    expect((await change({ version: 3 })).body.code).toBe('offer_waiting');
    await sql("UPDATE waitlist SET state = 'closed' WHERE client_id = ?", me.clientId);
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'waitlist.change' AND target = ?", id))[0].n).toBe(2);
  });

  it('accepting books the visit once, through the private link the desk passed on', async () => {
    await add(9, 'Guest without account');
    const v = await freed(9);
    await v.cancel();
    await drain();
    const handoff = (await w.desk.get(`/v1/branches/${w.branch}/handoffs`)).body.items.find((h: any) => h.kind === 'waitlist_offer' && h.starts === at(9, '10:00'));
    const text = (await w.desk.post(`/v1/branches/${w.branch}/handoffs/${handoff.id}/compose`)).body;
    expect(text.link).toMatch(/^\/offer#[\w-]{43}$/);
    const c = await guest();
    c.visitToken = text.link.split('#')[1];
    const o = (await c.get('/v1/offer-link')).body;
    expect(o).toMatchObject({ state: 'open', starts: at(9, '10:00'), total: 180_000 });
    const accept = (k: string, total = o.total) => c.post(`/v1/offers/${o.id}/accept`, { acceptTotal: total, policyId: o.policyId }, k);
    expect((await accept(key(), 1)).body.code).toBe('quote_changed');
    const k = key();
    const [a, b] = [await accept(k), await accept(k)];
    expect([a.status, b.status, b.body.visitId]).toEqual([201, 200, a.body.visitId]);
    expect((await accept(key())).body.code).toBe('offer_over');
    expect((await sql('SELECT source, state FROM visits WHERE id = ?', a.body.visitId))[0]).toEqual({ source: 'waitlist', state: 'confirmed' });
    // The offer link opens nothing else.
    expect((await c.get(`/v1/visits/${a.body.visitId}`)).status).toBe(404);
    const stranger = await guest();
    expect((await stranger.post(`/v1/offers/${o.id}/decline`)).status).toBe(404);
  });

  it('someone who books what they waited for leaves the list, and their open offer goes to the next', async () => {
    const [me, other] = [await account('Sendiri'), await account('Sesudah')];
    const join = (c: typeof me, n: number, extra: object = {}) => c.post('/v1/waitlist', { branchId: w.branch, ...wish(n), ...extra });
    const mine = async () => (await me.get('/v1/me/waitlist')).body.items.map((e: any) => e.dateFrom);
    ok(await join(me, 14));
    ok(await join(other, 14));
    // Another day, and the same day at hours that the visit is not in, are still open wishes.
    ok(await join(me, 15));
    const v = await freed(14);
    await v.cancel();
    await drain();
    expect((await offers(14)).map((o) => o.state)).toEqual(['open']);
    ok(await bookOnline(w, me, at(14, '14:00'), [pick(w.service.cut, w.staff.rani)]));
    await drain();
    await drain();
    expect(await mine()).toEqual([day(15)]);
    const [first, second, ...more] = await offers(14);
    expect([first.state, second.state, more.length]).toEqual(['declined', 'open', 0]);
    expect((await other.get('/v1/me/waitlist')).body.items[0].offer.starts).toBe(at(14, '10:00'));
    ok(await join(me, 16, { minuteFrom: 9 * 60, minuteTo: 12 * 60 }));
    ok(await bookOnline(w, me, at(16, '15:00'), [pick(w.service.cut, w.staff.rani)]));
    await drain();
    expect(await mine()).toEqual([day(15), day(16)]);
  });

  it('a time that was only held is offered to someone who joined meanwhile', async () => {
    const hold = async (n: number) => {
      const c = await guest();
      const selections = [pick(w.service.cut, w.staff.rani)];
      const { quote } = (await c.ask('/v1/availability', { branchId: w.branch, selections, date: day(n) })).body;
      const held = ok(await c.post('/v1/holds', { branchId: w.branch, quoteId: quote.id, offerId: `at_${at(n, '10:00')}` }));
      return { c, id: held.holdId as string };
    };
    // Nobody joined because of this one.
    await add(27, 'Sebelum');
    await sql('UPDATE waitlist SET created_at = created_at - 60 WHERE date_from = ?', day(27));
    const early = await hold(27);
    ok(await early.c.post(`/v1/holds/${early.id}/release`));
    const later = await hold(18);
    await add(18, 'Selagi Ditahan');
    ok(await later.c.post(`/v1/holds/${later.id}/release`));
    const lapsed = await hold(19);
    await add(19, 'Selagi Ditahan');
    await sql('DROP TRIGGER IF EXISTS hold_locked');
    await sql('UPDATE visits SET hold_expires = ? WHERE id = ?', now() - 120, lapsed.id);
    await runJobs();
    await drain();
    expect(await offers(27)).toEqual([]);
    expect((await offers(18)).map((o) => [o.name, o.state])).toEqual([['Selagi Ditahan', 'open']]);
    expect((await offers(19)).map((o) => [o.name, o.state])).toEqual([['Selagi Ditahan', 'open']]);
  });

  it('taking an offer can move the visit someone already has, with its price and deposit', async () => {
    const me = await account('Pindah');
    const { visitId } = ok(await bookOnline(w, me, at(24, '14:00'), [pick(w.service.cut, w.staff.rani)])) as { visitId: string };
    await drain();
    ok(await me.post('/v1/waitlist', { branchId: w.branch, ...wish(23) }));
    const v = await freed(23);
    await v.cancel();
    await drain();
    const offer = (await me.get('/v1/me/waitlist')).body.items[0].offer;
    const seen = ok(await me.get(`/v1/offers/${offer.id}`));
    expect(seen.movable).toMatchObject({ visitId, starts: at(24, '14:00') });
    expect((await me.post(`/v1/offers/${offer.id}/move`, { visitId: v.visitId, version: 2 })).body.code).toBe('change_window_closed');
    expect((await me.post(`/v1/offers/${offer.id}/move`, { visitId, version: 99 })).body.code).toBe('stale_version');
    expect((await (await guest()).post(`/v1/offers/${offer.id}/move`, { visitId, version: seen.movable.version })).status).toBe(404);
    expect(ok(await me.post(`/v1/offers/${offer.id}/move`, { visitId, version: seen.movable.version }))).toMatchObject({ taken: false, visitId });
    await drain();
    expect(await sql("SELECT id, starts, state FROM visits WHERE client_id = ? AND state = 'confirmed'", me.clientId)).toEqual([
      { id: visitId, starts: at(23, '10:00'), state: 'confirmed' },
    ]);
    expect(await sql('SELECT o.state, w.state AS entry FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id WHERE o.id = ?', offer.id)).toEqual([
      { state: 'claimed', entry: 'claimed' },
    ]);
  });

  it('a guest leaves the list through the link of an offer', async () => {
    await add(22, 'Tidak Lagi');
    const v = await freed(22);
    await v.cancel();
    await drain();
    const handoff = (await w.desk.get(`/v1/branches/${w.branch}/handoffs`)).body.items.find((h: any) => h.kind === 'waitlist_offer' && h.starts === at(22, '10:00'));
    const c = await guest();
    c.visitToken = ok(await w.desk.post(`/v1/branches/${w.branch}/handoffs/${handoff.id}/compose`)).link.split('#')[1];
    const o = ok(await c.get('/v1/offer-link'));
    expect(o.waiting).toBe(true);
    expect((await (await guest()).post(`/v1/offers/${o.id}/leave`)).status).toBe(404);
    ok(await c.post(`/v1/offers/${o.id}/leave`));
    expect(ok(await c.get('/v1/offer-link'))).toMatchObject({ state: 'declined', waiting: false });
    expect((await w.desk.get(path())).body.items.some((e: any) => e.client === 'Tidak Lagi')).toBe(false);
  });

  it('a manual offer respects the order unless a reason is given', async () => {
    await add(11, 'Early bird');
    const late = await add(11, 'Late bird');
    const send = (extra: object = {}) => w.desk.post(path(`/${late}/offer`), { start: at(11, '09:00'), version: 1, ...extra });
    expect((await w.desk.get(path(`/${late}/times?date=${day(11)}`))).body.slots[0].start).toBe(at(11, '09:00'));
    expect((await send()).body.code).toBe('earlier_in_line');
    expect((await send({ skipReason: 'agreed_by_phone' })).status).toBe(201);
    expect((await send({ skipReason: 'agreed_by_phone' })).body.code).toBe('stale_version');
  });

  it('needs permission to contact, and an address to do it with', async () => {
    const c = await guest();
    const body = { branchId: w.branch, ...wish(12), contact: contact('Nia') };
    expect((await c.post('/v1/waitlist', { ...body, contactOk: false })).status).toBe(422);
    expect((await c.post('/v1/waitlist', { ...body, contact: { ...contact('Nia'), preference: 'none' } })).body.code).toBe('waitlist_needs_contact');
    expect((await c.post('/v1/waitlist', { ...body, dateFrom: day(13) })).body.code).toBe('date_order');
    expect((await c.post('/v1/waitlist', body)).status).toBe(201);
  });

  it('is closed to other outlets and other clients', async () => {
    const outsider = await member('ubudw', [{ role: 'reception', branchId: w.other }]);
    const entry = (await sql("SELECT id FROM waitlist WHERE state = 'waiting' LIMIT 1"))[0].id;
    expect((await outsider.get(path())).status).toBe(403);
    expect((await outsider.post(`/v1/branches/${w.other}/waitlist/${entry}/close`)).status).toBe(404);
    const me = await account('Orang');
    const { contactOk: _, ...other } = { ...wish(12), version: 1 };
    expect((await outsider.put(`/v1/branches/${w.other}/waitlist/${entry}`, other)).status).toBe(404);
    expect((await me.post(`/v1/me/waitlist/${entry}/leave`)).status).toBe(404);
    expect(now()).toBeGreaterThan(0);
  });
});
