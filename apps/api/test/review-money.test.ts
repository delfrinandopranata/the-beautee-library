import { beforeAll, describe, expect, it } from 'vitest';
import { booked, openDay, pass } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import {
  balance,
  booksBalance,
  complete,
  doneVisit,
  draft,
  gift,
  issue,
  ok,
  openDrawer,
  payCash,
  payWith,
  prepaid,
  product,
  rate,
  retail,
  runJobs,
  sale,
  sold,
  storedValue,
  url,
} from './finance-helpers.ts';
import { at, bookOnline, day, guest, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let serum: string;
let slotDay = 3;
beforeAll(async () => {
  openDay();
  w = await world({ depositBps: 5000, depositThreshold: 1_000_000 });
  ok(await w.owner.put(url(w, 'features'), { feature: 'deposits', enabled: true }));
  serum = await retail(w, 100_000, 60);
  await openDrawer(w, 5_000_000);
  await storedValue(w, true);
});

/** A client nobody else in this file uses. */
let people = 0;
async function newClient(): Promise<string> {
  const id = `cli_review_${++people}`;
  await sql("INSERT INTO clients (id, name, phone) VALUES (?, ?, '')", id, `Klien ${people}`);
  await sql("INSERT INTO client_outlets (client_id, branch_id, how, actor) VALUES (?, ?, 'phone', 'staff:usr_desk')", id, w.branch);
  return id;
}
async function plan(kind: 'package' | 'membership', price: number, visits = 4): Promise<string> {
  const names = { nameId: 'Paket', nameEn: 'Plan', price };
  const id = ok(
    await w.owner.post(
      '/v1/plans',
      kind === 'package'
        ? { kind, ...names, serviceIds: [w.service.cut], branchIds: [w.branch], visits, validDays: 90 }
        : { kind, ...names, periodDays: 30, serviceDiscountBps: 0, termsId: 'Berlaku 30 hari.', termsEn: 'Valid for 30 days.' },
    ),
  ).id;
  ok(await w.owner.post(`/v1/plans/${id}/state`, { kind, state: 'active' }));
  return id;
}
const refundable = async (id: string) => ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
const ask = (id: string, lines: object[], parts: object[]) => w.desk.post(url(w, `sales/${id}/refunds`), { lines, parts, tip: 0, restock: [], reason: 'Tidak cocok' });
const approve = (id: string) => w.manager.post(url(w, `refunds/${id}/decide`), { approve: true });
const sent = (id: string) => w.desk.post(url(w, `refunds/${id}/payout`), { sent: true, reference: `BACK-${id.slice(-8)}` });
/** An unpaid sale of one plan, paid half in cash and half by QRIS. */
async function halves(clientId: string, kind: 'package' | 'membership', planId: string, price: number, reference: string) {
  const d = await draft(w, { clientId, lines: [prepaid(kind, planId)] });
  await issue(w, d);
  await payCash(w, d.id, price / 2);
  await payWith(w, d.id, 'qris', reference);
  const r = await refundable(d.id);
  const of = (channel: string) => r.payments.find((p: any) => p.channel === channel).id;
  return { id: d.id as string, line: r.lines[0].id as string, cash: of('cash'), qris: of('qris') };
}

describe('membership value', () => {
  it('stays refundable through the second payment while the first part was already given back', async () => {
    const s = await halves(await newClient(), 'membership', await plan('membership', 300_000), 300_000, 'MEMBER-HALF');
    const back = ok(
      await ask(
        s.id,
        [{ lineId: s.line, amount: 300_000 }],
        [
          { tenderId: s.cash, amount: 150_000 },
          { tenderId: s.qris, amount: 150_000 },
        ],
      ),
    ).ids;
    ok(await approve(back[0]));
    ok(await approve(back[1]));
    // The transfer back is sent later. The periodic jobs run many times before that.
    await runJobs();
    ok(await sent(back[1]));
    await runJobs();
    expect(await balance(w, '2130')).toBe(0);
    expect(await balance(w, '4200')).toBe(0);
  });

  it('is not earned for the days it was paused', async () => {
    const clientId = await newClient();
    const paid = 300_000;
    await sold(w, { clientId, lines: [prepaid('membership', await plan('membership', paid))] });
    const live = async () => (await sql('SELECT * FROM memberships WHERE client_id = ?', clientId))[0];
    const m = await live();
    // Bought 60 days ago, paused after 6 days, continued today: 6 of 30 days were used.
    const start = now() - 60 * 86_400;
    await sql("UPDATE memberships SET state = 'frozen', starts_at = ?, ends_at = ?, frozen_at = ? WHERE id = ?", start, start + 30 * 86_400, start + 6 * 86_400, m.id);
    ok(await w.manager.post(url(w, `memberships/${m.id}/state`), { action: 'unfreeze', reason: 'Kembali', version: m.version }));
    await runJobs();
    expect((await live()).recognised).toBeLessThanOrEqual(paid / 5);
  });

  it('is earned on time however many other memberships are paused', async () => {
    const clientId = await newClient();
    await sold(w, { clientId, lines: [prepaid('membership', await plan('membership', 300_000))] });
    const [m] = await sql('SELECT * FROM memberships WHERE client_id = ?', clientId);
    for (let i = 0; i < 12; i++) {
      await sql(
        "INSERT INTO memberships (id, plan_id, client_id, state, starts_at, ends_at, frozen_at, terms, price) VALUES (?, ?, ?, 'frozen', ?, ?, ?, ?, 1)",
        `mem_paused_${i}`,
        m.plan_id,
        await newClient(),
        now() - 60 * 86_400,
        now() - 30 * 86_400,
        now() - 60 * 86_400,
        m.terms,
      );
    }
    await sql('UPDATE memberships SET starts_at = ?, ends_at = ? WHERE id = ?', now() - 31 * 86_400, now() - 86_400, m.id);
    await runJobs();
    expect(await sql('SELECT state, recognised FROM memberships WHERE id = ?', m.id)).toEqual([{ state: 'ended', recognised: 300_000 }]);
    await sql("DELETE FROM memberships WHERE id LIKE 'mem_paused_%'");
  });
});

describe('part payments and refunds of prepaid items', () => {
  it('gives back the part payment for a package or membership that was never paid in full', async () => {
    const before = await balance(w, '1000');
    for (const kind of ['package', 'membership'] as const) {
      const d = await draft(w, { clientId: await newClient(), lines: [prepaid(kind, await plan(kind, 400_000))] });
      await issue(w, d);
      await payCash(w, d.id, 150_000);
      const r = await refundable(d.id);
      const back = ok(await ask(d.id, [{ lineId: r.lines[0].id, amount: 150_000 }], [{ tenderId: r.payments[0].id, amount: 150_000 }])).ids;
      // Nobody gets the package while money for it is on its way back, and not for less than its price afterwards.
      const pay = async () => {
        const s = await sale(w, d.id);
        return w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'cash', amount: 250_000, given: 250_000, version: s.version });
      };
      expect((await pay()).body.code).toBe('refund_pending');
      ok(await approve(back[0]));
      expect((await pay()).body.code).toBe('prepaid_refunded');
    }
    expect(await balance(w, '1000')).toBe(before);
    expect(await booksBalance()).toBe(true);
  });

  it('sells the rest of a bill whose package was given back, without handing out the package', async () => {
    const clientId = await newClient();
    const d = await draft(w, { clientId, lines: [product(serum), prepaid('package', await plan('package', 100_000))] });
    await issue(w, d);
    await payCash(w, d.id, 100_000);
    const r = await refundable(d.id);
    const line = r.lines.find((l: any) => l.kind === 'package').id;
    const back = ok(await ask(d.id, [{ lineId: line, amount: 100_000 }], [{ tenderId: r.payments[0].id, amount: 100_000 }])).ids;
    ok(await approve(back[0]));
    await payCash(w, d.id);
    expect((await sale(w, d.id)).state).toBe('settled');
    expect(await sql('SELECT id FROM packages WHERE client_id = ?', clientId)).toEqual([]);
  });

  it('never refunds a package for more than is left, when a visit was used between the request and the approvals', async () => {
    const owed = await balance(w, '2110');
    const clientId = await newClient();
    const s = await halves(clientId, 'package', await plan('package', 400_000), 400_000, 'PACK-HALF');
    const v = await booked(w, at(slotDay++, '10:00'), [pick(w.service.cut, w.staff.rani)], { clientId, contact: undefined });
    const item = (await sql('SELECT id FROM visit_items WHERE visit_id = ?', v.id))[0].id;
    const [p] = await sql('SELECT id FROM packages WHERE client_id = ?', clientId);
    const back = ok(
      await ask(
        s.id,
        [{ lineId: s.line, amount: 400_000 }],
        [
          { tenderId: s.cash, amount: 200_000 },
          { tenderId: s.qris, amount: 200_000 },
        ],
      ),
    ).ids;
    // The desk cannot use the package while its refund waits.
    expect((await w.desk.post(url(w, `visits/${v.id}/packages`), { itemId: item, packageId: p.id })).body.code).toBe('package_unavailable');
    // A visit that slipped in at the same moment is billed and has to stay paid for.
    await sql("INSERT INTO package_uses (id, package_id, visit_id, item_id, state) VALUES ('use_late', ?, ?, ?, 'reserved')", p.id, v.id, item);
    await complete(v.id);
    await issue(w, await draft(w, {}, v.id));
    expect((await approve(back[0])).body.code).toBe('refund_exceeds_line');
    for (const id of back) await w.manager.post(url(w, `refunds/${id}/decide`), { approve: false });
    const left = await refundable(s.id);
    expect(left.lines[0].left).toBe(300_000);
    expect(owed - (await balance(w, '2110'))).toBe(300_000);
  });
});

describe('disputed deposits', () => {
  /** An online booking whose deposit of 150,000 was paid by transfer. */
  async function withDeposit(reference: string) {
    const b = ok(await bookOnline(w, await guest(), at(slotDay++, '10:00'), [pick(w.service.colour, w.staff.rani)]));
    ok(await w.desk.post(url(w, 'deposits/verify'), { visitId: b.visitId, channel: 'transfer', amount: 150_000, reference, seenInMerchantRecord: true }));
    return { id: b.visitId as string, tender: (await sql('SELECT id FROM tenders WHERE visit_id = ?', b.visitId))[0].id as string };
  }
  const dispute = (tender: string, open: boolean) => w.manager.post(url(w, `tenders/${tender}/dispute`), { open, note: 'Bank menyelidiki' });
  const queue = async () => ok(await w.desk.get(url(w, 'deposits')));

  it('goes back to the client when the dispute ends after the visit was paid in full another way', async () => {
    const v = await withDeposit('DISPUTE-1');
    ok(await dispute(v.tender, true));
    await complete(v.id);
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await payCash(w, d.id);
    ok(await dispute(v.tender, false));
    const seen = (await queue()).stranded.find((x: any) => x.id === v.id);
    expect(seen?.amount).toBe(150_000);
    ok(await w.desk.post(url(w, `deposits/${v.id}/release`)));
    ok(await w.desk.post(url(w, `deposits/${v.id}/refund`), { kind: 'visit', reason: 'Sudah dibayar tunai' }));
  });

  it('cannot be closed while its refund waits, so the money never drops out of every list', async () => {
    const v = await withDeposit('DISPUTE-2');
    ok(await dispute(v.tender, true));
    ok(await w.desk.post(url(w, `deposits/${v.tender}/refund`), { kind: 'payment', reason: 'Dana ditarik bank' }));
    expect((await dispute(v.tender, false)).body.code).toBe('refund_pending');
    const [r] = await sql('SELECT id FROM refunds WHERE tender_id = ?', v.tender);
    ok(await w.manager.post(url(w, `refunds/${r.id}/decide`), { approve: false }));
    ok(await dispute(v.tender, false));
    await complete(v.id);
    // The deposit counts at checkout again.
    expect((await draft(w, {}, v.id)).totals.deposit).toBe(150_000);
  });
});

describe('payouts', () => {
  it('pays a tip once when it was already handed over from the drawer', async () => {
    const tips = await balance(w, '2200');
    await sold(w, { lines: [product(serum)], tips: [{ staffId: w.staff.mira, amount: 20_000 }] });
    const [d] = await sql("SELECT id FROM drawers WHERE state = 'open'");
    const hand = (amount: number, staffId: string | null) =>
      w.desk.post(url(w, `drawers/${d.id}/moves`), { kind: 'out', amount, reason: 'Tip hari ini', account: '2200', staffId });
    expect((await hand(20_000, null)).body.code).toBe('tip_person_required');
    expect((await hand(20_000, w.staff.rani)).body.code).toBe('tip_exceeds_open');
    ok(await hand(15_000, w.staff.mira));
    expect((await hand(15_000, w.staff.mira)).body.code).toBe('tip_exceeds_open');
    const open = ok(await w.finance.get(url(w, 'payouts'))).open.find((x: any) => x.staffId === w.staff.mira);
    expect(open.tips).toBe(5000);
    expect(tips - (await balance(w, '2200'))).toBe(5000);
  });

  it('carries what a person still owes after a refund to their next period instead of paying it for them', async () => {
    await rate(w, 1000);
    const from = day(0);
    const good = await doneVisit(w, at(slotDay++, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    const g = await draft(w, {}, good.id);
    await issue(w, g);
    await payCash(w, g.id);
    ok(await w.finance.post(url(w, 'earnings/adjust'), { staffId: w.staff.mira, amount: -35_000, note: 'Pengembalian dana bulan lalu' }));
    const period = ok(await w.finance.post(url(w, 'payouts'), { dateFrom: from, dateTo: from })).id;
    pass(24 * 60);
    await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
    const preview = ok(await w.finance.get(url(w, `payouts/${period}`))).statements;
    expect(preview.map((s: any) => [s.staffId, s.total, s.carried]).sort()).toEqual(
      [
        [w.staff.rani, 30_000, false],
        [w.staff.mira, -30_000, true],
      ].sort(),
    );
    const bank = await balance(w, '1010');
    ok(await w.finance.post(url(w, `payouts/${period}/lock`)));
    expect(ok(await w.finance.post(url(w, `payouts/${period}/paid`))).total).toBe(30_000);
    expect(bank - (await balance(w, '1010'))).toBe(30_000);
    const open = ok(await w.finance.get(url(w, 'payouts'))).open;
    expect(open.map((s: any) => [s.staffId, s.total])).toEqual([[w.staff.mira, -30_000]]);
  });
});

describe('figures', () => {
  it('counts value put back on a gift card neither as money received nor as money returned', async () => {
    const g = await draft(w, { lines: [gift(100_000)] });
    await issue(w, g);
    const code = (await payCash(w, g.id)).gifts[0].code;
    const d = await draft(w, { lines: [product(serum)] });
    await issue(w, d);
    ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount: 100_000, code, version: (await sale(w, d.id)).version }));
    const report = async () => ok(await w.owner.get(url(w, `reports/overview?from=${day(0)}&to=${day(0)}`))).current;
    const before = await report();
    const r = await refundable(d.id);
    ok(await approve(ok(await ask(d.id, [{ lineId: r.lines[0].id, amount: 100_000 }], [{ tenderId: r.payments[0].id, amount: 100_000 }])).ids[0]));
    const after = await report();
    expect(after.returned).toBe(before.returned);
    expect(after.net).toBe(before.net - 100_000);
    expect(ok(await w.owner.get(url(w, `reports/records?kind=returned&from=${day(0)}&to=${day(0)}`))).amount ?? 0).toBe(after.returned);
  });

  it('keeps the points for what was paid in money when only the gift card part is refunded', async () => {
    ok(await w.owner.post('/v1/loyalty', { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 }));
    const clientId = await newClient();
    const credit = ok(await w.manager.post(url(w, 'credits'), { clientId, amount: 100_000, reason: 'Permintaan maaf' })).id;
    const d = await draft(w, { clientId, lines: [product(serum, 2)] });
    await issue(w, d);
    ok(await w.desk.post(url(w, `sales/${d.id}/tenders`), { method: 'credit', amount: 100_000, accountId: credit, version: (await sale(w, d.id)).version }));
    await payCash(w, d.id);
    await drain();
    const points = async () => (await sql('SELECT COALESCE(SUM(amount), 0) AS n FROM points WHERE client_id = ?', clientId))[0].n;
    expect(await points()).toBe(10);
    const r = await refundable(d.id);
    const part = r.payments.find((p: any) => p.channel === 'credit').id;
    ok(await approve(ok(await ask(d.id, [{ lineId: r.lines[0].id, amount: 100_000 }], [{ tenderId: part, amount: 100_000 }])).ids[0]));
    await drain();
    // One serum of 100,000 is still bought with money.
    expect(await points()).toBe(10);
  });
});
