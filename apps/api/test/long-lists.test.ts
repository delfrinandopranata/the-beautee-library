import { beforeAll, describe, expect, it } from 'vitest';
import { account } from './desk-helpers.ts';
import { doneVisit, draft, ok, url } from './finance-helpers.ts';
import { at, day, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world({ depositBps: 5000, depositThreshold: 100_000 });
});
const list = async (path: string) => ok(await w.owner.get(url(w, path)));

/** Copies of one row, with what differs. */
async function copies(table: string, id: string, n: number, change: (i: number) => Record<string, string | number | null>): Promise<void> {
  const [row] = await sql(`SELECT * FROM ${table} WHERE id = ?`, id);
  for (let i = 1; i <= n; i++) {
    const { channel, ...kept } = row;
    const next = { ...kept, ...(table === 'tenders' ? {} : channel === undefined ? {} : { channel }), id: `${id}_${i}`, ...change(i) };
    const keys = Object.keys(next);
    await sql(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...(Object.values(next) as string[]));
  }
}

describe('lists longer than one page', () => {
  it('TBL-066 the till says that there are more unpaid bills and shows them when asked', async () => {
    const d = await draft(w);
    await copies('invoices', d.id, 59, () => ({}));
    const first = await list('till');
    expect([first.open.length, first.more]).toEqual([50, { ready: false, open: true, recent: false }]);
    const all = await list('till?shown=100');
    expect([all.open.length, all.more.open]).toEqual([60, false]);
    expect((await w.owner.get(url(w, 'till?shown=501'))).status).toBe(422);
  });

  it('TBL-072 the expenses of a month add up to all of them, not to the ones on screen', async () => {
    const today = day(0);
    const e = ok(
      await w.manager.post(url(w, 'expenses'), { date: today, account: '6100', supplier: 'Toko', description: 'Handuk', amount: 1_000, paidFrom: '1010', reference: '' }),
    );
    await copies('expenses', e.id, 120, () => ({ state: 'approved' }));
    const d = await list(`expenses?from=${today}&to=${today}`);
    expect([d.expenses.length, d.more, d.spent]).toEqual([100, true, 120_000]);
    // What waits for a decision comes first, so it is never among the ones left out.
    expect(d.expenses[0].state).toBe('submitted');
  });

  it('TBL-062 a deposit to give back stays in the list however many later ones are done', async () => {
    const v = await doneVisit(w, at(1, '10:00'));
    await sql("UPDATE visits SET state = 'completed', billed = 1 WHERE id = ?", v.id);
    const [t, e] = ['tnd_seed', 'dep_seed'];
    await sql(
      "INSERT INTO tenders (id, branch_id, purpose, visit_id, method, amount, state, reference, created_by) VALUES (?, ?, 'deposit', ?, 'qris', 1000, 'verified', 'R0', 'x')",
      t,
      w.branch,
      v.id,
    );
    await sql("INSERT INTO deposit_events (id, visit_id, tender_id, kind, amount, actor) VALUES (?, ?, ?, 'verified', 1000, 'x')", e, v.id, t);
    await copies('visits', v.id, 205, (i) => ({ code: `L${i}`, starts: at(2, '10:00') + i, ends: at(2, '11:00') + i }));
    await copies('tenders', t, 205, (i) => ({ visit_id: `${v.id}_${i}`, reference: `R${i}` }));
    await copies('deposit_events', e, 205, (i) => ({ visit_id: `${v.id}_${i}`, tender_id: `${t}_${i}` }));
    await copies('deposit_events', e, 205, (i) => ({ id: `use_${i}`, kind: 'applied', visit_id: `${v.id}_${i}`, tender_id: `${t}_${i}` }));
    await sql("INSERT INTO deposit_events (id, visit_id, tender_id, kind, amount, actor) VALUES ('rel', ?, ?, 'released', 1000, 'x')", v.id, t);
    const d = await list('deposits');
    expect(d.toReturn.map((x: { id: string; amount: number }) => [x.id, x.amount])).toEqual([[v.id, 1000]]);
    expect(d.more).toBe(false);
  });

  it('TBL-053 a long history keeps every note whole and names the products of each visit shown', async () => {
    const c = await account('lama');
    const { id } = await doneVisit(w, at(3, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    const [v] = await sql('SELECT id, code FROM visits WHERE id = ?', id);
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', c.clientId, v.id);
    await copies('visits', v.id, 54, (i) => ({ code: `H${i}`, starts: at(-i, '10:00'), ends: at(-i, '11:00') }));
    const [u] = await sql("SELECT id FROM users WHERE kind = 'staff' LIMIT 1");
    const note = async (id: string, thread: string, number: number, when: number) =>
      sql(
        "INSERT INTO care_notes (id, thread_id, number, client_id, visit_id, branch_id, kind, body, author, at) VALUES (?, ?, ?, ?, ?, ?, 'formula', ?, ?, ?)",
        id,
        thread,
        number,
        c.clientId,
        v.id,
        w.branch,
        `v${number}`,
        `staff:${u.id}`,
        when,
      );
    for (let i = 0; i < 52; i++) await note(`n${i}`, `t${i}`, 1, 1000 + i);
    // The oldest note was corrected today, so it is the newest thread and still comes with its first words.
    await note('fix', 't0', 2, 9_000);
    ok(await w.manager.post(url(w, 'care/grants'), { userId: w.mira.userId, visitCode: v.code, purpose: 'Pemeriksaan keluhan', hours: 2 }));
    const h = ok(await w.mira.get(url(w, `care/clients/${c.clientId}/history`)));
    expect([h.notes.length, h.visits.length, h.more]).toEqual([50, 50, true]);
    expect(h.notes[0]).toMatchObject({ id: 't0', body: 'v2', earlier: [{ body: 'v1' }] });
    const all = ok(await w.mira.get(url(w, `care/clients/${c.clientId}/history?shown=100`)));
    expect([all.notes.length, all.visits.length, all.more]).toEqual([52, 55, false]);
    const p = await list(`clients/${c.clientId}`);
    expect([p.visits.length, p.more]).toEqual([50, { visits: true, notes: false }]);
  });
});
