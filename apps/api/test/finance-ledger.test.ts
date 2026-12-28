import { addDays } from '@tbl/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { balance, booksBalance, cart, doneVisit, draft, issue, journal, ok, openDrawer, payWith, product, rate, retail, sale, sold, url } from './finance-helpers.ts';
import { at, day, key, member, now, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
beforeAll(async () => {
  openDay();
  w = await world();
  serum = await retail(w, 50_000, 60);
  await openDrawer(w);
  await rate(w, 1000, { applies: 'product' });
  await rate(w, 3000);
});
const lastMonth = () => addDays(`${day(0).slice(0, 7)}-01`, -1);
const later = async (days: number) => {
  pass(days * 1440);
  await sql('UPDATE sessions SET expires_at = ?, seen_at = ?', now() + 40_000, now());
};

describe('TBL-069 ledger', () => {
  it('posts only balanced journals and never changes them', async () => {
    await sold(w, { lines: [product(serum)] });
    expect(await booksBalance()).toBe(true);
    const lines = (d: number, c: number) => ({
      date: day(0),
      memo: 'Setoran modal',
      entries: [
        { account: '1010', debit: d, credit: 0 },
        { account: '3000', debit: 0, credit: c },
      ],
    });
    expect((await w.finance.post(url(w, 'journals'), lines(100, 90))).body.code).toBe('journal_unbalanced');
    expect((await w.manager.post(url(w, 'journals'), lines(100, 100))).status).toBe(403);
    await journal(w, lines(1_000_000, 1_000_000));
    await expect(sql("UPDATE entries SET debit = 5 WHERE account = '1010'")).rejects.toThrow('journal_immutable');
    await expect(sql('DELETE FROM journals')).rejects.toThrow();
    const book = ok(await w.finance.get(url(w, `ledger?from=${day(0)}&to=${day(0)}`)));
    expect(book.balances.reduce((a: number, b: any) => a + b.debit - b.credit, 0)).toBe(0);
    const manual = book.journals.find((j: any) => j.sourceType === 'manual');
    const reversals = await Promise.all([1, 2].map(() => w.finance.post(url(w, `journals/${manual.id}/reverse`), { reason: 'Salah' })));
    expect(reversals.map((r) => r.status).sort()).toEqual([201, 409]);
    const automatic = book.journals.find((j: any) => j.sourceType === 'invoice');
    expect((await w.finance.post(url(w, `journals/${automatic.id}/reverse`), { reason: 'x' })).body.code).toBe('reverse_at_source');
    expect(await booksBalance()).toBe(true);
  });

  it('opens one account, and each posting names the bill it was made for', async () => {
    const bill = await sold(w, { lines: [product(serum)] });
    const read = async (query: string) => ok(await w.finance.get(url(w, `ledger?from=${day(0)}&to=${day(0)}${query}`)));
    const book = await read('&account=4100');
    expect(book.journals.length).toBeGreaterThan(0);
    // The postings add up to the balance that was pressed.
    const moved = book.journals.flatMap((j: any) => j.entries.filter((e: any) => e.account === '4100')).reduce((a: number, e: any) => a + e.debit - e.credit, 0);
    const total = book.balances.find((b: any) => b.code === '4100');
    expect(moved).toBe(total.debit - total.credit);
    const mine = (await read('')).journals.filter((j: any) => j.postedFor?.invoiceId === bill);
    expect(mine.map((j: any) => j.sourceType).sort()).toEqual(['goods', 'invoice', 'tender']);
    const [{ number }] = await sql('SELECT number FROM invoices WHERE id = ?', bill);
    expect(mine.every((j: any) => j.postedFor.ref === number)).toBe(true);
    // A journal typed by hand belongs to no bill.
    expect((await read('')).journals.filter((j: any) => j.sourceType === 'manual').every((j: any) => j.postedFor === null)).toBe(true);
  });

  it('imports a statement once, so fees and bank receipts are never doubled', async () => {
    const one = await draft(w, { lines: [product(serum, 2)] });
    await issue(w, one);
    await payWith(w, one.id, 'qris', 'QR-300');
    const clearing = await balance(w, '1100');
    const body = {
      provider: 'Bank Merchant',
      method: 'qris',
      statementId: 'ST-2026-01',
      date: day(0),
      lines: [
        { reference: 'QR-300', gross: 100_000, fee: 700 },
        { reference: 'QR-404', gross: 20_000, fee: 140 },
      ],
    };
    const k = key();
    const first = await w.finance.post(url(w, 'settlements'), body, k);
    expect(first.body).toMatchObject({ matched: 1, exceptions: 1, fee: 840, net: 119_160 });
    expect((await w.finance.post(url(w, 'settlements'), body, k)).status).toBe(200);
    expect((await w.finance.post(url(w, 'settlements'), { ...body, provider: 'bank merchant' })).body.code).toBe('settlement_imported');
    expect((await w.owner.post(url(w, 'settlements'), { ...body, statementId: 'ST-2', lines: [body.lines[0]] })).body).toMatchObject({ matched: 0, exceptions: 1 });
    expect((await sql("SELECT SUM(e.debit) AS n FROM entries e JOIN journals j ON j.id = e.journal_id WHERE e.account = '5300' AND j.source_id = ?", first.body.id))[0].n).toBe(
      840,
    );
    const bank = await balance(w, '1010');
    const match = { bankReference: 'BANK-1', amount: 119_160, date: day(0) };
    expect((await w.finance.post(url(w, `settlements/${first.body.id}/bank`), { ...match, amount: 1 })).body.code).toBe('bank_amount_differs');
    const matches = await Promise.all([1, 2].map(() => w.finance.post(url(w, `settlements/${first.body.id}/bank`), match)));
    expect(matches.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await balance(w, '1010')).toBe(bank + 119_160);
    expect(await balance(w, '1100')).toBe(clearing - 120_000);
    const [open] = ok(await w.finance.get(url(w, 'settlements'))).exceptions.filter((e: any) => e.reference === 'QR-404');
    ok(await w.finance.post(url(w, `settlement-lines/${open.id}/resolve`), { tenderId: null, note: 'Milik outlet lain' }));
    expect(await booksBalance()).toBe(true);
  });

  it('TBL-069 takes back a statement that was imported wrongly, and the right one can follow', async () => {
    const one = await draft(w, { lines: [product(serum, 1)] });
    await issue(w, one);
    await payWith(w, one.id, 'qris', 'QR-WRONG');
    const [fees, clearing] = [await balance(w, '5300'), await balance(w, '1100')];
    const body = (statementId: string, fee: number) => ({
      provider: 'Bank Merchant',
      method: 'qris',
      statementId,
      date: day(0),
      lines: [
        { reference: 'QR-WRONG', gross: 50_000, fee },
        { reference: 'QR-NONE', gross: 9_000, fee: 0 },
      ],
    });
    const wrong = ok(await w.finance.post(url(w, 'settlements'), body('ST-WRONG', 3500)));
    const { lines } = ok(await w.finance.get(url(w, `settlements/${wrong.id}`)));
    expect(lines.map((l: any) => [l.reference, l.state, l.issue])).toEqual([
      ['QR-NONE', 'exception', 'unknown_reference'],
      ['QR-WRONG', 'matched', ''],
    ]);
    expect(lines[1].invoiceId).toBe(one.id);
    // A second statement skipped the rows of the first, so the first has to stay as long as that one does.
    const later = ok(await w.finance.post(url(w, 'settlements'), body('ST-LATER', 350)));
    const back = (id: string, who = w.finance) => who.post(url(w, `settlements/${id}/withdraw`), {});
    expect((await back(wrong.id)).body.code).toBe('statement_needed');
    expect((await back(wrong.id, w.desk)).status).toBe(403);
    ok(await back(later.id));
    ok(await back(wrong.id));
    expect((await back(wrong.id)).status).toBe(404);
    expect([await balance(w, '5300'), await balance(w, '1100')]).toEqual([fees, clearing]);
    expect(ok(await w.finance.get(url(w, 'settlements?shown=200'))).open.map((p: any) => p.reference)).toContain('QR-WRONG');
    const right = ok(await w.finance.post(url(w, 'settlements'), { ...body('ST-WRONG', 350), lines: [{ reference: 'QR-WRONG', gross: 50_000, fee: 350 }] }));
    expect(right).toMatchObject({ matched: 1, exceptions: 0, net: 49_650 });
    // Once the money is at the bank, the statement stays.
    ok(await w.finance.post(url(w, `settlements/${right.id}/bank`), { bankReference: 'BANK-RIGHT', amount: 49_650, date: day(0) }));
    expect((await back(right.id)).body.code).toBe('already_matched');
    expect(await booksBalance()).toBe(true);
  });

  it('closes a finished month for good and still adds up afterwards', async () => {
    const date = lastMonth();
    await journal(w, {
      date,
      memo: 'Saldo awal',
      entries: [
        { account: '1010', debit: 500_000, credit: 0 },
        { account: '3000', debit: 0, credit: 500_000 },
      ],
    });
    const month = date.slice(0, 7);
    const read = async () => ok(await w.finance.get(url(w, `ledger?from=${day(0)}&to=${day(0)}`))).balances;
    const before = await read();
    expect((await w.finance.post(url(w, 'periods/close'), { month: day(0).slice(0, 7) })).body.code).toBe('month_not_over');
    ok(await w.finance.post(url(w, 'periods/close'), { month }));
    expect(await read()).toEqual(before);
    const late = await w.finance.post(url(w, 'journals'), {
      date,
      memo: 'Terlambat',
      entries: [
        { account: '1010', debit: 1, credit: 0 },
        { account: '3000', debit: 0, credit: 1 },
      ],
    });
    expect(late.body.code).toBe('period_closed');
    await expect(sql("UPDATE periods SET state = 'open'")).rejects.toThrow('period_closed');
  });

  it('exports a safe file and leaves a trace', async () => {
    await journal(w, {
      date: day(0),
      memo: '=HYPERLINK("x")',
      entries: [
        { account: '1010', debit: 5, credit: 0 },
        { account: '3000', debit: 0, credit: 5 },
      ],
    });
    const file = await w.finance.get(url(w, `ledger.csv?from=${day(0)}&to=${day(0)}`));
    expect(file.headers.get('content-type')).toContain('text/csv');
    expect(file.body).toContain(`'=HYPERLINK`);
    expect(file.body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'export.csv'"))[0].n).toBe(1);
    const other = await member('ubud', [{ role: 'finance', branchId: w.other }]);
    for (const c of [w.desk, w.manager, w.rani, other]) expect((await c.get(url(w, `ledger.csv?from=${day(0)}&to=${day(0)}`))).status).toBe(403);
  });
});

describe('TBL-079 expenses', () => {
  const bill = (extra: object = {}) => ({
    date: day(0),
    account: '6100',
    supplier: 'PLN',
    description: 'Listrik',
    amount: 750_000,
    paidFrom: '1010',
    reference: `EXP-${key()}`,
    ...extra,
  });
  it('posts an approved expense once, and only after another person approved it', async () => {
    const id = ok(await w.finance.post(url(w, 'expenses'), bill())).id;
    const before = await balance(w, '6100');
    expect((await w.finance.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 })).body.code).toBe('second_person_required');
    expect((await w.manager.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 })).status).toBe(403);
    expect(await balance(w, '6100')).toBe(before);
    const k = key();
    const r = await Promise.all([1, 2].map(() => w.owner.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await w.owner.post(url(w, `expenses/${id}/decide`), { approve: true, version: 2 }, k)).body.code).toBe('already_decided');
    expect(await balance(w, '6100')).toBe(before + 750_000);
    await expect(sql('UPDATE expenses SET amount = 1 WHERE id = ?', id)).rejects.toThrow('invoice_immutable');
  });

  it('adds up expenses by category, and lists one of them with everything that still waits', async () => {
    const make = async (extra: object, approve = true) => {
      const { id } = ok(await w.finance.post(url(w, 'expenses'), bill(extra)));
      if (approve) ok(await w.owner.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 }));
      return id as string;
    };
    const list = async (more = '') => ok(await w.finance.get(url(w, `expenses?from=${day(0)}&to=${day(0)}${more}`)));
    const of = (l: any, account: string) => l.byAccount.find((x: any) => x.account === account)?.amount ?? 0;
    const before = await list();
    const [power, rent, waits] = [await make({ amount: 100_000 }), await make({ account: '6200', amount: 900_000 }), await make({ amount: 5_000 }, false)];
    const all = await list();
    expect([of(all, '6200') - of(before, '6200'), of(all, '6100') - of(before, '6100'), all.spent - before.spent]).toEqual([900_000, 100_000, 1_000_000]);
    const ids = (await list('&account=6200')).expenses.map((e: any) => e.id);
    expect(ids).toEqual(expect.arrayContaining([rent, waits]));
    expect(ids).not.toContain(power);
    // The totals stay those of the whole period.
    expect((await list('&account=6200')).spent).toBe(all.spent);
    ok(await w.finance.post(url(w, `expenses/${waits}/decide`), { approve: false, version: 1 }));
  });

  it('tells the sender why it was rejected, and lets the sender take it back', async () => {
    const id = ok(await w.manager.post(url(w, 'expenses'), bill())).id;
    const decide = (c: typeof w.owner, body: object, of = id) => c.post(url(w, `expenses/${of}/decide`), { approve: false, version: 1, ...body });
    const row = async (c: typeof w.owner, of = id) => ok(await c.get(url(w, `expenses?from=${day(0)}&to=${day(0)}`))).expenses.find((e: any) => e.id === of);
    const waiting = async (c: typeof w.owner) => ok(await c.get(url(w, 'reports/attention'))).items.find((i: any) => i.kind === 'expenses')?.n ?? 0;
    const [forOwner, forFinance] = [await waiting(w.owner), await waiting(w.finance)];
    expect((await decide(w.finance, {})).body.code).toBe('reason_required');
    expect((await decide(w.stock, { reason: 'Bukan milik saya' })).status).toBe(403);
    expect((await decide(w.desk, { reason: 'x' })).status).toBe(403);
    ok(await decide(w.finance, { reason: 'Nota tidak terbaca' }));
    expect(await row(w.manager)).toMatchObject({ state: 'rejected', reason: 'Nota tidak terbaca', withdrawn: false });
    expect([await waiting(w.owner), await waiting(w.finance)]).toEqual([forOwner - 1, forFinance - 1]);

    const own = ok(await w.finance.post(url(w, 'expenses'), bill())).id;
    // It waits for the owner, not for the person who sent it.
    expect([await waiting(w.owner), await waiting(w.finance), await waiting(w.manager)]).toEqual([forOwner, forFinance - 1, 0]);
    ok(await decide(w.finance, {}, own));
    expect(await row(w.finance, own)).toMatchObject({ state: 'rejected', reason: '', withdrawn: true });
    const kept = ok(await w.stock.post(url(w, 'expenses'), bill())).id;
    expect((await decide(w.stock, { approve: true }, kept)).status).toBe(403);
    ok(await decide(w.stock, {}, kept));
    expect(await waiting(w.owner)).toBe(forOwner - 1);
  });

  it('refuses an invoice that already came in as stock, and one entered twice', async () => {
    const supplier = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Salon Supply' })).id;
    const order = ok(await w.stock.post(url(w, 'stock/orders'), { supplierId: supplier, lines: [{ productId: serum, qty: 10, cost: 200_000 }] })).id;
    await sql(
      "INSERT INTO receipts (id, order_id, branch_id, reference, invoice_reference, lines, total, received_by, at) VALUES ('rcv_1', ?, ?, 'rcv_1', 'inv-88', '[]', 0, 'x', ?)",
      order,
      w.branch,
      now(),
    );
    expect((await w.finance.post(url(w, 'expenses'), bill({ reference: 'INV-88' }))).body.code).toBe('expense_is_stock');
    // Entered first, received later: approval checks again.
    const id = ok(await w.stock.post(url(w, 'expenses'), bill({ reference: 'INV-89', supplier: 'Salon Supply' }))).id;
    await sql(
      "INSERT INTO receipts (id, order_id, branch_id, reference, invoice_reference, lines, total, received_by, at) VALUES ('rcv_2', ?, ?, 'rcv_2', 'INV-89', '[]', 0, 'x', ?)",
      order,
      w.branch,
      now(),
    );
    expect((await w.owner.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 })).body.code).toBe('expense_is_stock');
    ok(await w.finance.post(url(w, 'expenses'), bill({ reference: 'SEWA-1' })));
    expect((await w.finance.post(url(w, 'expenses'), bill({ reference: 'sewa-1', supplier: 'pln' }))).body.code).toBe('expense_repeated');
    expect((await w.finance.post(url(w, 'expenses'), bill({ account: '1200' }))).status).toBe(422);
    expect((await w.desk.post(url(w, 'expenses'), bill())).status).toBe(403);
  });
});

describe('TBL-079 bills to pay', () => {
  const owed = async () => ok(await w.finance.get(url(w, 'bills')));
  const pay = (kind: string, id: string, body: object) => w.finance.post(url(w, `bills/${kind}/${id}/pay`), { date: day(0), reference: '', ...body });

  it('keeps an expense that was not paid yet on the list until all of it left the bank', async () => {
    const id = ok(
      await w.manager.post(url(w, 'expenses'), {
        date: day(0),
        account: '6000',
        supplier: 'Pemilik ruko',
        description: 'Sewa',
        amount: 900_000,
        paidFrom: '2000',
        reference: 'SEWA-9',
      }),
    ).id;
    const mine = async () => (await owed()).items.find((b: any) => b.id === id);
    expect(await mine()).toBeUndefined();
    ok(await w.owner.post(url(w, `expenses/${id}/decide`), { approve: true, version: 1 }));
    const before = (await owed()).owed;
    expect(await mine()).toMatchObject({ kind: 'expense', supplier: 'Pemilik ruko', reference: 'SEWA-9', total: 900_000, paid: 0, owed: 900_000 });
    expect((await w.manager.get(url(w, 'bills'))).status).toBe(403);
    expect((await w.manager.post(url(w, `bills/expense/${id}/pay`), { amount: 1, owed: 900_000, date: day(0), reference: '' })).status).toBe(403);
    expect((await pay('receipt', id, { amount: 1, owed: 900_000 })).body.code).toBe('bill_not_open');
    expect((await pay('expense', id, { amount: 900_001, owed: 900_000 })).body.code).toBe('bill_too_much');
    expect((await pay('expense', id, { amount: 1, owed: 900_000, date: day(1) })).body.code).toBe('date_future');

    const [bank, payable] = [await balance(w, '1010'), await balance(w, '2000')];
    // Two people record the same half at once.
    const both = await Promise.all([1, 2].map(() => pay('expense', id, { amount: 400_000, owed: 900_000, reference: 'TRF 1' })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await mine()).toMatchObject({ paid: 400_000, owed: 500_000 });
    expect((await owed()).owed).toBe(before - 400_000);
    ok(await pay('expense', id, { amount: 500_000, owed: 500_000 }));
    expect(await mine()).toBeUndefined();
    expect([(await balance(w, '1010')) - bank, (await balance(w, '2000')) - payable]).toEqual([-900_000, 900_000]);
    const row = async () => ok(await w.manager.get(url(w, `expenses?from=${day(0)}&to=${day(0)}`))).expenses.find((e: any) => e.id === id);
    expect((await row()).paidOn).toBe(day(0));
    await expect(sql('UPDATE bill_payments SET amount = 1')).rejects.toThrow('invoice_immutable');

    // Undone in the books, a payment is owed again. The expense itself can only be undone without payments.
    const journals = async (type: string) =>
      ok(await w.finance.get(url(w, `ledger?from=${day(0)}&to=${day(0)}`))).journals.filter((j: any) => j.sourceType === type && !j.reversed);
    const [{ id: expense }] = await sql("SELECT id FROM journals WHERE source_type = 'expense' AND source_id = ?", id);
    const undo = (journalId: string) => w.finance.post(url(w, `journals/${journalId}/reverse`), { reason: 'Salah catat' });
    expect((await undo(expense)).body.code).toBe('bill_paid');
    const parts = await journals('bill_payment');
    expect(parts).toHaveLength(2);
    ok(await undo(parts[0].id));
    expect((await mine()).owed + (await mine()).paid).toBe(900_000);
    expect((await row()).paidOn).toBeNull();
    ok(await undo(parts[1].id));
    ok(await undo(expense));
    expect(await mine()).toBeUndefined();
    expect(await booksBalance()).toBe(true);
  });

  it('lists a delivery for what was kept of it', async () => {
    const supplier = ok(await w.stock.post('/v1/stock/suppliers', { name: 'Toko Warna' })).id;
    const order = ok(await w.stock.post(url(w, 'stock/orders'), { supplierId: supplier, lines: [{ productId: serum, qty: 10, cost: 200_000 }] })).id;
    ok(await w.owner.post(url(w, `stock/orders/${order}/approve`), { version: 1 }));
    const receipt = ok(
      await w.stock.post(url(w, `stock/orders/${order}/receive`), {
        reference: 'SJ-77',
        invoiceReference: 'FAK-77',
        version: 2,
        lines: [{ productId: serum, qty: 10, cost: 200_000, lotCode: 'BILL', expiresOn: day(300) }],
      }),
    ).id;
    const mine = async () => (await owed()).items.find((b: any) => b.id === receipt);
    expect(await mine()).toMatchObject({ kind: 'receipt', supplier: 'Toko Warna', reference: 'FAK-77', date: day(0), total: 200_000, owed: 200_000 });
    const [lot] = await sql("SELECT id FROM lots WHERE code = 'BILL'");
    ok(await w.stock.post(url(w, `stock/lots/${lot.id}/remove`), { kind: 'supplier_return', qty: 4, reason: 'Kemasan rusak' }));
    expect(await mine()).toMatchObject({ total: 120_000, owed: 120_000 });
    ok(await pay('receipt', receipt, { amount: 120_000, owed: 120_000 }));
    expect(await mine()).toBeUndefined();
    expect(await booksBalance()).toBe(true);
  });
});

describe('TBL-067 and TBL-078 payouts', () => {
  it('locks statements, shows each person only their own, and moves later refunds to the next period', async () => {
    const from = day(0);
    // A pool that does not divide evenly.
    const v = await doneVisit(w, at(1, '10:00'));
    const s = ok(await w.manager.post(url(w, 'sales'), { visitId: v.id }));
    const open = await sale(w, s.id);
    const splits = { [open.lines[0].key]: [w.staff.rani, w.staff.mira].map((staffId, i) => ({ staffId, weight: i + 1 })) };
    const discounts = [{ id: 'd', lineKey: null, type: 'fixed', value: 99_999, reason: 'Uji bulat' }];
    const d = ok(await w.manager.put(url(w, `sales/${s.id}/cart`), { ...cart({ splits, discounts, tips: [{ staffId: w.staff.mira, amount: 5000 }] }), version: open.version }));
    await issue(w, d);
    await payWith(w, d.id, 'card', 'APPR-1');
    const pool = Math.round((200_001 * 3000) / 10_000);
    const parts = await sql("SELECT amount FROM earnings WHERE kind = 'commission' AND invoice_line_id IN (SELECT id FROM invoice_lines WHERE invoice_id = ?)", d.id);
    expect(parts.reduce((a, p) => a + p.amount, 0)).toBe(pool);

    const period = ok(await w.finance.post(url(w, 'payouts'), { dateFrom: from, dateTo: from })).id;
    expect((await w.finance.post(url(w, 'payouts'), { dateFrom: from, dateTo: day(3) })).body.code).toBe('period_overlaps');
    expect((await w.finance.post(url(w, `payouts/${period}/lock`))).body.code).toBe('period_not_over');
    await later(1);
    const preview = ok(await w.finance.get(url(w, `payouts/${period}`))).statements;
    const locks = await Promise.all([w.finance, w.owner].map((c) => c.post(url(w, `payouts/${period}/lock`))));
    expect(locks.map((r) => r.status).sort()).toEqual([200, 409]);
    const locked = ok(await w.finance.get(url(w, `payouts/${period}`)));
    // Everyone with a statement hears about their own, without any amount.
    const told = () => sql("SELECT kind, user_id AS userId, params FROM notifications WHERE kind LIKE 'payslip_%' ORDER BY id");
    await drain(now() + 5);
    const ready = await told();
    expect(ready.map((n) => n.userId).sort()).toEqual([w.rani.userId, w.mira.userId].sort());
    for (const n of ready) expect(Object.keys(JSON.parse(n.params)).sort()).toEqual(['from', 'periodId', 'statementId', 'to']);
    const waits = async () => ok(await w.finance.get(url(w, 'reports/attention'))).items.map((i: any) => i.kind);
    expect(await waits()).toContain('payouts_pay');
    expect(locked.statements.map((x: any) => x.total)).toEqual(preview.map((x: any) => x.total));
    await expect(sql('UPDATE payout_statements SET total = 1')).rejects.toThrow('period_locked');
    await expect(sql('UPDATE earnings SET amount = 1 WHERE period_id IS NOT NULL')).rejects.toThrow('period_locked');

    // The refund comes after the lock.
    const r = ok(await w.desk.get(url(w, `sales/${d.id}/refundable`)));
    const back = ok(
      await w.desk.post(url(w, `sales/${d.id}/refunds`), {
        lines: [{ lineId: r.lines[0].id, amount: 200_001 }],
        parts: [{ tenderId: r.payments[0].id, amount: 200_001 }],
        tip: 0,
        restock: [],
        reason: 'Keluhan',
      }),
    );
    ok(await w.manager.post(url(w, `refunds/${back.ids[0]}/decide`), { approve: true }));
    ok(await w.desk.post(url(w, `refunds/${back.ids[0]}/payout`), { sent: true, reference: 'APPR-1R' }));
    const reversed = await sql("SELECT SUM(amount) AS n, COUNT(period_id) AS inside, MIN(source) AS source FROM earnings WHERE kind = 'commission_reversal'");
    expect(reversed[0]).toMatchObject({ n: -pool, inside: 0 });
    expect(reversed[0].source).toContain(back.ids[0]);
    expect(ok(await w.finance.get(url(w, `payouts/${period}`)))).toEqual(locked);
    const next = ok(await w.finance.post(url(w, 'payouts'), { dateFrom: day(0), dateTo: day(0) })).id;
    expect(ok(await w.finance.get(url(w, `payouts/${next}`))).statements.reduce((a: number, x: any) => a + x.commission, 0)).toBe(-pool);

    const own = ok(await w.rani.get(url(w, 'my-earnings')));
    expect(own.statements).toHaveLength(1);
    const mine = own.statements[0];
    expect(ok(await w.rani.get(url(w, `payouts/${period}/statements/${mine.id}`))).total).toBe(mine.total);
    expect((await w.mira.get(url(w, `payouts/${period}/statements/${mine.id}`))).status).toBe(403);
    for (const c of [w.rani, w.manager, w.desk]) expect((await c.get(url(w, `payouts/${period}`))).status).toBe(403);
    expect(JSON.stringify(own)).not.toContain(w.staff.mira);

    ok(await w.finance.post(url(w, `payouts/${period}/paid`)));
    await drain(now() + 5);
    expect((await told()).filter((n) => n.kind === 'payslip_paid')).toHaveLength(ready.length);
    expect(await waits()).not.toContain('payouts_pay');
    expect(mine.paidOn).toBeNull();
    expect(ok(await w.rani.get(url(w, 'my-earnings'))).statements[0].paidOn).toBe(day(0));
    expect((await w.finance.post(url(w, `payouts/${period}/paid`))).body.code).toBe('invalid_transition');
    const csv = await w.finance.get(url(w, `payouts/${period}/export.csv`));
    expect(csv.body).toContain('Rani');
    expect(await booksBalance()).toBe(true);
  });
});
