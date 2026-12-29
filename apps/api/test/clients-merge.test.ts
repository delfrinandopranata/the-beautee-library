import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { openDrawer } from './finance-helpers.ts';
import { at, bookDesk, contact, key, member, pick, sql, type World, world } from './helpers.ts';
import { ok, paidVisit, past, refusal, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
});
const search = (c: World['desk'], q: string, extra: object = {}) => c.ask(url(w, 'clients/search'), { q, ...extra });

describe('TBL-081 client directory', () => {
  it('finds clients of the outlet by name and phone, and shows spending only to roles that may see it', async () => {
    const v = await past(w, 20, { name: 'Laras Putri', phone: '+62 813 7000 1111' });
    expect(ok(await search(w.desk, 'laras')).items.map((i: any) => i.id)).toEqual([v.clientId]);
    expect(ok(await search(w.desk, '0813 7000 1111')).items.map((i: any) => i.id)).toEqual([v.clientId]);
    const desk = ok(await w.desk.get(url(w, `clients/${v.clientId}`)));
    const manager = ok(await w.manager.get(url(w, `clients/${v.clientId}`)));
    expect(desk.name).toBe('Laras Putri');
    expect(desk.spend).toBeNull();
    expect(manager.spend).not.toBeNull();
    expect(JSON.stringify(desk)).not.toMatch(/care|allerg/i);
    expect(await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'client.view' AND target = ?", v.clientId)).toEqual([{ n: 2 }]);
  });

  it('refuses roles without the permission and other outlets', async () => {
    const v = await past(w, 5, { name: 'Wulan' });
    for (const c of [w.rani, w.stock, w.finance]) expect((await c.get(url(w, `clients/${v.clientId}`))).status).toBe(403);
    const elsewhere = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await elsewhere.get(url(w, `clients/${v.clientId}`))).status).toBe(403);
    expect((await elsewhere.get(url(w, `clients/${v.clientId}`, w.other))).status).toBe(404);
  });

  it('writes down a client who has not booked, for this outlet only and without a yes to promotions', async () => {
    const person = { contact: { name: 'Belum Pesan', phone: '+62 811 5555 0909', email: '', preference: 'whatsapp' }, locale: 'en' };
    const path = `/v1/branches/${w.branch}/clients`;
    expect((await w.finance.post(path, person)).status).toBe(403);
    expect((await w.desk.post(`/v1/branches/${w.other}/clients`, person)).status).toBe(403);
    expect((await w.desk.post(path, { ...person, contact: { ...person.contact, phone: '12' } })).status).toBe(422);
    const { id } = ok(await w.desk.post(path, person));
    const list = ok(await w.desk.ask(`${path}/search`, { q: 'Belum Pesan' })).items;
    expect(list).toMatchObject([{ id, visits: 0, marketing: false }]);
    expect(ok(await w.owner.ask(`/v1/branches/${w.other}/clients/search`, { q: 'Belum Pesan' })).items).toEqual([]);
    // Reception finds them by name when they call to book.
    expect(ok(await w.desk.ask(`/v1/branches/${w.branch}/desk/find`, { q: 'belum' })).clients).toMatchObject([{ id, here: true, visits: 0 }]);
    expect(await sql("SELECT detail FROM audit WHERE action = 'client.add' AND target = ?", id)).toHaveLength(1);
  });

  it('keeps tags and everyday notes, and refuses an update based on an old copy', async () => {
    const v = await past(w, 5, { name: 'Ayu' });
    ok(await w.desk.put(url(w, `clients/${v.clientId}/tags`), { tags: ['VIP', 'pagi'] }));
    ok(await w.desk.post(url(w, `clients/${v.clientId}/notes`), { body: 'Suka teh melati' }));
    const p = ok(await w.desk.get(url(w, `clients/${v.clientId}`)));
    expect(p.tags.sort()).toEqual(['pagi', 'vip']);
    expect(p.notes[0].body).toBe('Suka teh melati');
    const change = { ...contact('Ayu Lestari'), locale: 'id', version: p.version };
    ok(await w.desk.put(url(w, `clients/${v.clientId}`), change));
    expect((await w.desk.put(url(w, `clients/${v.clientId}`), change)).body.code).toBe('stale_version');
  });
});

describe('TBL-081 duplicates and merge', () => {
  it('never merges two people who share a phone: they are only suggested, and the suggestion can be dismissed', async () => {
    const a = await past(w, 30, { name: 'Ibu Ratna', phone: '0815 2222 3333' });
    const b = await past(w, 10, { name: 'Anak Ratna', phone: '+62 815-2222-3333' });
    expect(a.clientId).not.toBe(b.clientId);
    const pair = (r: any) => r.items.find((p: any) => [p.a.id, p.b.id].sort().join() === [a.clientId, b.clientId].sort().join());
    expect(pair(ok(await w.manager.get(url(w, 'duplicates')))).why).toContain('phone');
    expect((await w.desk.get(url(w, 'duplicates'))).status).toBe(403);
    ok(await w.manager.post(url(w, 'duplicates/dismiss'), { a: a.clientId, b: b.clientId }));
    expect(pair(ok(await w.manager.get(url(w, 'duplicates'))))).toBeUndefined();
    expect(await sql('SELECT COUNT(*) AS n FROM clients WHERE id IN (?, ?) AND merged_into IS NULL', a.clientId, b.clientId)).toEqual([{ n: 2 }]);
  });

  it('moves history and money, keeps where each consent came from, and says what moved', async () => {
    const from = await paidVisit(w, at(4, '10:00'));
    const into = await past(w, 60, { name: 'Dewi S' });
    ok(await w.desk.post(url(w, `clients/${from.clientId}/marketing`), { granted: true, how: 'in_person' }));
    ok(await w.desk.post(url(w, `clients/${into.clientId}/marketing`), { granted: false, how: 'phone' }));
    const before = await sql('SELECT id, purpose, granted, document, origin_client_id, at FROM consents WHERE client_id = ? ORDER BY id', from.clientId);
    const preview = ok(await w.manager.get(url(w, `merge-preview?from=${from.clientId}&into=${into.clientId}`)));
    const body = { from: from.clientId, into: into.clientId, fromVersion: preview.from.version, intoVersion: preview.into.version, reason: 'Orang yang sama' };
    expect((await w.desk.post(url(w, 'merges'), body)).status).toBe(403);
    await sql("UPDATE clients SET found_by = CASE id WHEN ? THEN 'maps' ELSE 'unsaid' END WHERE id IN (?, ?)", from.clientId, from.clientId, into.clientId);
    const k = key();
    const first = await w.manager.post(url(w, 'merges'), body, k);
    expect(first.status).toBe(201);
    expect((await w.manager.post(url(w, 'merges'), body, k)).body).toEqual(first.body);
    expect((await w.manager.post(url(w, 'merges'), body)).status).toBe(404);
    for (const row of before) {
      const [now] = await sql('SELECT id, purpose, granted, document, origin_client_id, at, client_id FROM consents WHERE id = ?', row.id);
      expect(now).toEqual({ ...row, client_id: into.clientId });
    }
    const p = ok(await w.manager.get(url(w, `clients/${into.clientId}`)));
    expect(p.marketing.granted).toBe(false);
    expect(p.foundBy).toBe('maps');
    expect(await sql('SELECT client_id FROM invoices WHERE id = ?', from.saleId)).toEqual([{ client_id: into.clientId }]);
    expect(p.merges).toHaveLength(1);
    expect(p.merges[0].moved).toMatchObject({ visits: 1, invoices: 1 });
    expect((await w.manager.get(url(w, `clients/${from.clientId}`))).status).toBe(404);
  });

  it('lets one of two merges at the same moment win', async () => {
    const a = await past(w, 9, { name: 'Tari' });
    const b = await past(w, 8, { name: 'Tari' });
    const body = { from: a.clientId, into: b.clientId, fromVersion: 1, intoVersion: 1, reason: 'Sama' };
    const back = { ...body, from: b.clientId, into: a.clientId };
    const r = await Promise.all([w.manager.post(url(w, 'merges'), body), w.manager.post(url(w, 'merges'), back)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  });

  it('has a database that refuses to change a consent', async () => {
    expect(await refusal('UPDATE consents SET origin_client_id = ? WHERE id = (SELECT id FROM consents LIMIT 1)', 'x')).toBe('consent_immutable');
  });
  it('books for an existing client without a new record', async () => {
    const v = await past(w, 7, { name: 'Sinta' });
    const b = await bookDesk(w, at(6, '14:00'), [pick(w.service.cut)], { clientId: v.clientId, contact: undefined });
    expect(b.status).toBe(201);
  });
});
