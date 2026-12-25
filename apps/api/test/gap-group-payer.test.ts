import { beforeAll, describe, expect, it } from 'vitest';
import { erasable } from '../src/modules/privacy/erase.ts';
import { openDay } from './care-helpers.ts';
import { cart, complete, issue, ok, openDrawer, payCash, sale, url } from './finance-helpers.ts';
import { type Client, contact, guest, member, now, pick, sql, type World, world } from './helpers.ts';
import { system } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
});
let quarters = 0;
/** Two guests booked together, one after the other, and the client record of each. */
async function group(payer: number | null, names: [string, string]) {
  quarters += 5;
  const members = names.map((name, i) => ({
    selections: [pick(w.service.cut, w.staff[i ? 'rani' : 'mira'])],
    start: now() + quarters * 900,
    contact: { ...contact(name), phone: `+62 813 5555 ${10 + quarters}${i}` },
  }));
  const made = ok(await w.desk.post(url(w, 'parties'), { name: `Pesta ${names[0]}`, members, payer, allowPartial: false, termsExplained: true }));
  const visits = await Promise.all(
    made.visits.map(async (v: any) => ({ id: v.id, token: v.token, client: (await sql('SELECT client_id AS c FROM visits WHERE id = ?', v.id))[0].c as string })),
  );
  return { id: made.partyId as string, payer: visits[0], other: visits[1] };
}
const till = async (c: Client = w.desk) => ok(await c.get(url(w, 'till')));

describe('the chosen payer of a group reaches checkout (TBL-040)', () => {
  it('whoever bills any visit of the group sees who pays, and the bill records it', async () => {
    const g = await group(0, ['Ratna Pembayar', 'Wulan Tamu']);
    await sql("UPDATE visits SET request_note = 'private request' WHERE id = ?", g.payer.id);
    await complete(g.other.id);
    expect((await till()).ready.find((v: any) => v.id === g.other.id)).toMatchObject({ client: 'Wulan Tamu', payer: 'Ratna Pembayar' });
    const { id } = ok(await w.desk.post(url(w, 'sales'), { visitId: g.other.id }));
    const d = await sale(w, id);
    expect([d.client.name, d.payer]).toEqual(['Wulan Tamu', { id: g.payer.client, name: 'Ratna Pembayar' }]);
    expect((await till()).open.find((s: any) => s.id === id)).toMatchObject({ client: 'Wulan Tamu', payer: 'Ratna Pembayar' });
    // Saving the cart keeps it, and a client sent along cannot replace the guest or the payer.
    const saved = ok(await w.desk.put(url(w, `sales/${id}/cart`), { ...cart({ clientId: g.payer.client }), version: d.version }));
    expect([saved.client.name, saved.payer.name]).toEqual(['Wulan Tamu', 'Ratna Pembayar']);
    await issue(w, saved);
    const bill = await sale(w, id);
    expect([bill.state, bill.client.name, bill.payer]).toEqual(['issued', 'Wulan Tamu', { id: g.payer.client, name: 'Ratna Pembayar' }]);
    const [row] = await sql('SELECT i.client_id, i.party_id, p.payer_client_id AS payer FROM invoices i JOIN parties p ON p.id = i.party_id WHERE i.id = ?', id);
    expect(row).toEqual({ client_id: g.other.client, party_id: g.id, payer: g.payer.client });
    await payCash(w, id);
    expect((await till()).recent.find((s: any) => s.id === id)).toMatchObject({ payer: 'Ratna Pembayar' });
    // Only the name: nothing else of the payer or of their visit comes along.
    for (const view of [saved, bill, await till()]) expect(JSON.stringify(view)).not.toMatch(/private|813 ?5555/);
    expect(JSON.stringify(bill)).not.toContain(g.payer.id);
    // The guest's own receipt says nothing about who else was in the group.
    const c = await guest();
    c.visitToken = g.other.token;
    const receipt = ok(await c.get(`/v1/visits/${g.other.id}/receipt`));
    expect(receipt.totals.due).toBe(0);
    expect(JSON.stringify(receipt)).not.toMatch(/Ratna|cli_/);
  });

  it('a bill made before this was recorded shows the payer and records it when it is issued', async () => {
    const g = await group(0, ['Sinta Lama', 'Tari Lama']);
    await complete(g.other.id);
    const { id } = ok(await w.desk.post(url(w, 'sales'), { visitId: g.other.id }));
    await sql('UPDATE invoices SET party_id = NULL WHERE id = ?', id);
    const d = await sale(w, id);
    expect(d.payer.name).toBe('Sinta Lama');
    await issue(w, d);
    expect(await sql('SELECT party_id FROM invoices WHERE id = ?', id)).toEqual([{ party_id: g.id }]);
  });

  it('names nobody when everyone pays their own, or there is no group', async () => {
    const g = await group(null, ['Umi Sendiri', 'Vina Sendiri']);
    await complete(g.other.id);
    expect((await till()).ready.find((v: any) => v.id === g.other.id).payer).toBeNull();
    const own = ok(await w.desk.post(url(w, 'sales'), { visitId: g.other.id }));
    expect((await sale(w, own.id)).payer).toBeNull();
    const counter = ok(await w.desk.post(url(w, 'sales'), { visitId: null }));
    expect((await sale(w, counter.id)).payer).toBeNull();
  });

  it('is closed to another outlet and to practitioners', async () => {
    const g = await group(0, ['Wati Tutup', 'Yuni Tutup']);
    await complete(g.other.id);
    const { id } = ok(await w.desk.post(url(w, 'sales'), { visitId: g.other.id }));
    const outsider = await member('ubudpay', [{ role: 'reception', branchId: w.other }]);
    expect((await outsider.get(url(w, `sales/${id}`, w.other))).status).toBe(404);
    expect((await outsider.get(url(w, 'till'))).status).toBe(403);
    expect((await outsider.post(url(w, 'sales', w.other), { visitId: g.other.id })).status).toBe(404);
    expect((await w.rani.get(url(w, `sales/${id}`))).status).toBe(403);
  });

  it('a payer with an unpaid group bill is not taken out of the records', async () => {
    const g = await group(0, ['Zahra Hutang', 'Ayu Hutang']);
    await complete(g.other.id);
    const { id } = ok(await w.desk.post(url(w, 'sales'), { visitId: g.other.id }));
    await issue(w, await sale(w, id));
    await sql("UPDATE visits SET state = 'cancelled' WHERE id = ?", g.payer.id);
    expect((await erasable(system(), g.payer.client)).blockers).toEqual([{ kind: 'bills', n: 1 }]);
    await payCash(w, id);
    expect((await erasable(system(), g.payer.client)).blockers).toEqual([]);
  });
});
