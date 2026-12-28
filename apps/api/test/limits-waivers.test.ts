import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { openDrawer, prepaid, sold, storedValue } from './finance-helpers.ts';
import { at, bookDesk, type Client, contact, key, member, pick, sql, type World, world } from './helpers.ts';
import { ok, url } from './insight-helpers.ts';

let w: World;
let elsewhere: Client;
let n = 0;
beforeAll(async () => {
  openDay();
  // Every cancellation within a week is late and costs half of the price.
  w = await world({ freeCancelMinutes: 7 * 1440 });
  elsewhere = await member('elsewhere', [{ role: 'manager', branchId: w.other }]);
  await openDrawer(w);
  await storedValue(w, true);
});
const FEE = 90_000;
const slot = () => at(2 + Math.floor(n / 4), `${9 + 2 * (n++ % 4)}:00`.padStart(5, '0'));
/** A confirmed haircut, with money received for it when asked. */
async function visit(deposit = 0, extra: object = {}) {
  const id = ok(await bookDesk(w, slot(), [pick(w.service.cut, w.staff.rani)], extra)).visitId as string;
  if (deposit) ok(await w.desk.post(url(w, 'deposits/verify'), { visitId: id, channel: 'transfer', amount: deposit, reference: `REF-${n}`, seenInMerchantRecord: true }));
  return id;
}
const versionOf = async (id: string) => (await sql('SELECT version FROM visits WHERE id = ?', id))[0].version;
const cancel = async (c: Client, id: string, change: object = {}) =>
  c.post(url(w, `visits/${id}/close`), { reason: 'salon', note: 'Rani sakit', version: await versionOf(id), acceptFee: 0, ...change });
const decide = (c: Client, id: string, decision: 'approve' | 'refuse', k = key()) => c.post(url(w, `visits/${id}/waiver`), { decision, reason: 'Sudah dicek' }, k);
const waiver = (id: string) => sql('SELECT state, fee, requested_by, decided_by FROM fee_waivers WHERE visit_id = ?', id);
const deposits = (id: string) => sql("SELECT kind, amount FROM deposit_events WHERE visit_id = ? AND kind <> 'verified' ORDER BY kind", id);

describe('a late cancellation recorded as the salon’s own', () => {
  it('by reception takes effect at once, and the money waits for someone who may waive the fee', async () => {
    const id = await visit(50_000);
    expect(ok(await w.desk.get(url(w, `visits/${id}`))).salonWaits).toBe(FEE);
    expect(ok(await cancel(w.desk, id))).toMatchObject({ state: 'cancelled', fee: 0, refundable: 0, withheld: 0, waits: true });
    expect(await sql('SELECT state FROM visits WHERE id = ?', id)).toEqual([{ state: 'cancelled' }]);
    expect(await deposits(id)).toEqual([]);
    const list = ok(await w.desk.get(url(w, 'deposits')));
    expect(list.waivers).toMatchObject([{ id, amount: FEE, requestedBy: 'desk', note: 'Rani sakit' }]);
    expect(list.stranded).toEqual([]);
    expect(ok(await w.manager.get(url(w, 'reports/attention'))).items).toContainEqual(expect.objectContaining({ kind: 'waivers', n: 1 }));
    // Who may decide in this outlet hears of it, and is no longer asked once it is decided.
    const asked = async (c: Client) =>
      ok(await c.get('/v1/me/notices')).items.filter((x: { kind: string; visitId: string; unread: boolean }) => x.kind === 'waiver_waits' && x.visitId === id && x.unread).length;
    expect([await asked(w.manager), await asked(w.owner), await asked(w.desk), await asked(elsewhere)]).toEqual([1, 1, 0, 0]);
    // Reception can neither agree with itself nor free the money another way.
    expect((await decide(w.desk, id, 'approve')).status).toBe(403);
    expect((await decide(elsewhere, id, 'approve')).status).toBe(403);
    expect((await w.desk.post(url(w, `deposits/${id}/release`), {})).body.code).toBe('waiver_open');
    const k = key();
    expect(ok(await decide(w.manager, id, 'approve', k))).toEqual({ fee: 0, refundable: 50_000, withheld: 0 });
    ok(await decide(w.manager, id, 'approve', k));
    expect(await asked(w.owner)).toBe(0);
    // Reception hears the answer once, although the request was repeated.
    const told = ok(await w.desk.get('/v1/me/notices')).items;
    expect(told.filter((x: { kind: string }) => x.kind === 'fee_waived')).toMatchObject([{ visitId: id }]);
    expect((await decide(w.manager, id, 'refuse')).body.code).toBe('already_decided');
    expect(await deposits(id)).toEqual([{ kind: 'released', amount: 50_000 }]);
    expect(await waiver(id)).toEqual([{ state: 'approved', fee: FEE, requested_by: 'staff:usr_desk', decided_by: 'staff:usr_manager' }]);
    expect((await sql("SELECT actor, detail FROM audit WHERE action = 'visit.fee_waived' AND target = ?", id))[0]).toEqual({
      actor: 'staff:usr_manager',
      detail: JSON.stringify({ fee: FEE, withheld: 0 }),
    });
  });

  it('that is not accepted costs what it would have cost, also of a larger deposit', async () => {
    const id = await visit(120_000);
    ok(await cancel(w.desk, id));
    expect(ok(await decide(w.manager, id, 'refuse'))).toEqual({ fee: FEE, refundable: 30_000, withheld: FEE });
    expect(await deposits(id)).toEqual([
      { kind: 'released', amount: 30_000 },
      { kind: 'withheld', amount: FEE },
    ]);
    // Money that is kept still goes through the review of every late cancellation.
    expect(ok(await w.manager.get(url(w, 'deposits'))).toReview.map((v: any) => v.id)).toContain(id);
  });

  it('is decided once when two people answer at the same moment', async () => {
    const id = await visit(50_000);
    ok(await cancel(w.desk, id));
    const r = await Promise.all([decide(w.manager, id, 'approve'), decide(w.owner, id, 'refuse')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await deposits(id)).toHaveLength(1);
  });

  it('by someone who may waive fees needs nobody else, and is recorded with their name', async () => {
    const id = await visit(50_000);
    expect(ok(await w.owner.get(url(w, `visits/${id}`))).salonWaits).toBe(0);
    // The owner works alone: everyone else has left.
    await sql("UPDATE users SET status = 'ended' WHERE kind = 'staff' AND id <> 'usr_owner'");
    expect(ok(await cancel(w.owner, id))).toMatchObject({ refundable: 50_000, waits: false });
    await sql("UPDATE users SET status = 'active' WHERE kind = 'staff'");
    expect(await waiver(id)).toEqual([{ state: 'approved', fee: FEE, requested_by: 'staff:usr_owner', decided_by: 'staff:usr_owner' }]);
    expect(await deposits(id)).toEqual([{ kind: 'released', amount: 50_000 }]);
  });

  it('keeps a package visit reserved until the decision', async () => {
    const first = await visit();
    const clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', first))[0].client_id;
    const plan = ok(
      await w.manager.post('/v1/plans', {
        kind: 'package',
        nameId: 'P',
        nameEn: 'P',
        price: 500_000,
        serviceIds: [w.service.cut],
        branchIds: [w.branch],
        visits: 5,
        validDays: 90,
      }),
    ).id;
    ok(await w.manager.post(`/v1/plans/${plan}/state`, { kind: 'package', state: 'active' }));
    await sold(w, { clientId, lines: [prepaid('package', plan)] });
    const packageId = (await sql('SELECT id FROM packages WHERE client_id = ?', clientId))[0].id;
    for (const [decision, state] of [
      ['approve', 'released'],
      ['refuse', 'used'],
    ] as const) {
      const id = await visit(0, { clientId, contact: null });
      const itemId = (await sql('SELECT id FROM visit_items WHERE visit_id = ?', id))[0].id;
      ok(await w.desk.post(url(w, `visits/${id}/packages`), { itemId, packageId }));
      ok(await cancel(w.desk, id));
      const use = async () => (await sql('SELECT id, state FROM package_uses WHERE visit_id = ?', id))[0];
      expect((await use()).state).toBe('reserved');
      expect((await w.desk.post(url(w, `package-uses/${(await use()).id}/release`), {})).body.code).toBe('waiver_open');
      ok(await decide(w.manager, id, decision));
      expect((await use()).state).toBe(state);
    }
  });

  it('asks nobody when no fee would have been due, or when the client pays it', async () => {
    const early = ok(await bookDesk(w, at(12, '10:00'), [pick(w.service.cut, w.staff.rani)])).visitId;
    expect(ok(await cancel(w.desk, early)).waits).toBe(false);
    const late = await visit(50_000);
    expect(ok(await cancel(w.desk, late, { reason: 'client', acceptFee: FEE }))).toMatchObject({ fee: FEE, withheld: 50_000, waits: false });
    expect(await sql('SELECT visit_id FROM fee_waivers WHERE visit_id IN (?, ?)', early, late)).toEqual([]);
    expect((await decide(w.manager, late, 'approve')).status).toBe(404);
  });

  it('covers each late visit of a repeat booking', async () => {
    const r = ok(
      await w.desk.post(url(w, 'series'), {
        selections: [pick(w.service.cut, w.staff.mira)],
        everyDays: 7,
        occurrences: [
          { index: 0, start: at(5, '10:00') },
          { index: 1, start: at(12, '10:00') },
        ],
        contact: contact('Rutin'),
        termsExplained: true,
      }),
    );
    expect(ok(await w.desk.get(url(w, `series/${r.seriesId}`))).salonWaits).toBe(true);
    expect(ok(await w.desk.post(url(w, `series/${r.seriesId}/cancel`), { from: 0, reason: 'salon', acceptFee: 0 }))).toEqual({ cancelled: 2, fee: 0, waits: 1 });
    expect(await sql('SELECT visit_id, state FROM fee_waivers WHERE visit_id IN (SELECT id FROM visits WHERE series_id = ?)', r.seriesId)).toEqual([
      { visit_id: r.visits[0].id, state: 'pending' },
    ]);
  });

  it('is still asked for after a late visit was moved out of the late window', async () => {
    const move = async (c: Client, id: string, start: number) => ok(await c.post(url(w, `visits/${id}/move`), { start, version: await versionOf(id), reason: 'Minta pindah' }));
    const byClient = { reason: 'client', acceptFee: 0 };
    const id = await visit(50_000);
    await move(w.desk, id, at(15, '09:00'));
    expect(ok(await w.desk.get(url(w, `visits/${id}`)))).toMatchObject({ clientWaits: FEE, salonWaits: FEE });
    expect(ok(await cancel(w.desk, id, byClient))).toMatchObject({ fee: 0, refundable: 0, waits: true });
    expect(await waiver(id)).toMatchObject([{ state: 'pending', fee: FEE }]);
    ok(await decide(w.manager, id, 'refuse'));
    expect(await deposits(id)).toEqual([{ kind: 'withheld', amount: 50_000 }]);
    // A manager who moves it has agreed, and a move in good time leaves nothing open.
    const agreed = await visit();
    await move(w.manager, agreed, at(15, '11:00'));
    expect(ok(await cancel(w.desk, agreed, byClient)).waits).toBe(false);
    const early = ok(await bookDesk(w, at(16, '10:00'), [pick(w.service.cut, w.staff.rani)])).visitId;
    await move(w.desk, early, at(17, '10:00'));
    expect(ok(await cancel(w.desk, early, byClient)).waits).toBe(false);
  });

  it('is still asked for after a late repeat booking was moved together', async () => {
    const r = ok(
      await w.desk.post(url(w, 'series'), {
        selections: [pick(w.service.cut, w.staff.mira)],
        everyDays: 7,
        occurrences: [
          { index: 0, start: at(6, '10:00') },
          { index: 1, start: at(13, '10:00') },
        ],
        contact: contact('Pindah'),
        termsExplained: true,
      }),
    );
    const occurrences = [
      { index: 0, start: at(9, '10:00') },
      { index: 1, start: at(16, '14:00') },
    ];
    ok(await w.desk.post(url(w, `series/${r.seriesId}/move`), { from: 0, occurrences, reason: 'Libur' }));
    expect(ok(await w.desk.get(url(w, `series/${r.seriesId}`))).visits.map((v: any) => v.lost.client)).toEqual([FEE, 0]);
    expect(ok(await w.desk.post(url(w, `series/${r.seriesId}/cancel`), { from: 0, reason: 'client', acceptFee: 0 })).waits).toBe(1);
  });
});
