import { beforeAll, describe, expect, it } from 'vitest';
import { booked, openDay, pass } from './care-helpers.ts';
import { account, drain } from './desk-helpers.ts';
import {
  balance,
  booksBalance,
  cart,
  complete,
  draft,
  gift,
  issue,
  ok,
  openDrawer,
  payCash,
  prepaid,
  product,
  retail,
  runJobs,
  sale,
  sold,
  storedValue,
  url,
} from './finance-helpers.ts';
import { at, guest, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
let clientId: string;
let first: Awaited<ReturnType<typeof booked>>;
beforeAll(async () => {
  openDay();
  w = await world();
  serum = await retail(w);
  await openDrawer(w);
  await storedValue(w, true);
  first = await booked(w, at(2, '09:00'), [pick(w.service.cut, w.staff.rani)]);
  clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', first.id))[0].client_id;
  await drain();
});
let slotDay = 3;
/** Another visit of the same client. */
const visit = () => booked(w, at(slotDay++, '10:00'), [pick(w.service.cut, w.staff.rani)], { clientId });
const plan = async (visits: number, price: number) => {
  const id = ok(
    await w.manager.post('/v1/plans', {
      kind: 'package',
      nameId: 'Paket potong',
      nameEn: 'Haircut course',
      price,
      serviceIds: [w.service.cut],
      branchIds: [w.branch],
      visits,
      validDays: 90,
    }),
  ).id;
  ok(await w.manager.post(`/v1/plans/${id}/state`, { kind: 'package', state: 'active' }));
  return id as string;
};
const buy = async (visits: number, price = 500_000) => {
  const invoice = await sold(w, { clientId, lines: [prepaid('package', await plan(visits, price))] });
  return (await sql('SELECT p.id FROM packages p JOIN invoice_lines l ON l.id = p.invoice_line_id WHERE l.invoice_id = ?', invoice))[0].id as string;
};
const item = async (visitId: string) => (await sql('SELECT id FROM visit_items WHERE visit_id = ?', visitId))[0].id as string;
const reserve = async (visitId: string, packageId: string) => w.desk.post(url(w, `visits/${visitId}/packages`), { itemId: await item(visitId), packageId });

describe('TBL-029 packages', () => {
  it('gives the final visit to one of two simultaneous bookings and restores it once after a cancellation', async () => {
    const id = await buy(1);
    const [a, b] = [await visit(), await visit()];
    const r = await Promise.all([reserve(a.id, id), reserve(b.id, id)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    const winner = r[0]?.status === 201 ? a : b;
    const loser = winner === a ? b : a;
    const version = async () => (await sql('SELECT version FROM visits WHERE id = ?', winner.id))[0].version;
    ok(await winner.client.post(`/v1/bookings/${winner.id}/cancel`, { version: await version(), acceptFee: 0 }));
    await winner.client.post(`/v1/bookings/${winner.id}/cancel`, { version: await version(), acceptFee: 0 });
    expect(await sql('SELECT state FROM package_uses WHERE package_id = ?', id)).toEqual([{ state: 'released' }]);
    expect((await reserve(loser.id, id)).status).toBe(201);
    expect((await reserve(loser.id, id)).status).toBe(409);
  });

  it('sets a visit aside on confirmation, uses it at completion and charges nothing twice', async () => {
    await drain();
    const id = await buy(3, 500_000);
    const liability = await balance(w, '2110');
    const v = await visit();
    await drain();
    expect(await sql('SELECT package_id, state FROM package_uses WHERE visit_id = ?', v.id)).toEqual([{ package_id: id, state: 'reserved' }]);
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    expect(d.lines[0]).toMatchObject({ prepaid: true, amount: 166_667 });
    expect(d.totals.due).toBe(0);
    expect(await issue(w, d)).toMatchObject({ state: 'settled', due: 0 });
    expect(await balance(w, '2110')).toBe(liability + 166_667);
    expect(await sql('SELECT state FROM package_uses WHERE visit_id = ?', v.id)).toEqual([{ state: 'used' }]);
    // The unused rest can be given back in one piece.
    const invoice = (await sql('SELECT l.invoice_id AS id, l.id AS line FROM packages p JOIN invoice_lines l ON l.id = p.invoice_line_id WHERE p.id = ?', id))[0];
    const left = ok(await w.desk.get(url(w, `sales/${invoice.id}/refundable`)));
    expect(left.lines[0].left).toBe(333_333);
    const back = ok(
      await w.desk.post(url(w, `sales/${invoice.id}/refunds`), {
        lines: [{ lineId: invoice.line, amount: 333_333 }],
        parts: [{ tenderId: left.payments[0].id, amount: 333_333 }],
        tip: 0,
        restock: [],
        reason: 'Pindah kota',
      }),
    );
    ok(await w.manager.post(url(w, `refunds/${back.ids[0]}/decide`), { approve: true }));
    expect((await reserve((await visit()).id, id)).body.code).toBe('package_unavailable');
    expect(await booksBalance()).toBe(true);
  });

  it('pauses a package, adds the paused days and refuses other outlets', async () => {
    const id = await buy(2);
    const [before] = await sql('SELECT expires_at, version FROM packages WHERE id = ?', id);
    ok(await w.manager.post(url(w, `packages/${id}/freeze`), { frozen: true, reason: 'Sakit', version: before.version }));
    expect((await reserve((await visit()).id, id)).status).toBe(409);
    pass(60);
    ok(await w.manager.post(url(w, `packages/${id}/freeze`), { frozen: false, reason: 'Sembuh', version: before.version + 1 }));
    expect((await sql('SELECT expires_at FROM packages WHERE id = ?', id))[0].expires_at).toBeGreaterThanOrEqual(before.expires_at + 3600);
    // The client hears about both, and an old message is not passed on any more.
    const told = await sql("SELECT kind, params FROM notifications WHERE json_extract(params, '$.packageId') = ? AND audience = 'desk' ORDER BY kind", id);
    expect(told.map((n) => n.kind)).toEqual(['package_continued', 'package_paused']);
    expect(told[0].params).not.toContain('Sembuh');
    const waiting = ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: { params: { packageId?: string } }) => n.params.packageId === id);
    expect(waiting.map((n: { kind: string; service: { en: string } }) => [n.kind, n.service.en])).toEqual([['package_continued', 'Haircut course']]);
    const ubud = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await ubud.post(url(w, `packages/${id}/freeze`, w.other), { frozen: true, reason: 'x', version: 3 })).status).toBe(404);
    expect((await w.desk.post(url(w, `packages/${id}/freeze`), { frozen: true, reason: 'x', version: 3 })).status).toBe(403);
  });
});

describe('TBL-029 packages as their client sees them', () => {
  const seen = async (v: Awaited<ReturnType<typeof visit>>) => ok(await v.client.get(`/v1/visits/${v.id}`));

  it('shows a covered service as paid at once, and sets a visit aside for each covered service', async () => {
    await drain();
    const id = await buy(3);
    const v = await booked(w, at(slotDay++, '10:00'), [pick(w.service.cut, w.staff.rani), pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)], { clientId });
    const packs = async () => (await seen(v)).items.map((i: { pack: { nameEn: string; reserved: boolean } | null }) => i.pack && [i.pack.nameEn, i.pack.reserved]);
    expect(await packs()).toEqual([['Haircut course', false], null, ['Haircut course', false]]);
    await drain();
    expect(await sql("SELECT COUNT(*) AS n FROM package_uses WHERE package_id = ? AND state = 'reserved'", id)).toEqual([{ n: 2 }]);
    expect(await packs()).toEqual([['Haircut course', true], null, ['Haircut course', true]]);
    // The last visit covers one service of the next booking, and the other is paid as usual.
    const next = await booked(w, at(slotDay++, '10:00'), [pick(w.service.cut, w.staff.rani), pick(w.service.cut, w.staff.rani)], { clientId });
    await drain();
    expect((await seen(next)).items.filter((i: { pack: unknown }) => i.pack)).toHaveLength(1);
    const [version] = await sql('SELECT version FROM visits WHERE id = ?', next.id);
    ok(await next.client.post(`/v1/bookings/${next.id}/cancel`, { version: version.version, acceptFee: 0 }));
    expect((await seen(next)).items.every((i: { pack: unknown }) => i.pack === null)).toBe(true);
    const mine = ok(await w.desk.get(url(w, `prepaid/${clientId}`))).packages.find((p: { id: string }) => p.id === id);
    expect(mine).toMatchObject({ reserved: 2, services: [{ id: w.service.cut, outlets: [expect.any(String)] }] });
  });

  it('tells the client once, two weeks before the visits left are lost', async () => {
    const id = await buy(2);
    const told = () =>
      sql("SELECT id, audience, handled_at, json_extract(params, '$.left') AS n FROM notifications WHERE kind = 'package_ending' AND json_extract(params, '$.packageId') = ?", id);
    const waiting = async () => ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: { kind: string; params: { packageId?: string } }) => n.params.packageId === id);
    await sql("UPDATE clients SET contact = 'whatsapp', phone = '081234567890' WHERE id = ?", clientId);
    await runJobs();
    expect(await told()).toEqual([]);
    await sql('UPDATE packages SET created_at = created_at - 80 * 86400, expires_at = expires_at - 80 * 86400 WHERE id = ?', id);
    await runJobs();
    await runJobs();
    expect(await told()).toMatchObject([{ audience: 'desk', n: 2 }]);
    const [message] = await waiting();
    expect(message.service).toEqual({ id: 'Paket potong', en: 'Haircut course' });
    expect(ok(await w.desk.post(url(w, `handoffs/${message.id}/compose`))).link).toBeNull();
    // Once a visit is booked, the message would name the wrong number.
    expect((await reserve((await visit()).id, id)).status).toBe(201);
    expect(await waiting()).toEqual([]);
  });
});

describe('TBL-070 stored value', () => {
  const spend = async (code: string, amount: number) => {
    const d = await draft(w, { lines: [product(serum, 2)] });
    await issue(w, d);
    const s = await sale(w, d.id);
    return { id: d.id, pay: () => w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount, code, version: s.version }) };
  };
  const newGift = async (amount: number) => {
    const d = await draft(w, { lines: [gift(amount)] });
    const i = await issue(w, d);
    expect(i.gifts).toEqual([]);
    return (await payCash(w, d.id)).gifts[0].code as string;
  };

  it('never spends a balance twice', async () => {
    const code = await newGift(100_000);
    const [a, b] = [await spend(code, 70_000), await spend(code, 70_000)];
    const r = await Promise.all([a.pay(), b.pay()]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(r.find((x) => x.status === 409)?.body.code).toBe('credit_insufficient');
    const value = ok(await w.manager.get(url(w, 'stored-value')));
    expect(value.totals.credit.owed).toBe(value.totals.credit.ledger);
    expect(JSON.stringify(value)).not.toContain(code);
    expect(await booksBalance()).toBe(true);
  });

  it('tells whoever holds the code what is left, and nothing else', async () => {
    const code = await newGift(90_000);
    const holder = await guest();
    const look = (c: string) => holder.post('/v1/gift-balance', { code: c });
    const seen = ok(await look(code.toLowerCase().replaceAll('-', ' ')));
    expect(Object.keys(seen).sort()).toEqual(['balance', 'branch', 'branchId', 'expiresAt', 'timeZone', 'usable']);
    expect(seen).toMatchObject({ balance: 90_000, branchId: w.branch, usable: true });
    expect((await (await spend(code, 70_000)).pay()).status).toBe(201);
    expect(ok(await look(code)).balance).toBe(20_000);
    const [{ id }] = await sql('SELECT id FROM credit_accounts WHERE code_hint = ? AND branch_id = ?', code.slice(-4), w.branch);
    ok(await w.manager.post(url(w, `credits/${id}/state`), { action: 'freeze', reason: 'Hilang' }));
    expect(ok(await look(code)).usable).toBe(false);
    // Guessing is stopped soon. Real codes were not counted.
    for (let i = 0; i < 20; i++) expect((await look(`TIDAK-ADA-${i}`)).body.code).toBe('credit_unknown');
    expect((await look(code)).body.code).toBe('too_many_attempts');
  });

  it('tells a client about credit they get, and once more two weeks before it ends', async () => {
    const me = await account('Penerima');
    const news = async () =>
      ok(await me.get('/v1/me/notices'))
        .items.map((n: { kind: string; params: { amount: number } }) => `${n.kind} ${n.params.amount}`)
        .sort();
    const give = async (c: string, amount: number, validDays: number | null) =>
      ok(await w.manager.post(url(w, 'credits'), { clientId: c, amount, reason: 'Maaf', validDays })).id as string;
    const id = await give(me.clientId, 60_000, 90);
    await give(me.clientId, 15_000, null);
    const given = ['credit_given 15000', 'credit_given_until 60000'];
    expect(await news()).toEqual(given);
    await runJobs();
    expect(await news()).toEqual(given);
    await sql('UPDATE credit_accounts SET created_at = created_at - 80 * 86400, expires_at = expires_at - 80 * 86400 WHERE id = ?', id);
    await runJobs();
    await runJobs();
    expect(await news()).toEqual(['credit_ending 60000', ...given]);
    // Someone without an account hears it from the desk, as long as the amount is still right.
    await sql("UPDATE clients SET contact = 'whatsapp', phone = '081234567890' WHERE id = ?", clientId);
    const theirs = await give(clientId, 30_000, 90);
    const waiting = async () => ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: { params: { accountId?: string } }) => n.params.accountId === theirs);
    expect(await waiting()).toMatchObject([{ kind: 'credit_given_until', params: { amount: 30_000 } }]);
    const d = await draft(w, { clientId, lines: [product(serum)] });
    await issue(w, d);
    ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount: 10_000, accountId: theirs, version: (await sale(w, d.id)).version }));
    expect(await waiting()).toEqual([]);
  });

  it('stops new value when switched off, while old balances still work and still reconcile', async () => {
    const code = await newGift(50_000);
    await storedValue(w, false);
    const d = ok(await w.desk.post(url(w, 'sales'), { visitId: null }));
    const s = await sale(w, d.id);
    expect((await w.desk.put(url(w, `sales/${d.id}/cart`), { ...cart({ lines: [gift(50_000)] }), version: s.version })).body.code).toBe('stored_value_off');
    expect((await w.manager.post(url(w, 'credits'), { clientId, amount: 10_000, reason: 'Maaf' })).body.code).toBe('stored_value_off');
    expect((await (await spend(code, 50_000)).pay()).status).toBe(201);
    const value = ok(await w.manager.get(url(w, 'stored-value')));
    expect(value.enabled).toBe(false);
    expect(value.totals.credit.owed).toBe(value.totals.credit.ledger);
    await storedValue(w, true);
  });

  it('shows a signed-in client their own credit and nobody else’s', async () => {
    const me = await account('Pemilik');
    const other = await account('Tetangga');
    await storedValue(w, true);
    ok(await w.manager.post(url(w, 'credits'), { clientId: me.clientId, amount: 40_000, reason: 'Maaf', validDays: 30 }));
    expect(ok(await me.get('/v1/me/prepaid')).credits).toMatchObject([{ kind: 'goodwill', balance: 40_000 }]);
    expect(ok(await other.get('/v1/me/prepaid')).credits).toEqual([]);
    expect((await w.desk.get('/v1/me/prepaid')).status).toBeGreaterThanOrEqual(400);
  });

  it('books goodwill credit as a debt and keeps it with its client', async () => {
    const owed = await balance(w, '2120');
    expect((await w.desk.post(url(w, 'credits'), { clientId, amount: 25_000, reason: 'Maaf' })).status).toBe(403);
    const credit = ok(await w.manager.post(url(w, 'credits'), { clientId, amount: 25_000, reason: 'Maaf' })).id;
    expect(await balance(w, '2120')).toBe(owed - 25_000);
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const s = await sale(w, d.id);
    expect((await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount: 25_000, accountId: credit, version: s.version })).body.code).toBe('credit_unknown');
  });

  it('gives members their price, renews without losing time and earns the fee over the term', async () => {
    const id = ok(
      await w.owner.post('/v1/plans', {
        kind: 'membership',
        nameId: 'Anggota',
        nameEn: 'Member',
        price: 300_000,
        periodDays: 30,
        serviceDiscountBps: 1000,
        termsId: 'Berlaku 30 hari.',
        termsEn: 'Valid for 30 days.',
      }),
    ).id;
    ok(await w.owner.post(`/v1/plans/${id}/state`, { kind: 'membership', state: 'active' }));
    await sold(w, { clientId, lines: [prepaid('membership', id)] });
    const live = async () => (await sql("SELECT id, ends_at, price, version FROM memberships WHERE client_id = ? AND state = 'active'", clientId))[0];
    const one = await live();
    const ending = () =>
      sql("SELECT audience, json_extract(params, '$.expires') AS at FROM notifications WHERE kind = 'membership_ending' AND json_extract(params, '$.membershipId') = ?", one.id);
    await runJobs();
    expect(await ending()).toEqual([]);
    await sql('UPDATE memberships SET starts_at = starts_at - 20 * 86400, ends_at = ends_at - 20 * 86400 WHERE id = ?', one.id);
    await runJobs();
    await runJobs();
    expect(await ending()).toEqual([{ audience: 'desk', at: one.ends_at - 20 * 86_400 }]);
    const about = async () => ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: { kind: string }) => n.kind === 'membership_ending');
    expect(await about()).toMatchObject([{ service: { id: 'Anggota', en: 'Member' } }]);
    await sql('UPDATE memberships SET starts_at = starts_at + 20 * 86400, ends_at = ends_at + 20 * 86400 WHERE id = ?', one.id);
    // On the first 20 days of a month the earlier start fell in the month before, and the share of those days is earned already.
    const [{ recognised }] = await sql('SELECT recognised FROM memberships WHERE id = ?', one.id);
    expect(recognised).toBeLessThan(200_001);
    await complete(first.id);
    const d = await draft(w, {}, first.id);
    expect(d.totals.total).toBe(162_000);
    await sold(w, { clientId, lines: [prepaid('membership', id)] });
    const two = await live();
    expect(two.ends_at).toBe(one.ends_at + 30 * 86_400);
    expect(two.price).toBe(600_000 - recognised);
    expect(await balance(w, '4200')).toBe(0 - recognised);
    ok(await w.manager.post(url(w, `memberships/${two.id}/state`), { action: 'freeze', reason: 'Bepergian', version: two.version }));
    ok(await w.manager.post(url(w, `memberships/${two.id}/state`), { action: 'unfreeze', reason: 'Kembali', version: two.version + 1 }));
    ok(await w.manager.post(url(w, `memberships/${two.id}/state`), { action: 'cancel', reason: 'Permintaan klien', version: two.version + 2 }));
    const changes = ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: { params: { membershipId?: string } }) => n.params.membershipId === two.id);
    // What was true for a moment is not passed on.
    expect(changes.map((n: { kind: string; service: { en: string } }) => [n.kind, n.service.en])).toEqual([['membership_cancelled', 'Member']]);
    await runJobs();
    await runJobs();
    expect(await balance(w, '4200')).toBe(-600_000);
    const value = ok(await w.manager.get(url(w, 'stored-value')));
    expect(value.totals.membership.owed).toBe(value.totals.membership.ledger);
  });
});
