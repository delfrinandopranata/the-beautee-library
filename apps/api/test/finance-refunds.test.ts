import { beforeAll, describe, expect, it } from 'vitest';
import { openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { balance, booksBalance, cart, doneVisit, draft, issue, ok, openDrawer, payCash, payWith, product, rate, retail, sale, sold, url } from './finance-helpers.ts';
import { at, key, member, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
beforeAll(async () => {
  openDay();
  w = await world();
  serum = await retail(w);
  await openDrawer(w, 1_000_000);
  await rate(w, 3000);
});
const refundable = async (id: string) => ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
const ask = (id: string, lines: object[], parts: object[], extra: object = {}, k = key()) =>
  w.desk.post(url(w, `sales/${id}/refunds`), { lines, parts, tip: 0, restock: [], reason: 'Klien tidak cocok', ...extra }, k);
/** A paid visit with a tip, shared 70/30. */
async function paidVisit(day: number) {
  const v = await doneVisit(w, at(day, '10:00'));
  const s = ok(await w.manager.post(url(w, 'sales'), { visitId: v.id }));
  const open = await sale(w, s.id);
  const d = ok(
    await w.manager.put(url(w, `sales/${s.id}/cart`), {
      ...cart({
        splits: {
          [open.lines[0].key]: [
            { staffId: w.staff.rani, weight: 70 },
            { staffId: w.staff.mira, weight: 30 },
          ],
        },
        tips: [{ staffId: w.staff.rani, amount: 10_000 }],
      }),
      version: open.version,
    }),
  );
  await issue(w, d);
  return d.id as string;
}
const earned = (staff: string, kind: string) => sql('SELECT COALESCE(SUM(amount), 0) AS n FROM earnings WHERE staff_id = ? AND kind = ?', staff, kind).then((r) => r[0].n);

describe('TBL-066 refunds', () => {
  it('never gives back more than was collected, even with parallel requests', async () => {
    const id = await sold(w, { lines: [product(serum, 2)] });
    const r = await refundable(id);
    const [line, pay] = [r.lines[0].id, r.payments[0].id];
    const tries = await Promise.all([1, 2, 3].map(() => ask(id, [{ lineId: line, amount: 60_000 }], [{ tenderId: pay, amount: 60_000 }])));
    expect(tries.map((t) => t.status).sort()).toEqual([201, 409, 409]);
    expect((await ask(id, [{ lineId: line, amount: 60_000 }], [{ tenderId: pay, amount: 60_000 }])).status).toBe(409);
    await expect(
      sql(
        "INSERT INTO refunds (id, branch_id, tender_id, number, amount, reason, state, business_date, approved_by, created_by) VALUES ('rfd_x', ?, ?, 'X', 50000, 'x', 'pending', '2026-01-01', '', 'x')",
        w.branch,
        pay,
      ),
    ).rejects.toThrow('refund_exceeds_collected');
  });

  it('needs a second person, pays each part through its own payment and reverses commission and tip once', async () => {
    const id = await paidVisit(2);
    await payWith(w, id, 'qris', 'QR-9001', 110_000);
    await payCash(w, id);
    const r = await refundable(id);
    const by = (c: string) => r.payments.find((p: any) => p.channel === c).id;
    const k = key();
    const body = [
      [{ lineId: r.lines[0].id, amount: 300_000 }],
      [
        { tenderId: by('qris'), amount: 110_000 },
        { tenderId: by('cash'), amount: 200_000 },
      ],
      { tip: 10_000 },
    ] as const;
    const first = ok(await ask(id, [...body[0]], [...body[1]], body[2], k));
    expect(ok(await ask(id, [...body[0]], [...body[1]], body[2], k)).ids).toEqual(first.ids);
    for (const refund of first.ids) {
      expect((await w.desk.post(url(w, `refunds/${refund}/decide`), { approve: true })).status).toBe(403);
      const approvals = await Promise.all([w.manager, w.owner].map((c) => c.post(url(w, `refunds/${refund}/decide`), { approve: true })));
      expect(approvals.map((a) => a.status).sort()).toEqual([200, 409]);
    }
    const waiting = (await sql("SELECT id FROM refunds WHERE invoice_id = ? AND state = 'pending'", id)).map((x) => x.id);
    expect(waiting).toHaveLength(1);
    const pays = await Promise.all([1, 2].map(() => w.desk.post(url(w, `refunds/${waiting[0]}/payout`), { sent: true, reference: 'QR-BACK-1' })));
    expect(pays.map((p) => p.status).sort()).toEqual([200, 409]);
    expect(await earned(w.staff.rani, 'commission_reversal')).toBe(-63_000);
    expect(await earned(w.staff.mira, 'commission_reversal')).toBe(-27_000);
    expect(await earned(w.staff.rani, 'tip_reversal')).toBe(-10_000);
    // One event for each credit note. Loyalty reacts to these and counts each only once.
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'refund.settled' AND payload LIKE ?", `%${id}%`))[0].n).toBe(2);
    // The cash was put in the client's hand. Only the part that was sent needs a message.
    await drain();
    const told = ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: any) => n.kind === 'refund_done');
    const s = await sale(w, id);
    expect(told.map((n: any) => n.params)).toEqual([{ amount: 110_000, number: s.number }]);
    expect(s.totals.refunded).toBe(310_000);
    expect(s.refunds.every((x: any) => /^CN-\d{4}-\d{6}$/.test(x.number))).toBe(true);
    expect(s.totals.total).toBe(310_000);
    expect(await booksBalance()).toBe(true);
  });

  it('tells the client when money that was paid on top goes back', async () => {
    const id = await paidVisit(3);
    await payCash(w, id);
    const late = ok(await w.manager.post(url(w, `sales/${id}/late-payment`), { channel: 'qris', amount: 40_000, reference: 'QR-LATE-1', seenInMerchantRecord: true }));
    ok(await w.desk.post(url(w, `deposits/${late.id}/refund`), { kind: 'payment', reason: 'Dibayar dua kali' }));
    const [{ id: refund }] = await sql('SELECT id FROM refunds WHERE tender_id = ?', late.id);
    ok(await w.owner.post(url(w, `refunds/${refund}/decide`), { approve: true }));
    ok(await w.desk.post(url(w, `refunds/${refund}/payout`), { sent: true, reference: 'QR-BACK-2' }));
    await drain();
    const told = ok(await w.desk.get(url(w, 'handoffs'))).items.filter((n: any) => n.kind === 'late_returned');
    expect(told.map((n: any) => n.params)).toEqual([{ amount: 40_000, number: (await sale(w, id)).number }]);
    expect(ok(await w.desk.post(url(w, `handoffs/${told[0].id}/compose`))).link).toBeNull();
    expect(await booksBalance()).toBe(true);
  });

  it('refuses approval by the person who asked', async () => {
    const id = await sold(w, { lines: [product(serum)] });
    const r = await refundable(id);
    const asked = ok(
      await w.manager.post(url(w, `sales/${id}/refunds`), {
        lines: [{ lineId: r.lines[0].id, amount: 50_000 }],
        parts: [{ tenderId: r.payments[0].id, amount: 50_000 }],
        tip: 0,
        restock: [],
        reason: 'Rusak',
      }),
    );
    expect((await w.manager.post(url(w, `refunds/${asked.ids[0]}/decide`), { approve: true })).body.code).toBe('second_person_required');
    ok(await w.owner.post(url(w, `refunds/${asked.ids[0]}/decide`), { approve: false }));
    expect((await refundable(id)).payments[0].refundable).toBe(50_000);
  });

  it('puts goods back on the shelf with the refund and only as many as were sold', async () => {
    const id = await sold(w, { lines: [product(serum, 2)] });
    const r = await refundable(id);
    const stock = async () => (await sql('SELECT SUM(qty) AS q FROM stock_levels WHERE product_id = ?', serum))[0].q;
    const [before, cost] = [await stock(), await balance(w, '5000')];
    const lines = [{ lineId: r.lines[0].id, amount: 50_000 }];
    const parts = [{ tenderId: r.payments[0].id, amount: 50_000 }];
    expect((await ask(id, lines, parts, { restock: [{ lineId: r.lines[0].id, qty: 3 }] })).body.code).toBe('restock_unknown');
    const asked = ok(await ask(id, lines, parts, { restock: [{ lineId: r.lines[0].id, qty: 1 }] }));
    ok(await w.manager.post(url(w, `refunds/${asked.ids[0]}/decide`), { approve: true }));
    expect(await stock()).toBe(before + 1);
    expect(await balance(w, '5000')).toBe(cost - 20_000);
  });

  it('is closed to other outlets', async () => {
    const id = await sold(w, { lines: [product(serum)] });
    const ubud = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await ubud.get(url(w, `sales/${id}/refundable`))).status).toBe(403);
    expect((await ubud.get(url(w, `sales/${id}/refundable`, w.other))).status).toBe(404);
  });
});

describe('TBL-068 cash drawer', () => {
  it('counts cash in and out, leaves QRIS and digital tips aside, and needs approval for a difference', async () => {
    const current = ok(await w.desk.get(url(w, 'drawers'))).current;
    const settle = await w.desk.post(url(w, `drawers/${current.id}/count`), { counted: 0, version: current.version });
    ok(await w.manager.post(url(w, `drawers/${current.id}/close`), { accept: true, note: 'Mulai baru', version: ok(await w.desk.get(url(w, 'drawers'))).current.version }));
    expect(settle.body.variance).toBeLessThan(0);
    pass(1);
    const id = await openDrawer(w, 100_000);
    expect((await w.desk.post(url(w, 'drawers'), { opening: 1 })).body.code).toBe('drawer_already_open');

    const cash = await sold(w, { lines: [product(serum)] });
    const qr = await draft(w, { lines: [product(serum)], tips: [{ staffId: w.staff.mira, amount: 25_000 }] });
    await issue(w, qr);
    await payWith(w, qr.id, 'qris', 'QR-TIP-1');
    ok(await w.desk.post(url(w, `drawers/${id}/moves`), { kind: 'out', amount: 15_000, reason: 'Beli galon', account: '6900' }));
    const r = await refundable(cash);
    const back = ok(await ask(cash, [{ lineId: r.lines[0].id, amount: 20_000 }], [{ tenderId: r.payments[0].id, amount: 20_000 }]));
    ok(await w.manager.post(url(w, `refunds/${back.ids[0]}/decide`), { approve: true }));

    // Nobody sees the expected amount before counting.
    const blind = ok(await w.desk.get(url(w, 'drawers'))).current;
    expect(blind.expected).toBeNull();
    expect((await w.desk.get(url(w, `drawers/${id}/report`))).body.code).toBe('count_first');
    const counted = ok(await w.desk.post(url(w, `drawers/${id}/count`), { counted: 114_000, version: blind.version }));
    // 100,000 float + 50,000 cash sale - 20,000 cash refund - 15,000 taken out.
    expect(counted).toMatchObject({ expected: 115_000, variance: -1000, state: 'counted' });
    expect((await w.desk.post(url(w, `drawers/${id}/moves`), { kind: 'in', amount: 1000, reason: 'x', account: '1010' })).body.code).toBe('drawer_closed');
    const version = ok(await w.desk.get(url(w, 'drawers'))).current.version;
    expect((await w.desk.post(url(w, `drawers/${id}/close`), { accept: true, note: 'x', version })).status).toBe(403);
    ok(await w.manager.post(url(w, `drawers/${id}/close`), { accept: true, note: 'Uang kembalian', version }));
    const report = ok(await w.desk.get(url(w, `drawers/${id}/report`)));
    expect(report).toMatchObject({ cashSales: 50_000, cashRefunds: 20_000, cashOut: 15_000, expected: 115_000, counted: 114_000 });
    expect(report.others).toEqual([{ channel: 'qris', n: 1, amount: 75_000 }]);
    expect(await balance(w, '1000')).toBe(114_000);
    expect(await booksBalance()).toBe(true);
  });

  it('takes no cash without an open drawer, and the counter cannot approve their own difference', async () => {
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    const s = await sale(w, d.id);
    expect((await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'cash', amount: 50_000, given: 50_000, version: s.version })).body.code).toBe('drawer_needed');
    const id = ok(await w.manager.post(url(w, 'drawers'), { opening: 114_000 })).id;
    ok(await w.manager.post(url(w, `drawers/${id}/count`), { counted: 100_000, version: 1 }));
    expect((await w.manager.post(url(w, `drawers/${id}/close`), { accept: true, note: 'x', version: 2 })).body.code).toBe('second_person_required');
    ok(await w.manager.post(url(w, `drawers/${id}/close`), { accept: false, note: 'Hitung ulang', version: 2 }));
    expect(ok(await w.manager.post(url(w, `drawers/${id}/count`), { counted: 114_000, version: 3 })).state).toBe('closed');
  });
});
