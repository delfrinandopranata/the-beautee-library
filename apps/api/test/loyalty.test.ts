import { beforeAll, describe, expect, it } from 'vitest';
import { openDay, pass } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { balance, booksBalance, openDrawer, product, retail, storedValue } from './finance-helpers.ts';
import { at, type Client, key, now, sql, type World, world } from './helpers.ts';
import { drain, ok, paidVisit, tick, url } from './insight-helpers.ts';

let w: World;
let serum: string;
const RULES = { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 };
const usable = async (clientId: string) => ok(await w.desk.get(url(w, `clients/${clientId}/points`))).points;
/** Ask for a refund of one line and have a second person approve it. */
async function refund(saleId: string, lineId: string, amount: number, by: Client = w.manager) {
  const s = ok(await w.desk.get(url(w, `sales/${saleId}`)));
  const tender = (await sql("SELECT id FROM tenders WHERE invoice_id = ? AND state = 'verified'", s.id))[0].id;
  const r = ok(
    await w.desk.post(url(w, `sales/${saleId}/refunds`), { lines: [{ lineId, amount }], tip: 0, parts: [{ tenderId: tender, amount }], restock: [], reason: 'Tidak cocok' }),
  );
  ok(await by.post(url(w, `refunds/${r.ids[0]}/decide`), { approve: true }));
  await drain();
}
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w, 2_000_000);
  serum = await retail(w);
});

describe('TBL-082 loyalty points', () => {
  it('gives nothing while the outlet feature or the rules are missing', async () => {
    const v = await paidVisit(w, at(2, '10:00'));
    await drain();
    expect(await usable(v.clientId)).toBe(0);
  });

  it('lets only the owner publish rules, and refuses rules that would pay visits back in full', async () => {
    expect((await w.manager.post('/v1/loyalty', RULES)).status).toBe(403);
    expect((await w.owner.post('/v1/loyalty', { ...RULES, pointValue: 9000 })).body.code).toBe('points_too_generous');
    ok(await w.owner.post('/v1/loyalty', RULES));
    await storedValue(w, true);
  });

  it('awards points once, also when the payment event is delivered again', async () => {
    const v = await paidVisit(w, at(3, '10:00'));
    await drain();
    expect(await usable(v.clientId)).toBe(30);
    await sql("UPDATE outbox SET state = 'pending', due_at = 0, attempts = 0 WHERE topic = 'invoice.paid'");
    await drain();
    await drain();
    expect(await usable(v.clientId)).toBe(30);
    expect(await sql('SELECT COUNT(*) AS n FROM points WHERE source = ?', `invoice:${v.saleId}`)).toEqual([{ n: 1 }]);
  });

  it('takes the points of a refunded line back in the same proportion, once per refund', async () => {
    const v = await paidVisit(w, at(4, '10:00'), undefined, { lines: [product(serum, 2)] });
    await drain();
    expect(await usable(v.clientId)).toBe(40);
    const lines = await sql('SELECT id, kind FROM invoice_lines WHERE invoice_id = ?', v.saleId);
    const retailLine = lines.find((l) => l.kind === 'product').id;
    await refund(v.saleId, retailLine, 50_000);
    expect(await usable(v.clientId)).toBe(35);
    await sql("UPDATE outbox SET state = 'pending', due_at = 0, attempts = 0 WHERE topic = 'refund.settled'");
    await drain();
    expect(await usable(v.clientId)).toBe(35);
    await refund(v.saleId, retailLine, 50_000);
    await refund(v.saleId, lines.find((l) => l.kind === 'service').id, 300_000);
    expect(await usable(v.clientId)).toBe(0);
  });

  it('turns points into credit for one visit, within the share and never twice', async () => {
    const v = await paidVisit(w, at(5, '10:00'));
    await drain();
    const next = await paidVisit(w, at(5, '14:00'));
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', v.clientId, next.id);
    const redeem = (points: number, k = key(), c: Client = w.desk) => c.post(url(w, `clients/${v.clientId}/points/redeem`), { visitId: next.id, points }, k);
    expect((await redeem(31)).body.code).toBe('points_insufficient');
    expect((await redeem(301)).body.code).toBe('points_over_share');
    expect((await redeem(10, key(), w.rani)).status).toBe(403);
    const k = key();
    const before = await balance(w, '2120');
    const r = await redeem(20, k);
    expect(r.body.value).toBe(10_000);
    expect((await redeem(20, k)).body).toEqual(r.body);
    expect((await redeem(5)).body.code).toBe('points_used_for_visit');
    expect(await usable(v.clientId)).toBe(10);
    expect((await balance(w, '2120')) - before).toBe(-10_000);
    expect(await booksBalance()).toBe(true);
  });

  it('lets two redemptions at the same moment spend the points once', async () => {
    const v = await paidVisit(w, at(6, '10:00'));
    const second = await paidVisit(w, at(6, '14:00'));
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', v.clientId, second.id);
    await drain();
    const go = (visitId: string) => w.desk.post(url(w, `clients/${v.clientId}/points/redeem`), { visitId, points: 30 });
    expect((await Promise.all([go(v.id), go(second.id)])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await usable(v.clientId)).toBe(0);
  });

  it('shows a client their own points and lets old ones expire', async () => {
    const c = await account('Melati');
    await sql(
      "INSERT INTO points (id, client_id, kind, amount, source, policy, expires_at, at) VALUES ('pts_old', ?, 'earn', 12, 'invoice:old', '{}', ?, ?)",
      c.clientId,
      now() + 3600,
      now() - 10,
    );
    expect(ok(await c.get('/v1/me/rewards')).points).toBe(12);
    pass(120);
    await tick();
    expect(ok(await c.get('/v1/me/rewards')).points).toBe(0);
    await tick();
    expect(await sql('SELECT kind, amount FROM points WHERE client_id = ? ORDER BY amount', c.clientId)).toEqual([
      { kind: 'expire', amount: -12 },
      { kind: 'earn', amount: 12 },
    ]);
  });
});
