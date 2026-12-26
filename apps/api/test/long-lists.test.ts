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

  it('TBL-084 a client sees every credit that has money left, the first to expire on top, and can read their points back to the start', async () => {
    const c = await account('kredit');
    const credit = async (id: string, amount: number, expires: number | null, at: number) => {
      await sql(
        "INSERT INTO credit_accounts (id, client_id, branch_id, kind, expires_at, created_by, created_at) VALUES (?, ?, ?, 'goodwill', ?, 'x', ?)",
        id,
        c.clientId,
        w.branch,
        expires,
        at,
      );
      await sql('INSERT INTO credit_entries (id, account_id, amount, source, at) VALUES (?, ?, 5000, ?, ?)', `${id}_in`, id, `test:${id}`, at);
      if (!amount) await sql('INSERT INTO credit_entries (id, account_id, amount, source, at) VALUES (?, ?, -5000, ?, ?)', `${id}_out`, id, `test:${id}:out`, at);
    };
    const soon = at(20, '10:00');
    // Money given long ago, behind 60 credits that are used up.
    await credit('old', 5000, null, 1000);
    await credit('ends', 5000, soon, 1001);
    for (let i = 0; i < 60; i++) await credit(`used${i}`, 0, null, 2000 + i);
    for (let i = 0; i < 35; i++)
      await sql("INSERT INTO points (id, client_id, kind, amount, source, at) VALUES (?, ?, 'reverse', -1, ?, ?)", `p${i}`, c.clientId, `t:${i}`, 1000 + i);
    const mine = ok(await c.get('/v1/me/rewards'));
    expect(mine.credit.map((x: { id: string }) => x.id)).toEqual(['ends', 'old']);
    expect([mine.history.length, mine.more]).toEqual([30, true]);
    const all = ok(await c.get('/v1/me/rewards?shown=60'));
    expect([all.history.length, all.more, all.history.at(-1).id]).toEqual([35, false, 'p0']);
    const prepaid = ok(await c.get('/v1/me/prepaid'));
    expect([prepaid.credits.length, prepaid.more, prepaid.credits.slice(0, 2).map((x: { id: string }) => x.id)]).toEqual([50, true, ['ends', 'old']]);
    const whole = ok(await c.get('/v1/me/prepaid?shown=100'));
    expect([whole.credits.length, whole.more]).toEqual([62, false]);
  });

  it('TBL-021 a client pages through past visits without losing one that started at the same time', async () => {
    const c = await account('kembar');
    const { id } = await doneVisit(w, at(4, '10:00'));
    await sql("UPDATE visits SET client_id = ?, state = 'completed', starts = ?, ends = ? WHERE id = ?", c.clientId, at(-3, '10:00'), at(-3, '11:00'), id);
    await copies('visits', id, 24, (i) => ({ code: `K${i}` }));
    const seen: string[] = [];
    let next: string | null = '';
    while (next !== null) {
      const p: { past: { id: string }[]; next: string | null } = ok(await c.get(`/v1/me/visits${next ? `?cursor=${next}` : ''}`));
      seen.push(...p.past.map((v) => v.id));
      next = p.next;
    }
    expect([seen.length, new Set(seen).size]).toEqual([25, 25]);
  });

  it('TBL-083 the site says when an outlet has more reviews than it shows', async () => {
    const { id } = await doneVisit(w, at(5, '10:00'));
    const c = await account('ulas');
    await sql("UPDATE visits SET state = 'completed', client_id = ? WHERE id = ?", c.clientId, id);
    await sql(
      "INSERT INTO consents (id, client_id, purpose, granted, document, actor, origin_client_id) VALUES ('cns_u', ?, 'testimonial', 1, 'x', 'x', ?)",
      c.clientId,
      c.clientId,
    );
    await copies('visits', id, 8, (i) => ({ code: `U${i}` }));
    for (let i = 1; i <= 8; i++)
      await sql(
        "INSERT INTO reviews (id, visit_id, client_id, branch_id, rating, body, display_name, private, state, created_at) VALUES (?, ?, ?, ?, 5, 'Bagus', 'Ayu', 0, 'approved', ?)",
        `r${i}`,
        `${id}_${i}`,
        c.clientId,
        w.branch,
        1000 + i,
      );
    const [b] = await sql('SELECT slug FROM branches WHERE id = ?', w.branch);
    const some = ok(await c.get(`/v1/reviews?branch=${b.slug}&limit=6`));
    expect([some.items.length, some.count, some.more]).toEqual([6, 8, true]);
    const all = ok(await c.get(`/v1/reviews?branch=${b.slug}&limit=50`));
    expect([all.items.length, all.more]).toEqual([8, false]);
  });

  it('TBL-078 own earnings and statements say when they go further back', async () => {
    const [s] = await sql('SELECT id FROM staff WHERE id = ?', w.staff.rani);
    for (let i = 0; i < 55; i++)
      await sql(
        "INSERT INTO earnings (id, branch_id, staff_id, kind, amount, date, source) VALUES (?, ?, ?, 'adjustment', 100, ?, ?)",
        `ern${i}`,
        w.branch,
        s.id,
        day(-1),
        `t:${i}`,
      );
    const own = ok(await w.rani.get(url(w, 'my-earnings')));
    expect([own.entries.length, own.open.total, own.more]).toEqual([50, 5500, { entries: true, statements: false }]);
    expect(ok(await w.rani.get(url(w, 'my-earnings?shown=100'))).more.entries).toBe(false);
  });
});
