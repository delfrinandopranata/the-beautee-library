import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { runScheduled } from '../src/core/jobs.ts';
import { at, bookDesk, bookOnline, contact, day, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});

const visitsAt = async (start: number) => (await sql("SELECT COUNT(*) AS n FROM visits WHERE starts = ? AND state = 'confirmed'", start))[0].n;

describe('catalog and quotes', () => {
  it('publishes only live services of open outlets', async () => {
    const c = await guest();
    const cat = (await c.get('/v1/catalog?branch=kemang')).body;
    expect(cat.services.map((s: any) => s.slug).sort()).toEqual(['potong-rambut', 'warna-rambut']);
    expect(cat.specialists).toEqual([]);
  });
  it('prices options on the server and rejects incompatible ones', async () => {
    const c = await guest();
    const ask = (o: string[]) => c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.colour, null, o)], date: day(2) });
    const long = (await ask([w.option.long as string])).body.quote;
    expect([long.total, long.minutes]).toEqual([350_000, 105]);
    expect((await ask([w.option.gloss as string, w.option.toner as string])).body.code).toBe('options_incompatible');
  });
});

describe('holds and confirmation', () => {
  it('books the documented colour visit with every claim', async () => {
    const c = await guest();
    const b = await bookOnline(w, c, at(3, '09:00'), [pick(w.service.colour, w.staff.rani)]);
    expect(b.status).toBe(201);
    const claims = await sql(
      'SELECT r.kind, SUM(c.ends - c.starts) / 60 AS m FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.visit_id = ? GROUP BY r.kind ORDER BY r.kind',
      b.body.visitId,
    );
    expect(claims).toEqual([
      { kind: 'basin', m: 10 },
      { kind: 'chair', m: 100 },
      { kind: 'person', m: 60 },
    ]);
    const seen = (await c.get('/v1/visit-link')).body;
    expect(seen).toMatchObject({ code: b.body.code, state: 'confirmed', total: 300_000, branch: { timeZone: 'Asia/Jakarta' } });
  });
  it('gives the last unit to exactly one of many simultaneous clients', async () => {
    const start = at(4, '10:00');
    const people = await Promise.all(Array.from({ length: 6 }, () => guest()));
    const results = await Promise.all(people.map((c) => bookOnline(w, c, start, [pick(w.service.cut, w.staff.rani)])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.code).toMatch(/resource_conflict|slot_unavailable/);
    expect(await visitsAt(start)).toBe(1);
  });
  it('replays an identical retry and refuses a changed one', async () => {
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(5) })).body.quote;
    const h = (await c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${at(5, '11:00')}` })).body;
    const k = key();
    const body = { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total };
    const first = await c.post('/v1/bookings', body, k);
    const again = await c.post('/v1/bookings', body, k);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body).toEqual(first.body);
    expect((await c.post('/v1/bookings', { ...body, note: 'x' }, k)).body.code).toBe('key_reused');
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'visit.confirmed' AND payload LIKE ?", `%${h.holdId}%`))[0].n).toBe(1);
    // The stored copy of a response that carries a link is encrypted.
    expect((await sql('SELECT response FROM idempotency WHERE key = ?', k))[0].response).toMatch(/^enc:/);
  });
  it('an expired hold frees the time without a job and cannot be confirmed', async () => {
    const start = at(6, '09:00');
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.mira)], date: day(6) })).body.quote;
    const h = (await c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${start}` })).body;
    expect((await bookOnline(w, await guest(), start, [pick(w.service.cut, w.staff.mira)])).status).toBe(409);
    await sql('DROP TRIGGER hold_locked');
    await sql('UPDATE visits SET hold_expires = unixepoch() - 1 WHERE id = ?', h.holdId);
    expect((await c.post('/v1/bookings', { holdId: h.holdId, contact: contact(), policyId: q.policyId, acceptTotal: q.total })).body.code).toBe('hold_expired');
    expect((await bookOnline(w, await guest(), start, [pick(w.service.cut, w.staff.mira)])).status).toBe(201);
  });
  it('a scheduled run dated ahead leaves a live hold alone, and closes it once it has ended', async () => {
    const start = at(7, '09:00');
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.mira)], date: day(7) })).body.quote;
    const h = (await c.post('/v1/holds', { branchId: w.branch, quoteId: q.id, offerId: `at_${start}` })).body;
    const state = async () => (await sql('SELECT state FROM visits WHERE id = ?', h.holdId))[0].state;
    // One job runs at a time, so this gives each of them its turn.
    const allJobs = async () => {
      for (let i = 1; i <= 40; i++) await runScheduled(env, { waitUntil: () => {} }, now() + i * 300);
    };
    await allJobs();
    expect(await state()).toBe('held');
    await sql('DROP TRIGGER IF EXISTS hold_locked');
    await sql('UPDATE visits SET hold_expires = unixepoch() - 120 WHERE id = ?', h.holdId);
    await allJobs();
    expect(await state()).toBe('expired');
  });
  it('limits how many times one visitor can hold', async () => {
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(20) })).body;
    const hold = (i: number) => c.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId: q.slots[i].offerId });
    expect([(await hold(0)).status, (await hold(4)).status]).toEqual([201, 201]);
    expect((await hold(8)).body.code).toBe('too_many_holds');
  });
  it('refuses a quote whose price changed or was tampered with', async () => {
    const c = await guest();
    const q = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(7) })).body.quote;
    const forged = `${btoa(JSON.stringify({ b: w.branch, s: [], v: [], t: 0, m: 0, p: null, d: 0, x: 9e9 }))}.${q.id.split('.')[1]}`;
    expect((await c.post('/v1/holds', { branchId: w.branch, quoteId: forged, offerId: `at_${at(7, '09:00')}` })).body.code).toBe('quote_invalid');
  });
});

describe('scheduling rules', () => {
  it('uses the stylist during processing but not the chair', async () => {
    const start = at(8, '09:00');
    expect((await bookDesk(w, start, [pick(w.service.colour, w.staff.rani)], { pins: [w.unit.chair1] })).status).toBe(201);
    const free = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.colour, w.staff.mira)], date: day(8) });
    // The single basin is busy 10:00-10:10, so a 09:00 start for a second client is impossible while 09:15 works.
    const starts = free.body.slots.map((s: any) => s.start);
    expect(starts).not.toContain(start);
    expect(starts).toContain(at(8, '09:15'));
  });
  it('a break in the middle of a service rejects the slot', async () => {
    const date = day(9);
    await w.manager.post(`/v1/branches/${w.branch}/team/${w.staff.rani}/exceptions`, {
      date,
      entries: [
        { kind: 'work', starts: 540, ends: 1080 },
        { kind: 'break', starts: 600, ends: 630 },
      ],
    });
    const r = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.rani)], date });
    const starts = r.body.slots.map((s: any) => s.start);
    expect(starts).toContain(at(9, '09:00'));
    expect(starts).not.toContain(at(9, '09:15'));
    expect(starts).toContain(at(9, '10:30'));
  });
  it('closing one of two chairs halves capacity and lists affected visits', async () => {
    const start = at(10, '09:00');
    await bookDesk(w, start, [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] });
    const block = await w.manager.post(`/v1/branches/${w.branch}/blocks`, {
      resourceId: w.unit.chair1,
      kind: 'maintenance',
      starts: start,
      ends: at(10, '18:00'),
      reason: 'Hydraulic leak',
    });
    expect(block.body.affected).toHaveLength(1);
    expect((await bookDesk(w, at(10, '12:00'), [pick(w.service.cut, w.staff.rani)])).status).toBe(201);
    expect((await bookDesk(w, at(10, '12:00'), [pick(w.service.cut, w.staff.mira)])).body.code).toBe('slot_unavailable');
    expect((await w.desk.get(`/v1/branches/${w.branch}/interventions`)).body.items).toHaveLength(1);
  });
  it('a holiday closes only that outlet and flags its visits', async () => {
    await bookDesk(w, at(11, '09:00'), [pick(w.service.cut)]);
    const r = await w.manager.post(`/v1/branches/${w.branch}/closures`, { dateFrom: day(11), dateTo: day(11), reasonId: 'Libur', reasonEn: 'Holiday' });
    expect(r.body.affected).toHaveLength(1);
    const a = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(11) });
    expect(a.body.slots).toEqual([]);
    expect(a.body.next.length).toBeGreaterThan(0);
    expect((await sql('SELECT COUNT(*) AS n FROM branch_closures WHERE branch_id = ?', w.other))[0].n).toBe(0);
  });
  it('an expired skill blocks new slots and flags later visits', async () => {
    await bookDesk(w, at(13, '09:00'), [pick(w.service.colour, w.staff.mira)]);
    await w.manager.put(`/v1/branches/${w.branch}/team/${w.staff.mira}/skills`, {
      skills: [
        { serviceId: w.service.colour, validFrom: '2024-01-01', validTo: day(12) },
        { serviceId: w.service.cut, validFrom: '2024-01-01' },
      ],
    });
    const r = await w.desk.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.colour, w.staff.mira)], date: day(14) });
    expect(r.body.slots).toEqual([]);
    expect((await sql("SELECT COUNT(*) AS n FROM interventions WHERE reason = 'skill'"))[0].n).toBe(1);
  });
  it('keeps travel time between outlets for a shared person', async () => {
    await w.owner.post(`/v1/branches/${w.other}/team/${w.staff.rani}/assign`, { active: true });
    const start = at(15, '12:00');
    expect((await bookDesk(w, start, [pick(w.service.cut, w.staff.rani)])).status).toBe(201);
    const v = (await sql('SELECT id FROM visits WHERE starts = ?', start))[0].id;
    await sql(
      "INSERT INTO visits (id, branch_id, code, source, state, starts, ends, hold_expires, holder, quote_total, quote_max, price_state, created_by) SELECT 'vis_x', ?, 'ZZZZZZ', source, 'held', starts, ends, unixepoch() + 100, 'x', 1, 1, 'agreed', 'x' FROM visits WHERE id = ?",
      w.other,
      v,
    );
    await sql(
      "INSERT INTO visit_items SELECT 'itm_x', 'vis_x', ?, 0, service_id, service_version_id, options, staff_id, NULL, starts, ends, price, price_max, price_type, title_id, title_en FROM visit_items WHERE visit_id = ?",
      w.other,
      v,
    );
    const claim = (from: number) =>
      sql(
        "INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) VALUES (?, ?, 'vis_x', 'itm_x', ?, ?, ?)",
        `clm_${from}`,
        w.other,
        w.staff.rani,
        from,
        from + 600,
      );
    await expect(claim(at(15, '13:30'))).rejects.toThrow(/resource_conflict/);
    await claim(at(15, '14:00'));
    await expect(
      sql("INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) VALUES ('clm_c', ?, 'vis_x', 'itm_x', ?, 1, 2)", w.other, w.unit.chair1),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
  it('books two services as one itinerary or not at all', async () => {
    const r = await bookDesk(w, at(16, '09:00'), [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)]);
    expect(r.status).toBe(201);
    const items = await sql('SELECT starts, ends FROM visit_items WHERE visit_id = ? ORDER BY seq', r.body.visitId);
    expect(items[1].starts - items[0].ends).toBe(300);
    const n = (await sql('SELECT COUNT(*) AS n FROM visits'))[0].n;
    expect((await bookDesk(w, at(16, '15:30'), [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)])).status).toBe(409);
    expect((await sql('SELECT COUNT(*) AS n FROM visits'))[0].n).toBe(n);
  });
});

describe('changes', () => {
  it('a failed move leaves the visit fully reserved, and stale edits conflict', async () => {
    const a = (await bookDesk(w, at(17, '09:00'), [pick(w.service.cut, w.staff.rani)])).body;
    await bookDesk(w, at(17, '11:00'), [pick(w.service.cut, w.staff.rani)]);
    const move = (start: number, version: number) =>
      w.desk.post(`/v1/branches/${w.branch}/visits/${a.visitId}/move`, { start, version, staffIds: [w.staff.rani], reason: 'Client asked' });
    expect((await move(at(17, '11:00'), 2)).body.code).toBe('slot_unavailable');
    expect((await sql('SELECT COUNT(*) AS n FROM claims WHERE visit_id = ?', a.visitId))[0].n).toBe(2);
    expect((await move(at(17, '13:00'), 2)).status).toBe(200);
    expect((await move(at(17, '15:00'), 2)).body.code).toBe('stale_version');
  });
  it('a client move swaps the private link', async () => {
    const c = await guest();
    const b = await bookOnline(w, c, at(18, '09:00'), [pick(w.service.cut)]);
    const old = c.visitToken;
    const m = await c.post(`/v1/bookings/${b.body.visitId}/move`, { start: at(18, '12:00'), version: 2 });
    expect(m.status).toBe(200);
    expect((await c.get('/v1/visit-link')).body.code).toBe('link_invalid');
    c.visitToken = m.body.token;
    expect((await c.get('/v1/visit-link')).body.starts).toBe(at(18, '12:00'));
    const stranger = await guest();
    stranger.visitToken = old;
    expect((await stranger.post(`/v1/bookings/${b.body.visitId}/cancel`, { version: 3, acceptFee: 0 })).status).toBe(404);
  });
  it('cancelling twice records one cancellation', async () => {
    const c = await guest();
    const b = await bookOnline(w, c, at(19, '09:00'), [pick(w.service.cut)]);
    const cancel = () => c.post(`/v1/bookings/${b.body.visitId}/cancel`, { version: 2, acceptFee: 0 });
    const both = await Promise.all([cancel(), cancel()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'visit.cancelled' AND payload LIKE ?", `%${b.body.visitId}%`))[0].n).toBe(1);
  });
  it('turning online booking off stops new holds but not the desk', async () => {
    const off = (enabled: boolean) => w.owner.put(`/v1/branches/${w.branch}/features`, { feature: 'online_booking', enabled });
    await off(false);
    expect((await bookOnline(w, await guest(), at(21, '09:00'), [pick(w.service.cut)])).body.code).toBe('online_booking_off');
    expect((await bookDesk(w, at(21, '09:00'), [pick(w.service.cut)])).status).toBe(201);
    await off(true);
  });
  it('retiring a service stops sales and keeps the old title', async () => {
    const b = (await bookDesk(w, at(22, '09:00'), [pick(w.service.colour)])).body;
    await w.owner.patch(`/v1/services/${w.service.colour}`, { status: 'retired' });
    expect((await bookDesk(w, at(22, '14:00'), [pick(w.service.colour)])).body.code).toBe('service_unavailable');
    expect((await w.desk.get(`/v1/branches/${w.branch}/visits/${b.visitId}`)).body.items[0].title.en).toBe('Hair colour');
  });
});

describe('isolation', () => {
  it('another outlet cannot read or change visits', async () => {
    const outsider = await member('outsider', [{ role: 'reception', branchId: w.other }]);
    const v = (await sql("SELECT id FROM visits WHERE branch_id = ? AND state = 'confirmed' LIMIT 1", w.branch))[0].id;
    expect((await outsider.get(`/v1/branches/${w.branch}/visits/${v}`)).status).toBe(403);
    expect((await outsider.get(`/v1/branches/${w.other}/visits/${v}`)).status).toBe(404);
    expect((await outsider.post(`/v1/branches/${w.other}/visits/${v}/arrive`, { verified: 'code' })).status).toBe(404);
    expect((await w.rani.get(`/v1/branches/${w.branch}/visits/${v}`)).status).toBe(403);
  });
});
