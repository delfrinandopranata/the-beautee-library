import { beforeAll, describe, expect, it } from 'vitest';
import { runRetention } from '../src/modules/privacy/retention.ts';
import { openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { booksBalance, openDrawer } from './finance-helpers.ts';
import { at, bookDesk, type Client, key, member, now, pick, sql, type World, world } from './helpers.ts';
import { ok, paidVisit, past, refusal, system, tick, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 1_000_000);
});
type Me = Client & { clientId: string };
/** A client with an account and one paid visit. */
async function known(name: string, start: number): Promise<Me & { saleId: string; visitId: string }> {
  const c = await account(name);
  const v = await paidVisit(w, start);
  await sql('UPDATE visits SET client_id = ? WHERE id = ?', c.clientId, v.id);
  await sql('UPDATE invoices SET client_id = ? WHERE id = ?', c.clientId, v.saleId);
  return Object.assign(c, { saleId: v.saleId, visitId: v.id });
}
const queue = async (c: Client = w.manager, show = 'open') => ok(await c.get(url(w, `privacy/requests?show=${show}`))).items as any[];
const one = async (id: string) => ok(await w.manager.get(url(w, `privacy/requests/${id}`)));
const act = (id: string, what: string, body: object, c: Client = w.manager, k = key()) => c.post(url(w, `privacy/requests/${id}/${what}`), body, k);

describe('TBL-091 the client’s own data', () => {
  it('exports everything about the client and nothing about other guests', async () => {
    const c = await known('Cempaka', at(2, '10:00'));
    const other = await past(w, 9, { name: 'Tamu Rahasia', phone: '0899 1234 5678' });
    // Both belong to one group booking that this client pays for.
    await sql("INSERT INTO parties (id, branch_id, name, payer_client_id, created_by) VALUES ('pty_1', ?, 'Pesta Tamu Rahasia', ?, 'x')", w.branch, c.clientId);
    await sql("UPDATE visits SET party_id = 'pty_1' WHERE id IN (?, ?)", c.visitId, other.id);
    const [item] = await sql('SELECT id FROM visit_items WHERE visit_id = ?', other.id);
    await sql(
      "INSERT INTO invoices (id, branch_id, client_id, party_id, state, business_date, created_by) VALUES ('inv_p', ?, ?, 'pty_1', 'draft', '2026-01-01', 'x')",
      w.branch,
      c.clientId,
    );
    await sql(
      "INSERT INTO invoice_lines (id, invoice_id, seq, kind, ref_id, visit_item_id, title_id, title_en, qty, unit_price, amount, earned) VALUES ('lin_p', 'inv_p', 1, 'service', 'x', ?, 'Layanan tamu lain', 'Other', 1, 1, 1, 1)",
      item.id,
    );
    await sql("UPDATE invoices SET state = 'issued', number = 'P-1', total = 1 WHERE id = 'inv_p'");
    const data = ok(await c.get('/v1/me/export'));
    const text = JSON.stringify(data);
    expect(data.client.name).toBe('Cempaka');
    expect(data.visits).toHaveLength(1);
    expect(data.visits[0]).toMatchObject({ other_guests: 1 });
    expect(data.bills.map((b: any) => b.total)).toContain(300_000);
    expect(text).not.toMatch(/Tamu Rahasia|Layanan tamu lain|0899 1234/);
    expect(await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'privacy.export' AND target = ?", c.clientId)).toEqual([{ n: 1 }]);
    expect((await w.desk.get('/v1/me/export')).status).toBe(401);
    expect((await w.rani.get('/v1/me/privacy')).status).toBe(401);
  });

  it('withdraws each permission on its own, and a published review with it', async () => {
    const c = await known('Dahlia', at(3, '10:00'));
    const show = async () => Object.fromEntries(ok(await c.get('/v1/me/privacy')).choices.map((x: any) => [x.purpose, x]));
    const text = (await show()).marketing.document;
    expect((await c.post('/v1/me/privacy/choices', { purpose: 'marketing', granted: true, document: 'old' })).body.code).toBe('consent_text_changed');
    ok(await c.post('/v1/me/privacy/choices', { purpose: 'marketing', granted: true, document: text }));
    const portfolio = (await show()).portfolio.document;
    ok(await c.post('/v1/me/privacy/choices', { purpose: 'portfolio', granted: true, document: portfolio }));
    ok(await c.post('/v1/me/privacy/choices', { purpose: 'marketing', granted: false }));
    const now = await show();
    expect(now.marketing.granted).toBe(false);
    expect(now.marketing.history.map((h: any) => h.granted)).toEqual([false, true]);
    expect(now.portfolio.granted).toBe(true);
    const r = ok(await c.post(`/v1/visits/${c.visitId}/review`, { rating: 5, body: 'Bagus', publish: true, displayName: 'D' }));
    ok(await w.manager.post(url(w, `reviews/${r.id}/decision`), { to: 'approved' }));
    ok(await c.post('/v1/me/privacy/choices', { purpose: 'testimonial', granted: false }));
    expect(await sql('SELECT private FROM reviews WHERE id = ?', r.id)).toEqual([{ private: 1 }]);
    expect((await c.post('/v1/me/privacy/choices', { purpose: 'testimonial', granted: true })).status).toBe(422);
  });

  it('keeps one open request of a kind, which the client can take back', async () => {
    const c = await known('Seruni', at(4, '10:00'));
    const k = key();
    const r = await c.post('/v1/me/privacy/requests', { kind: 'correction', detail: 'Nama saya salah eja' }, k);
    expect(r.status).toBe(201);
    expect((await c.post('/v1/me/privacy/requests', { kind: 'correction', detail: 'Nama saya salah eja' }, k)).body).toEqual(r.body);
    expect((await c.post('/v1/me/privacy/requests', { kind: 'correction', detail: 'Lagi dan lagi' })).body.code).toBe('request_open');
    const stranger = await account('Lain');
    expect((await stranger.post(`/v1/me/privacy/requests/${r.body.id}/cancel`, { version: 1 })).status).toBe(404);
    ok(await c.post(`/v1/me/privacy/requests/${r.body.id}/cancel`, { version: 1 }));
    expect((await c.post(`/v1/me/privacy/requests/${r.body.id}/cancel`, { version: 1 })).body.code).toBe('stale_version');
  });
});

describe('TBL-091 the salon’s queue', () => {
  it('needs an identity check first, and only managers may work on it', async () => {
    const c = await known('Teratai', at(5, '10:00'));
    const { id } = ok(await c.post('/v1/me/privacy/requests', { kind: 'access', detail: '' }));
    const q = (await queue()).find((x) => x.id === id);
    expect(q.dueAt - q.createdAt).toBe(14 * 86_400);
    expect((await w.desk.get(url(w, 'privacy/requests'))).status).toBe(403);
    const elsewhere = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await elsewhere.get(url(w, `privacy/requests/${id}`, w.other))).status).toBe(404);
    expect((await w.manager.get(url(w, `privacy/requests/${id}/export`))).body.code).toBe('identity_unchecked');
    expect((await act(id, 'complete', { outcome: '', version: 1 })).body.code).toBe('identity_unchecked');
    ok(await act(id, 'verify', { how: 'signed_in', version: 1 }));
    expect((await act(id, 'verify', { how: 'signed_in', version: 1 })).body.code).toBe('stale_version');
    expect(ok(await w.manager.get(url(w, `privacy/requests/${id}/export`))).client.name).toBe('Teratai');
    ok(await act(id, 'complete', { outcome: 'Diserahkan', version: 2 }));
    expect((await queue(w.manager, 'closed')).find((x) => x.id === id)).toMatchObject({ state: 'done', outcome: 'Diserahkan' });
    const log = ok(await w.manager.get(url(w, 'privacy/access-log')));
    expect(log.items.map((i: any) => i.action)).toEqual(expect.arrayContaining(['privacy.export', 'privacy.verify', 'privacy.complete']));
    expect(log.items[0].actor).toBe('manager');
  });

  it('takes the person out of the records and keeps bills, payments and the ledger complete', async () => {
    const c = await known('Hapusdina', at(6, '10:00'));
    await sql("UPDATE visits SET request_note = 'Alergi parfum' WHERE id = ?", c.visitId);
    ok(await w.desk.post(url(w, `clients/${c.clientId}/notes`), { body: 'Suka teh' }));
    ok(await c.post(`/v1/visits/${c.visitId}/review`, { rating: 4, body: 'Cukup baik', publish: true, displayName: 'Hapus' }));
    const money = await sql('SELECT number, total, client_id, snapshot FROM invoices WHERE id = ?', c.saleId);
    const { id } = ok(await c.post('/v1/me/privacy/requests', { kind: 'deletion', detail: 'Tolong hapus' }));
    ok(await act(id, 'verify', { how: 'document', version: 1 }));
    expect((await one(id)).effect).toMatchObject({ blockers: [], kept: { bills: 1, visits: 1 } });
    const friend = (await sql('SELECT id FROM clients WHERE id <> ? LIMIT 1', c.clientId))[0].id;
    await sql("INSERT INTO referrals (id, referrer_id, referred_id, branch_id) VALUES ('ref_gone', ?, ?, ?)", c.clientId, friend, w.branch);
    ok(await act(id, 'complete', { outcome: '', version: 2 }));
    expect(await sql("SELECT state, reason FROM referrals WHERE id = 'ref_gone'")).toEqual([{ state: 'rejected', reason: 'erased' }]);
    await tick();
    const all = JSON.stringify([
      await sql('SELECT * FROM clients WHERE id = ?', c.clientId),
      await sql('SELECT * FROM users'),
      await sql('SELECT * FROM visits WHERE id = ?', c.visitId),
      await sql('SELECT * FROM reviews WHERE visit_id = ?', c.visitId),
      await sql('SELECT * FROM client_notes'),
      await sql('SELECT * FROM privacy_requests WHERE id = ?', id),
      await sql("SELECT * FROM idempotency WHERE actor LIKE 'client:%'"),
    ]);
    expect(all).not.toMatch(/Hapusdina|hapusdina@|Alergi parfum|Suka teh|Cukup baik|Tolong hapus|811 1111/i);
    // The bill is unchanged and belongs to a client who can no longer be named or found.
    expect(await sql('SELECT number, total, client_id, snapshot FROM invoices WHERE id = ?', c.saleId)).toEqual(money);
    expect(await booksBalance()).toBe(true);
    expect((await c.get('/v1/me/privacy')).status).toBe(401);
    expect(ok(await w.desk.ask(url(w, 'clients/search'), { q: '' })).items.map((x: any) => x.id)).not.toContain(c.clientId);
    expect((await w.desk.post(url(w, `clients/${c.clientId}/notes`), { body: 'x' })).body.code).toBe('client_anonymized');
  });

  it('does not delete while a hold, a booking, a bill or unused credit stands in the way', async () => {
    const c = await known('Tahan', at(7, '10:00'));
    const { id } = ok(await c.post('/v1/me/privacy/requests', { kind: 'deletion', detail: '' }));
    ok(await act(id, 'verify', { how: 'call_back', version: 1 }));
    const hold = ok(await w.manager.post(url(w, `clients/${c.clientId}/legal-holds`), { reason: 'dispute', note: 'Sengketa tagihan' }));
    const next = ok(await bookDesk(w, at(9, '14:00'), [pick(w.service.cut)], { clientId: c.clientId, contact: undefined }));
    expect((await act(id, 'complete', { outcome: '', version: 2 })).body.code).toBe('legal_hold');
    expect(await refusal('UPDATE clients SET anonymized_at = 1 WHERE id = ?', c.clientId)).toBe('legal_hold');
    ok(await w.manager.post(url(w, `legal-holds/${hold.id}/release`)));
    expect((await w.manager.post(url(w, `legal-holds/${hold.id}/release`))).body.code).toBe('already_done');
    const blocked = await act(id, 'complete', { outcome: '', version: 2 });
    expect(blocked.body).toMatchObject({ code: 'erase_blocked', details: { blockers: [{ kind: 'visits', n: 1 }] } });
    const v = ok(await w.desk.get(url(w, `visits/${next.visitId}`)));
    ok(await w.desk.post(url(w, `visits/${next.visitId}/close`), { reason: 'client', exempt: false, note: '', version: v.version ?? v.visit?.version }));
    await sql("INSERT INTO credit_accounts (id, kind, client_id, code_hint, branch_id, created_by) VALUES ('cra_1', 'goodwill', ?, '', ?, 'x')", c.clientId, w.branch);
    await sql("INSERT INTO credit_entries (id, account_id, amount, source) VALUES ('cre_1', 'cra_1', 10000, 'x')");
    expect((await act(id, 'complete', { outcome: '', version: 2 })).body).toMatchObject({ code: 'erase_forfeits', details: { credit: 10_000 } });
    ok(await act(id, 'complete', { outcome: '', forfeits: true, version: 2 }));
    expect((await sql('SELECT anonymized_at FROM clients WHERE id = ?', c.clientId))[0].anonymized_at).not.toBeNull();
  });

  it('declines only with a reason the client can read', async () => {
    const c = await known('Tolak', at(8, '10:00'));
    const { id } = ok(await c.post('/v1/me/privacy/requests', { kind: 'correction', detail: 'Ganti harga' }));
    const news = () => sql('SELECT kind, audience, client_id, read_at IS NULL AS unread, params FROM notifications WHERE event_id LIKE ? ORDER BY rowid', `privacy:${id}:%`);
    // The managers hear of the request, and it stops counting as news once it is answered.
    const before = await news();
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((n) => n.kind === 'privacy_correction' && n.audience === 'staff' && n.unread === 1 && !String(n.params).includes('Ganti'))).toBe(true);
    expect((await act(id, 'decline', { reason: 'x', version: 1 })).status).toBe(422);
    ok(await act(id, 'decline', { reason: 'Harga mengikuti nota', version: 1 }));
    expect(ok(await c.get('/v1/me/privacy')).requests[0]).toMatchObject({ state: 'declined', outcome: 'Harga mengikuti nota' });
    const after = await news();
    expect(after.filter((n) => n.audience === 'staff').every((n) => n.unread === 0)).toBe(true);
    expect(after.find((n) => n.audience === 'client')).toMatchObject({ kind: 'privacy_answered', client_id: c.clientId, unread: 1, params: '{}' });
  });
});

describe('TBL-091 retention', () => {
  it('previews before it removes, lets only the owner set periods, and leaves held records alone', async () => {
    const c = await past(w, 100, { name: 'Lama' });
    const held = await past(w, 101, { name: 'Tertahan' });
    ok(await w.manager.post(url(w, `clients/${held.clientId}/legal-holds`), { reason: 'authority', note: 'Diminta resmi' }));
    for (const v of [c, held])
      await sql(
        "INSERT INTO care_notes (id, thread_id, number, client_id, visit_id, branch_id, kind, body, author, at) VALUES (?, ?, 1, ?, ?, ?, 'formula', 'Formula 6.1', 'x', ?)",
        `cn_${v.id}`,
        `t_${v.id}`,
        v.clientId,
        v.id,
        w.branch,
        now() - 100 * 86_400,
      );
    expect((await w.manager.get('/v1/privacy/retention')).status).toBe(403);
    expect(ok(await w.owner.get('/v1/privacy/retention')).items.find((i: any) => i.subject === 'care_notes')).toMatchObject({ days: null, due: null });
    await runRetention(system());
    expect(await sql("SELECT COUNT(*) AS n FROM care_notes WHERE body = 'Formula 6.1'")).toEqual([{ n: 2 }]);
    expect(ok(await w.owner.get('/v1/privacy/retention/preview?subject=care_notes&days=90'))).toEqual({ due: 1 });
    ok(await w.owner.put('/v1/privacy/retention', { subject: 'care_notes', days: 90 }));
    await runRetention(system());
    expect(await sql('SELECT client_id, body FROM care_notes ORDER BY body')).toEqual([
      { client_id: held.clientId, body: 'Formula 6.1' },
      { client_id: c.clientId, body: '[redacted]' },
    ]);
  });

  it('clears expired sessions, stored answers and unused holds, and nothing that is still needed', async () => {
    const t = now();
    await sql("INSERT INTO sessions (id, token_hash, user_id, csrf, rotated_at, seen_at, expires_at) VALUES ('ses_old', 'old', ?, 'x', 0, 0, ?)", w.owner.userId, t - 40 * 86_400);
    await sql("INSERT INTO idempotency (actor, key, fingerprint, status, response, created_at) VALUES ('a', 'k', 'f', 200, '{}', ?)", t - 20 * 86_400);
    await sql(
      "INSERT INTO visits (id, branch_id, code, source, state, starts, ends, hold_expires, holder, quote_total, price_state, quote_max, created_by, created_at) VALUES ('vis_old', ?, 'OLDHOLD', 'online', 'expired', 1, 2, 1, 'g', 1, 'agreed', 1, 'g', ?)",
      w.branch,
      t - 10 * 86_400,
    );
    const before = await sql("SELECT COUNT(*) AS n FROM visits WHERE state = 'completed'");
    const counts = await runRetention(system());
    expect(counts).toMatchObject({ sessions: 1, idempotency: 1, expired_holds: 1 });
    expect(await sql("SELECT id FROM visits WHERE id = 'vis_old'")).toEqual([]);
    expect(await sql("SELECT COUNT(*) AS n FROM visits WHERE state = 'completed'")).toEqual(before);
    expect(await runRetention(system())).toEqual({});
    expect((await w.owner.get('/v1/privacy/retention')).status).toBe(200);
  });
});
