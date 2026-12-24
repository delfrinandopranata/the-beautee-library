import { beforeAll, describe, expect, it } from 'vitest';
import { openDay, pass } from './care-helpers.ts';
import { balance, booksBalance, ok, openDrawer, url } from './finance-helpers.ts';
import { at, bookOnline, guest, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let days = 4;
beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 100_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  await openDrawer(w);
});
/** An online booking that waits for a deposit of 150,000. */
async function held() {
  const b = ok(await bookOnline(w, await guest(), at(days++, '10:00'), [pick(w.service.colour, w.staff.rani)]));
  return b.visitId as string;
}
const verify = (visitId: string, reference: string, amount = 150_000) =>
  w.desk.post(url(w, 'deposits/verify'), { visitId, channel: 'transfer', amount, reference, seenInMerchantRecord: true });
const visit = async (id: string) => (await sql('SELECT state, version FROM visits WHERE id = ?', id))[0];
const heldOf = async (id: string) =>
  (
    await sql(
      "SELECT COALESCE(SUM(CASE WHEN kind = 'verified' THEN amount WHEN kind IN ('applied','released','withheld','disputed') THEN -amount ELSE 0 END), 0) AS n FROM deposit_events WHERE visit_id = ?",
      id,
    )
  )[0].n;
/** Commit something at the last moment: after the request has read its records and before its own batch writes. */
async function meanwhile<T>(statement: string, run: () => Promise<T>): Promise<T> {
  await sql(`CREATE TRIGGER meanwhile BEFORE INSERT ON idempotency BEGIN ${statement}; END`);
  try {
    return await run();
  } finally {
    await sql('DROP TRIGGER meanwhile');
  }
}
/** A no-show whose whole deposit waits for a decision. */
async function withheld(reference: string) {
  const id = await held();
  ok(await verify(id, reference));
  await sql('UPDATE visits SET starts = ? WHERE id = ?', now() - 3600, id);
  ok(await w.desk.post(url(w, `visits/${id}/close`), { reason: 'no_show', version: (await visit(id)).version }));
  const [t] = await sql('SELECT id FROM tenders WHERE visit_id = ?', id);
  return { id, tender: t.id as string };
}
async function giveBack(tender: string) {
  ok(await w.desk.post(url(w, `deposits/${tender}/refund`), { kind: 'payment', reason: 'Dana ditarik bank' }));
  const [r] = await sql("SELECT id FROM refunds WHERE tender_id = ? AND state = 'pending'", tender);
  ok(await w.manager.post(url(w, `refunds/${r.id}/decide`), { approve: true }));
  ok(await w.desk.post(url(w, `refunds/${r.id}/payout`), { sent: true, reference: `BACK-${r.id.slice(-6)}` }));
}

describe('deposits under pressure', () => {
  it('confirms a visit when both halves of its deposit are recorded at the same moment', async () => {
    const id = await held();
    const both = await Promise.all([verify(id, 'HALF-1', 75_000), verify(id, 'HALF-2', 75_000)]);
    for (const [i, r] of both.entries()) if (r.status !== 201) ok(await verify(id, `HALF-${i + 1}`, 75_000));
    expect(await heldOf(id)).toBe(150_000);
    expect((await visit(id)).state).toBe('confirmed');
  });

  it('refuses to count a part payment against a balance that has changed', async () => {
    const id = await held();
    const late = `INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_race', '${id}', 'verified', 75000, 'x')`;
    expect((await meanwhile(late, () => verify(id, 'HALF-3', 75_000))).body.code).toBe('stale_version');
  });

  it('does not close a visit while money for it is being recorded', async () => {
    const id = await held();
    const late = `INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_race2', '${id}', 'verified', 75000, 'x')`;
    const close = async () => w.desk.post(url(w, `visits/${id}/close`), { reason: 'salon', version: (await visit(id)).version });
    expect((await meanwhile(late, close)).body.code).toBe('stale_version');
    ok(await close());
  });

  it('does not ask for a refund of late money that was just moved to a visit', async () => {
    const id = await held();
    pass(60);
    await sql('UPDATE sessions SET seen_at = ?', now());
    expect(ok(await verify(id, 'LATE-9')).outcome).toBe('review');
    const [t] = await sql('SELECT id FROM tenders WHERE visit_id = ?', id);
    const r = await meanwhile(`UPDATE tenders SET state = 'verified', version = version + 1 WHERE id = '${t.id}'`, () =>
      w.desk.post(url(w, `deposits/${t.id}/refund`), { kind: 'payment', reason: 'Terlambat' }),
    );
    expect(r.status).toBe(409);
    expect(await sql('SELECT id FROM refunds WHERE tender_id = ?', t.id)).toEqual([]);
  });

  it('cannot keep a withheld deposit that already went back to the client', async () => {
    const deposits = await balance(w, '2100');
    const v = await withheld('KEEP-1');
    ok(await w.manager.post(url(w, `tenders/${v.tender}/dispute`), { open: true, note: 'Klien membantah' }));
    await giveBack(v.tender);
    expect((await w.manager.post(url(w, `deposits/${v.id}/review`), { decision: 'keep', reason: 'Tidak datang' })).status).toBe(409);
    expect(await balance(w, '4300')).toBe(0);
    expect(await balance(w, '2100')).toBe(deposits);
  });

  it('takes a kept deposit out of the fees again when it has to be given back', async () => {
    const [deposits, fees] = [await balance(w, '2100'), await balance(w, '4300')];
    const v = await withheld('KEEP-2');
    ok(await w.manager.post(url(w, `deposits/${v.id}/review`), { decision: 'keep', reason: 'Tidak datang' }));
    expect(await balance(w, '4300')).toBe(fees - 150_000);
    ok(await w.manager.post(url(w, `tenders/${v.tender}/dispute`), { open: true, note: 'Klien membantah' }));
    await giveBack(v.tender);
    expect(await balance(w, '4300')).toBe(fees);
    expect(await balance(w, '2100')).toBe(deposits);
    expect(await booksBalance()).toBe(true);
  });
});
