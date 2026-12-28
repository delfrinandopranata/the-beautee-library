import { beforeAll, describe, expect, it } from 'vitest';
import { booked, openDay } from './care-helpers.ts';
import { complete, doneVisit, draft, issue, openDrawer, payCash, storedValue } from './finance-helpers.ts';
import { at, type Client, contact, guest, key, member, pick, sql, type World, world } from './helpers.ts';
import { clientOf, drain, ok, refusal, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  await storedValue(w, true);
});
let slot = 2;
const done = () => doneVisit(w, at(slot++, '10:00'), [pick(w.service.cut, w.staff.rani)]);
const review = (v: { id: string; client: Client }, extra: object = {}, k = key()) =>
  v.client.post(`/v1/visits/${v.id}/review`, { rating: 5, body: 'Hasilnya rapi sekali', publish: true, displayName: 'Sari', ...extra }, k);
const open = async () => ok(await (await guest()).get(`/v1/reviews?branch=kemang&limit=50`));
const decide = (reviewId: string, body: object, c: Client = w.manager) => c.post(url(w, `reviews/${reviewId}/decision`), body);

describe('TBL-085 reviews', () => {
  it('accepts one review per completed visit, and only from its own client', async () => {
    const early = await booked(w, at(20, '10:00'), [pick(w.service.cut)]);
    expect((await review(early)).body.code).toBe('visit_not_completed');
    expect(await refusal("INSERT INTO reviews (id, visit_id, branch_id, client_id, rating) VALUES ('r', ?, ?, ?, 5)", early.id, w.branch, await clientOf(early.id))).toBe(
      'visit_not_completed',
    );
    const v = await done();
    expect((await review({ id: v.id, client: await guest() })).status).toBeGreaterThanOrEqual(401);
    const k = key();
    const first = await review(v, {}, k);
    expect(first.status).toBe(201);
    expect((await review(v, {}, k)).body).toEqual(first.body);
    expect((await review(v)).body.code).toBe('review_exists');
  });

  it('never lets a private complaint reach the public profile', async () => {
    const v = await done();
    const r = ok(await review(v, { rating: 1, body: 'Rahasia: kecewa berat', publish: false }));
    expect((await decide(r.id, { to: 'approved' })).body.code).toBe('review_private');
    const page = await open();
    expect(JSON.stringify(page)).not.toContain('Rahasia');
    expect(page.waiting).toBe((await sql("SELECT COUNT(*) AS n FROM reviews WHERE private = 0 AND state = 'pending'"))[0].n);
    const inside = ok(await w.manager.get(url(w, 'reviews?show=private')));
    expect(inside.items.map((i: any) => i.id)).toContain(r.id);
    expect(await sql('SELECT origin, state FROM cases WHERE visit_id = ?', v.id)).toEqual([{ origin: 'review', state: 'open' }]);
  });

  it('cannot hide a low rating quietly: a reason is recorded, shown, and the rating still counts', async () => {
    const good = ok(await review(await done()));
    ok(await decide(good.id, { to: 'approved' }));
    const low = await done();
    const bad = ok(await review(low, { rating: 1, body: 'Buruk' }));
    const before = await open();
    expect((await decide(bad.id, { to: 'hidden' })).status).toBe(422);
    expect((await decide(bad.id, { to: 'hidden', reason: 'bad_rating', note: 'Nilainya rendah' })).status).toBe(422);
    expect(await refusal("UPDATE reviews SET state = 'hidden' WHERE id = ?", bad.id)).toBe('review_reason_required');
    expect((await decide(bad.id, { to: 'hidden', reason: 'abusive', note: 'Kata kasar' }, w.desk)).status).toBe(403);
    const elsewhere = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await elsewhere.post(url(w, `reviews/${bad.id}/decision`, w.other), { to: 'approved' })).body.code).toBe('not_found');
    ok(await decide(bad.id, { to: 'hidden', reason: 'abusive', note: 'Kata kasar' }));
    const page = await open();
    expect(page.hidden).toEqual([{ reason: 'abusive', n: 1 }]);
    expect(page.count).toBe(before.count + 1);
    expect(page.average).toBeLessThan(5);
    expect(JSON.stringify(page.items)).not.toContain('Buruk');
    expect(ok(await low.client.get(`/v1/visits/${low.id}/review`)).review.hidden).toMatchObject({ reason: 'abusive', note: 'Kata kasar' });
  });

  it('takes a review off the page as soon as the client withdraws', async () => {
    const v = await done();
    const r = ok(await review(v, { body: 'Tarik nanti' }));
    ok(await decide(r.id, { to: 'approved' }));
    expect(JSON.stringify(await open())).toContain('Tarik nanti');
    ok(await v.client.post(`/v1/visits/${v.id}/review/withdraw`));
    expect(JSON.stringify(await open())).not.toContain('Tarik nanti');
    expect((await decide(r.id, { to: 'approved' })).body.code).toBe('review_private');
  });
});

describe('TBL-085 the salon answers', () => {
  const reply = (reviewId: string, body: object, c: Client = w.manager) => c.post(url(w, `reviews/${reviewId}/reply`), body);
  const told = (visitId: string) => sql("SELECT audience FROM notifications WHERE visit_id = ? AND kind = 'review_answered'", visitId);

  it('answers a private review for its client only, tells them once, and lets the answer be corrected or taken back', async () => {
    const v = await done();
    const r = ok(await review(v, { rating: 2, body: 'Terlalu lama', publish: false }));
    expect(await sql("SELECT DISTINCT kind FROM notifications WHERE visit_id = ? AND audience = 'staff' AND kind = 'case_new'", v.id)).toEqual([{ kind: 'case_new' }]);
    expect((await reply(r.id, { body: 'Maaf' }, w.desk)).status).toBe(403);
    const elsewhere = await member('ubud2', [{ role: 'manager', branchId: w.other }]);
    expect((await elsewhere.post(url(w, `reviews/${r.id}/reply`, w.other), { body: 'Maaf' })).status).toBe(404);
    const first = ok(await reply(r.id, { body: 'Maaf, kami tambah orang di hari Sabtu.' }));
    expect(ok(await v.client.get(`/v1/visits/${v.id}/review`)).review.reply).toEqual({ body: 'Maaf, kami tambah orang di hari Sabtu.', at: first.repliedAt });
    expect(await told(v.id)).toEqual([{ audience: 'desk' }]);
    expect(JSON.stringify(await open())).not.toContain('tambah orang');
    // Someone who has not seen that answer cannot replace it.
    expect((await reply(r.id, { body: 'Lain' })).body.code).toBe('stale_version');
    const inside = ok(await w.manager.get(url(w, 'reviews?show=private'))).items.find((i: any) => i.id === r.id);
    expect(inside).toMatchObject({ reply: 'Maaf, kami tambah orang di hari Sabtu.', repliedBy: 'manager', caseState: 'open' });
    ok(await reply(r.id, { body: 'Maaf atas antreannya.', seen: inside.repliedAt }));
    expect(await told(v.id)).toHaveLength(1);
    const now = ok(await w.manager.get(url(w, 'reviews?show=private'))).items.find((i: any) => i.id === r.id);
    ok(await reply(r.id, { body: '', seen: now.repliedAt }));
    expect(ok(await v.client.get(`/v1/visits/${v.id}/review`)).review.reply).toBeNull();
  });

  it('shows the answer to everyone only while the review is public', async () => {
    const v = await done();
    const r = ok(await review(v, { body: 'Ramah semua' }));
    ok(await reply(r.id, { body: 'Sampai jumpa lagi!' }));
    expect(JSON.stringify(await open())).not.toContain('Sampai jumpa');
    ok(await decide(r.id, { to: 'approved' }));
    expect((await open()).items.find((i: any) => i.body === 'Ramah semua')).toMatchObject({ reply: 'Sampai jumpa lagi!' });
    ok(await v.client.post(`/v1/visits/${v.id}/review/withdraw`));
    expect(JSON.stringify(await open())).not.toContain('Sampai jumpa');
  });
});

describe('TBL-085 referrals', () => {
  const settle = async (v: { id: string }) => {
    const i = await draft(w, {}, v.id);
    await issue(w, i);
    await payCash(w, i.id);
    await drain();
    return i.id as string;
  };
  const code = async (v: { id: string; client: Client }) => ok(await v.client.post(`/v1/visits/${v.id}/referral/code`)).code as string;
  const newcomer = (phone: string) => booked(w, at(slot++, '10:00'), [pick(w.service.cut, w.staff.rani)], { contact: { ...contact('Teman'), phone } });
  const finish = (v: { id: string }) => complete(v.id);
  const credit = (clientId: string) =>
    sql("SELECT COALESCE(SUM(e.amount),0) AS n FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.client_id = ? AND a.kind = 'referral'", clientId);

  beforeAll(async () => {
    const s = ok(await w.manager.get(url(w, 'outreach/settings')));
    ok(
      await w.manager.put(url(w, 'outreach/settings'), {
        version: s.version,
        quietFrom: 0,
        quietTo: 0,
        gapDays: 1,
        referral: { reward: 25_000, minSale: 100_000, perYear: 1 },
        rules: [],
      }),
    );
  });

  it('refuses a self-referral by record, phone or email, so it can earn nothing', async () => {
    const giver = await done();
    await sql("UPDATE clients SET phone = '0819 5555 6666' WHERE id = ?", await clientOf(giver.id));
    const c = await code(giver);
    const again = await newcomer('+62 819-5555-6666');
    expect((await again.client.post(`/v1/visits/${again.id}/referral`, { code: c })).body.code).toMatch(/referral_(self|not_new)/);
    // The same person found out later, after the code was accepted.
    const friend = await newcomer('0817 1000 2000');
    ok(await friend.client.post(`/v1/visits/${friend.id}/referral`, { code: c }));
    await sql("UPDATE clients SET phone = '0819 5555 6666' WHERE id = ?", await clientOf(friend.id));
    await finish(friend);
    await settle(friend);
    expect(await credit(await clientOf(giver.id))).toEqual([{ n: 0 }]);
    expect(await sql('SELECT state FROM referrals WHERE visit_id = ?', friend.id)).toEqual([{ state: 'rejected' }]);
  });

  it('rewards a real new client once, within the yearly limit, and takes it back after a refund', async () => {
    const giver = await done();
    const c = await code(giver);
    const giverId = await clientOf(giver.id);
    const friend = await newcomer('0817 3000 4000');
    ok(await friend.client.post(`/v1/visits/${friend.id}/referral`, { code: c }));
    await finish(friend);
    await drain();
    expect(await credit(giverId)).toEqual([{ n: 0 }]);
    const saleId = await settle(friend);
    expect(await credit(giverId)).toEqual([{ n: 25_000 }]);
    const news = () => sql("SELECT kind, json_extract(params, '$.amount') AS amount FROM notifications WHERE client_id = ? AND kind LIKE 'credit%'", giverId);
    expect(await news()).toEqual([{ kind: 'credit_given_until', amount: 25_000 }]);
    await sql("UPDATE outbox SET state = 'pending', due_at = 0, attempts = 0 WHERE topic IN ('invoice.paid','visit.completed')");
    await drain();
    expect(await credit(giverId)).toEqual([{ n: 25_000 }]);
    const second = await newcomer('0817 5000 6000');
    ok(await second.client.post(`/v1/visits/${second.id}/referral`, { code: c }));
    await finish(second);
    await settle(second);
    expect(await credit(giverId)).toEqual([{ n: 25_000 }]);
    const list = ok(await w.manager.get(url(w, 'referrals')));
    expect(list.items.map((r: any) => r.reason)).toEqual(expect.arrayContaining(['yearly_limit']));
    const [line] = await sql('SELECT id FROM invoice_lines WHERE invoice_id = ?', saleId);
    const [tender] = await sql('SELECT id FROM tenders WHERE invoice_id = ?', saleId);
    const r = ok(
      await w.desk.post(url(w, `sales/${saleId}/refunds`), {
        lines: [{ lineId: line.id, amount: 180_000 }],
        tip: 0,
        parts: [{ tenderId: tender.id, amount: 180_000 }],
        restock: [],
        reason: 'Batal',
      }),
    );
    ok(await w.manager.post(url(w, `refunds/${r.ids[0]}/decide`), { approve: true }));
    await drain();
    expect(await credit(giverId)).toEqual([{ n: 0 }]);
  });
});
