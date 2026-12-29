import { CURRENCIES, type Currency, cashFor } from '@tbl/domain';
import { expect, vi } from 'vitest';
import { booked, openDay } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import {
  balance,
  booksBalance,
  complete,
  configure,
  draft,
  gift,
  issue,
  ok,
  openDrawer,
  prepaid,
  product,
  rate,
  retail,
  runJobs,
  sale,
  storedValue,
  url,
} from './finance-helpers.ts';
import { at, day, pick, sql, type World, world } from './helpers.ts';

/** The same sequence on every run, so a failure can be repeated. */
export function dice(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return { chance: (p: number) => next() < p, whole, one: <T>(from: readonly T[]): T => from[whole(0, from.length - 1)] as T };
}
type Dice = ReturnType<typeof dice>;

const one = async (text: string, ...args: (string | number)[]): Promise<number> => (await sql(text, ...args))[0].n ?? 0;
const books = async (w: World) =>
  Object.fromEntries(
    (
      await sql(
        'SELECT account, SUM(debit - credit) AS n FROM entries e JOIN journals j ON j.id = e.journal_id WHERE j.branch_id = ? GROUP BY account HAVING n <> 0 ORDER BY account',
        w.branch,
      )
    ).map((r) => [r.account, r.n]),
  );

const PAID = `((SELECT COALESCE(SUM(amount), 0) FROM tenders t WHERE t.invoice_id = i.id AND t.state = 'verified') + (SELECT COALESCE(SUM(amount), 0) FROM deposit_events d WHERE d.invoice_id = i.id AND d.kind = 'applied'))`;
const BACK = "(SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.invoice_id = i.id AND r.state <> 'failed')";
/** What was refunded of a line, net of tax and charge. */
const LINE_BACK =
  "(SELECT COALESCE(SUM(json_extract(x.value, '$.amount')), 0) FROM refunds r, json_each(r.lines) x WHERE r.invoice_id = l.invoice_id AND r.state = 'succeeded' AND json_extract(x.value, '$.lineId') = l.id)";
/** Plans on bills that are not paid in full yet. Nothing was handed out, but the ledger already owes them. */
const notHandedOut = (kind: string) =>
  one(
    `SELECT COALESCE(SUM(l.earned - ${LINE_BACK}), 0) AS n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.state IN ('issued','partially_paid') AND l.kind = ?`,
    kind,
  );

export async function check(w: World): Promise<void> {
  expect(await booksBalance()).toBe(true);
  const none = async (what: string, query: string) => expect(await sql(query), what).toEqual([]);
  await none(
    'an invoice is its lines and its tip',
    `SELECT i.id FROM invoices i WHERE i.number IS NOT NULL AND (i.total <> i.tip + (SELECT SUM(earned + tax + service_charge) FROM invoice_lines l WHERE l.invoice_id = i.id)
      OR i.earned <> (SELECT SUM(earned) FROM invoice_lines l WHERE l.invoice_id = i.id) OR i.tax <> (SELECT SUM(tax) FROM invoice_lines l WHERE l.invoice_id = i.id)
      OR i.subtotal - i.discount <> (SELECT SUM(amount - discount) FROM invoice_lines l WHERE l.invoice_id = i.id)
      OR EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id AND (l.discount > l.amount OR l.earned < 0 OR l.tax < 0 OR l.service_charge < 0)))`,
  );
  await none(
    'paid never passes the total, refunds never pass what was paid',
    `SELECT i.id FROM invoices i WHERE i.number IS NOT NULL AND (${PAID} > i.total - i.prepaid OR ${BACK} > ${PAID})`,
  );
  await none(
    'a bill is settled exactly when nothing is due',
    `SELECT i.id FROM invoices i WHERE i.number IS NOT NULL AND i.state <> 'void' AND (i.state = 'settled') <> (${PAID} = i.total - i.prepaid - i.written_off)`,
  );
  await none(
    'no payment gives back more than it brought in',
    "SELECT t.id FROM tenders t WHERE (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state <> 'failed') > t.amount",
  );
  await none('a credit note is its lines and its tip', 'SELECT id FROM refunds WHERE invoice_id IS NOT NULL AND amount <> earned + tax + service_charge + tip');
  await none(
    'a line refunded in full leaves no commission, and none turns negative',
    `SELECT l.id FROM invoice_lines l JOIN earnings e ON e.invoice_line_id = l.id GROUP BY l.id, e.staff_id HAVING SUM(e.amount) < 0 OR (l.earned = ${LINE_BACK} AND SUM(e.amount) <> 0)`,
  );

  const owed = async (account: string, amount: number, what: string) => expect(0 - (await balance(w, account)), what).toBe(amount);
  await owed('2120', (await one('SELECT SUM(amount) AS n FROM credit_entries')) + (await notHandedOut('gift')), 'gift and store credit');
  await owed('2130', (await one('SELECT SUM(price - recognised) AS n FROM memberships')) + (await notHandedOut('membership')), 'memberships');
  const billed =
    "(SELECT COALESCE(SUM(b.amount), 0) FROM package_uses u JOIN invoice_lines b ON b.package_use_id = u.id JOIN invoices i ON i.id = b.invoice_id AND i.state NOT IN ('draft','void') WHERE u.package_id = p.id)";
  await owed(
    '2110',
    (await one(`SELECT SUM(p.price - ${billed} - ${LINE_BACK}) AS n FROM packages p JOIN invoice_lines l ON l.id = p.invoice_line_id`)) + (await notHandedOut('package')),
    'packages',
  );
  await owed(
    '2100',
    await one(
      "SELECT (SELECT COALESCE(SUM(amount), 0) FROM tenders WHERE purpose = 'deposit') - (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE kind = 'applied') - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE invoice_id IS NULL AND state = 'succeeded' AND (SELECT purpose FROM tenders t WHERE t.id = r.tender_id) = 'deposit') AS n",
    ),
    'deposits',
  );
  await owed('2200', await one("SELECT SUM(amount) AS n FROM earnings WHERE kind IN ('tip','tip_reversal')"), 'tips');
  await owed('2210', await one("SELECT SUM(amount) AS n FROM earnings WHERE kind IN ('commission','commission_reversal')"), 'commission');
  const sold = (column: string) =>
    one(
      `SELECT (SELECT COALESCE(SUM(${column}), 0) FROM invoices WHERE number IS NOT NULL AND state <> 'void') - (SELECT COALESCE(SUM(r.${column}), 0) FROM refunds r LEFT JOIN invoices i ON i.id = r.invoice_id WHERE r.state = 'succeeded' AND i.state IS NOT 'void') AS n`,
    );
  await owed('2300', await sold('tax'), 'tax');
  await owed('4010', await sold('service_charge'), 'service charge');
  expect(await balance(w, '1300'), 'what clients still have to pay').toBe(
    await one(`SELECT SUM(i.total - i.prepaid - ${PAID}) AS n FROM invoices i WHERE i.state IN ('issued','partially_paid')`),
  );
  expect(await balance(w, '5700'), 'bad debts').toBe(await one('SELECT SUM(written_off) AS n FROM invoices'));
  expect(await balance(w, '5510'), 'what cash rounding cost').toBe(
    await one('SELECT (SELECT COALESCE(SUM(rounding), 0) FROM refunds) - (SELECT COALESCE(SUM(rounding), 0) FROM tenders) AS n'),
  );
  await owed(
    '2900',
    await one(
      "SELECT SUM(t.amount - (SELECT COALESCE(SUM(amount), 0) FROM refunds r WHERE r.tender_id = t.id AND r.state = 'succeeded')) AS n FROM tenders t WHERE t.state = 'unmatched'",
    ),
    'money without a sale',
  );
  await none(
    'cash given back in full is the cash that came in',
    `SELECT t.id FROM tenders t JOIN refunds r ON r.tender_id = t.id AND r.state = 'succeeded' AND r.payout = 'original' WHERE t.method = 'cash' GROUP BY t.id HAVING SUM(r.amount) = t.amount AND SUM(r.rounding) <> t.rounding`,
  );
  const net = await one(
    `SELECT SUM(l.earned - ${LINE_BACK}) AS n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.state <> 'void' AND i.number IS NOT NULL AND l.kind IN ('service','product')`,
  );
  const report = ok(await w.owner.get(url(w, `reports/overview?from=${day(0)}&to=${day(0)}`)));
  expect(report.current.net, 'the overview').toBe(net);
  const days = 'SELECT branch_id, date, account, amount FROM ledger_days ORDER BY 1, 2, 3';
  const entries =
    'SELECT j.branch_id, j.date, e.account, SUM(e.credit) - SUM(e.debit) AS amount FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.posted = 1 GROUP BY 1, 2, 3 ORDER BY 1, 2, 3';
  expect(await sql(days), 'the sums by day').toEqual(await sql(entries));
  expect(report.outstanding.amount).toBe(await balance(w, '1300'));
  expect(await balance(w, '5000'), 'cost of the goods that left').toBe(
    await one("SELECT SUM(CASE kind WHEN 'sale' THEN cost ELSE -cost END) AS n FROM stock_moves WHERE kind IN ('sale','sale_return')"),
  );
}

/** Random tax rules, also ones that never divide evenly. */
async function rules(w: World, d: Dice): Promise<void> {
  await configure(w, { taxBps: d.one([0, 600, 1000, 1100, 1234]), taxInclusive: d.chance(0.5) });
  const s = ok(await w.owner.get(url(w, 'finance-settings')));
  ok(await w.owner.put(url(w, 'finance-settings'), { serviceBps: d.one([0, 500, 777, 1000]), qrisPayload: '', qrisName: '', bankDetails: '', version: s.version }));
}

export async function trade(currency: Currency, seed: number, sales: number): Promise<void> {
  openDay();
  const w = await world();
  if (currency !== 'IDR') ok(await w.owner.put('/v1/currency', { currency }));
  const d = dice(seed);
  await storedValue(w, true);
  await rate(w, 3333);
  await rate(w, 1717, { applies: 'product' });
  await rate(w, 2501, { staffId: w.staff.mira });
  const drawer = await openDrawer(w, 1_000_000);
  const goods = [await retail(w, d.whole(1, 99), 200), await retail(w, d.whole(100, 9999), 200), await retail(w, d.whole(10_000, 99_999), 200)];
  const names = { nameId: 'Paket', nameEn: 'Plan' };
  const plan = async (body: { kind: string }) => {
    const id = ok(await w.owner.post('/v1/plans', body)).id as string;
    ok(await w.owner.post(`/v1/plans/${id}/state`, { kind: body.kind, state: 'active' }));
    return id;
  };
  const course = await plan({ kind: 'package', ...names, price: 100_001, serviceIds: [w.service.cut], branchIds: [w.branch], visits: 3, validDays: 90 } as never);
  const club = await plan({ kind: 'membership', ...names, price: 77_777, periodDays: 30, serviceDiscountBps: 1500, termsId: 'Syarat', termsEn: 'Terms' } as never);
  const team = [w.staff.rani, w.staff.mira];
  const { coin } = CURRENCIES[currency];
  const clients: string[] = [];
  for (let i = 0; i < 4; i++) {
    clients.push(`cli_random_${i}`);
    await sql("INSERT INTO clients (id, name, phone) VALUES (?, ?, '')", `cli_random_${i}`, `Klien ${i}`);
    await sql("INSERT INTO client_outlets (client_id, branch_id, how, actor) VALUES (?, ?, 'phone', 'staff:usr_desk')", `cli_random_${i}`, w.branch);
  }
  const codes: string[] = [];
  let ref = 0;
  const reference = () => `RANDOM-${++ref}`;

  /** The clock stands still in tests, and payments of one moment are listed by their random ids. With time passing, every run is the same. */
  const tick = () => vi.setSystemTime(Date.now() + 1000);

  /** Pay one part. An empty or short gift card is simply refused. */
  const pay = async (id: string, amount: number) => {
    tick();
    const s = await sale(w, id);
    const way = d.one(['cash', 'cash', 'qris', 'card', 'transfer', 'credit'] as const);
    const code = way === 'credit' && codes.length ? d.one(codes) : null;
    if (way === 'cash' || (way === 'credit' && !code)) {
      // Part of a bill is paid in whole coins. Whatever settles it is rounded to one.
      const part = amount === s.totals.due ? amount : Math.floor(amount / coin) * coin || s.totals.due;
      const cash = cashFor(part, s.totals.due, currency)?.cash ?? 0;
      const r = ok(await w.desk.post(url(w, `sales/${id}/tenders`), { method: 'cash', amount: part, given: cash + coin * d.whole(0, 100), version: s.version }));
      expect(r.cash).toBe(cash);
      return r.gifts;
    }
    if (code) {
      const r = await w.desk.post(url(w, `sales/${id}/tenders`), { method: 'credit', amount, code, version: s.version });
      if (r.status >= 300) expect(r.body.code).toBe('credit_insufficient');
      return r.body.gifts ?? [];
    }
    const t = ok(await w.desk.post(url(w, `sales/${id}/tenders`), { method: way, amount, version: s.version }));
    return ok(await w.desk.post(url(w, `sales/${id}/tenders/${t.id}/verify`), { reference: reference(), amount, seenInMerchantRecord: true, version: s.version })).gifts;
  };
  const settleRefund = async (id: string) => {
    tick();
    if (d.chance(0.15)) return void ok(await w.manager.post(url(w, `refunds/${id}/decide`), { approve: false }));
    const r = await w.manager.post(url(w, `refunds/${id}/decide`), { approve: true });
    // The value of a card or plan may have been spent since it was asked for.
    if (r.status >= 300) {
      expect(['credit_insufficient', 'refund_exceeds_line', 'package_reserved']).toContain(r.body.code);
      return void ok(await w.manager.post(url(w, `refunds/${id}/decide`), { approve: false }));
    }
    if (r.body.state === 'pending') ok(await w.desk.post(url(w, `refunds/${id}/payout`), { sent: true, reference: reference(), via: d.one(['original', 'bank']) }));
  };

  const approve = async (id: string) => {
    tick();
    const r = ok(await w.manager.post(url(w, `refunds/${id}/decide`), { approve: true }));
    if (r.state === 'pending') ok(await w.desk.post(url(w, `refunds/${id}/payout`), { sent: true, reference: reference(), via: 'original' }));
  };
  /** Give everything back and cancel, write off, or leave it open. Some clients pay once more by mistake. */
  let lost = 0;
  const finish = async (id: string) => {
    let s = await sale(w, id);
    if (s.state === 'partially_paid') {
      const planned = s.lines.some((l: any) => ['package', 'membership', 'gift'].includes(l.kind));
      const way = planned ? d.one(['void', 'open']) : lost++ ? d.one(['void', 'write_off', 'open']) : 'write_off';
      if (way === 'void') {
        const r = ok(await w.desk.get(url(w, `sales/${id}/refundable`)));
        let left = r.payments.reduce((a: number, p: any) => a + p.refundable, 0);
        const lines: { lineId: string; amount: number }[] = [];
        for (const l of r.lines) {
          const amount = Math.min(l.left, left);
          if (amount < 1) continue;
          lines.push({ lineId: l.id, amount });
          left -= amount;
        }
        const tip = Math.min(r.tip, left);
        expect(left).toBe(tip);
        const parts = r.payments.filter((p: any) => p.refundable > 0).map((p: any) => ({ tenderId: p.id, amount: p.refundable }));
        if (parts.length) for (const x of ok(await w.desk.post(url(w, `sales/${id}/refunds`), { lines, tip, parts, restock: [], reason: 'Batal' })).ids) await approve(x);
      }
      if (way !== 'open') {
        s = await sale(w, id);
        const v = ok(await w.desk.post(url(w, `sales/${id}/void-request`), { version: s.version, reason: 'Batal', as: way }));
        ok(await w.manager.post(url(w, `sales/${id}/${way === 'void' ? 'void' : 'write-off'}`), { version: v.version }));
      }
    } else if (s.state === 'settled' && d.chance(0.15)) {
      // A sale whose only payment was a refused gift card is still open, so this money would simply pay it.
      const channel = d.one(['qris', 'transfer', 'card']);
      const late = ok(await w.desk.post(url(w, `sales/${id}/late-payment`), { channel, amount: d.whole(1, 9999), reference: reference(), seenInMerchantRecord: true }));
      if (d.chance(0.7)) {
        ok(await w.desk.post(url(w, `deposits/${late.id}/refund`), { kind: 'payment', reason: 'Kembali' }));
        await approve((await sql('SELECT id FROM refunds WHERE tender_id = ?', late.id))[0].id);
      }
    }
  };

  let slot = 2;
  for (let n = 0; n < sales; n++) {
    tick();
    if (n % 5 === 0) await rules(w, d);
    const clientId = d.one(clients);
    let visitId: string | null = null;
    if (n % 4 === 0) {
      const v = await booked(w, at(slot++, '10:00'), [pick(d.one([w.service.cut, w.service.cut, w.service.colour]), d.one(team))], { clientId, contact: undefined });
      visitId = v.id;
      const channel = d.one(['cash', 'transfer', 'qris']);
      if (d.chance(0.5))
        ok(
          await w.desk.post(url(w, 'deposits/verify'), {
            visitId,
            channel,
            amount: channel === 'cash' ? coin * d.whole(1, 200_000 / coin) : d.whole(1, 200_000),
            reference: reference(),
            seenInMerchantRecord: true,
          }),
        );
      // A fitting package is set aside when the booking is confirmed.
      await drain();
      await complete(v.id);
    }
    const lines: object[] = Array.from({ length: d.whole(visitId ? 0 : 1, 3) }, () =>
      product(d.one(goods), d.whole(1, 3), d.chance(0.5) ? team.map((staffId) => ({ staffId, weight: d.whole(1, 9) })) : []),
    );
    if (d.chance(0.2)) lines.push(gift(d.whole(1, 50_000)));
    if (d.chance(0.25)) lines.push(prepaid('package', course));
    if (d.chance(0.15)) lines.push(prepaid('membership', club));
    const discounts = d.chance(0.5)
      ? [{ id: `d${n}`, lineKey: null, reason: 'Uji', ...(d.chance(0.5) ? { type: 'fixed', value: d.whole(1, 20_000) } : { type: 'percent', value: d.whole(1, 10_000) }) }]
      : [];
    const tips = d.chance(0.4) ? team.slice(0, d.whole(1, 2)).map((staffId) => ({ staffId, amount: d.whole(1, 9999) })) : [];
    const cart = await draft(w, { clientId, lines, discounts, tips }, visitId, w.manager);
    const before = await books(w);
    const inv = await issue(w, cart);
    if (inv.state === 'issued' && d.chance(0.15)) {
      const v = ok(await w.desk.post(url(w, `sales/${cart.id}/void-request`), { version: inv.version, reason: 'Salah ketik' }));
      ok(await w.manager.post(url(w, `sales/${cart.id}/void`), { version: v.version }));
      expect(await books(w), 'a void leaves nothing behind').toEqual(before);
      continue;
    }
    codes.push(...inv.gifts.map((g: any) => g.code));
    const stop = d.chance(0.35);
    for (let part = 0; part < 6; part++) {
      const { due } = (await sale(w, cart.id)).totals;
      if (due === 0 || (stop && part === 1)) break;
      codes.push(...(await pay(cart.id, part < 3 && d.chance(0.6) ? d.whole(1, due) : due)).map((g: any) => g.code));
    }
    // Several refunds of one sale, each for some lines through whichever payments still have room.
    for (let round = 0; round < 3 && d.chance(0.55); round++) {
      if (!['settled', 'partially_paid'].includes((await sale(w, cart.id)).state)) break;
      const r = ok(await w.desk.get(url(w, `sales/${cart.id}/refundable`)));
      let room = r.payments.reduce((a: number, p: any) => a + p.refundable, 0);
      const wanted: { lineId: string; amount: number }[] = [];
      for (const l of r.lines) {
        const most = Math.min(l.left, room);
        if (most < 1 || (l.whole && most < l.left) || !d.chance(0.6)) continue;
        const amount = l.whole || d.chance(0.4) ? most : d.whole(1, most);
        wanted.push({ lineId: l.id, amount });
        room -= amount;
      }
      const tip = r.tip && room && d.chance(0.5) ? d.whole(1, Math.min(r.tip, room)) : 0;
      let left = wanted.reduce((a, l) => a + l.amount, 0) + tip;
      if (!left) continue;
      const parts = r.payments.flatMap((p: any) => {
        const amount = Math.min(left, p.refundable);
        left -= amount;
        return amount ? [{ tenderId: p.id, amount }] : [];
      });
      const restock = wanted.flatMap((x) => (round === 0 && r.lines.find((l: any) => l.id === x.lineId).kind === 'product' && d.chance(0.3) ? [{ lineId: x.lineId, qty: 1 }] : []));
      const asked = ok(await w.desk.post(url(w, `sales/${cart.id}/refunds`), { lines: wanted, tip, parts, restock, reason: 'Uji' }));
      for (const id of asked.ids) await settleRefund(id);
    }
    await finish(cart.id);
    if (n % 10 === 9) await check(w);
    // The test sells within minutes what takes a desk days; the guard on guessed gift codes would stop it.
    await sql('DELETE FROM rate_limits');
  }
  await drain();
  await runJobs();
  await check(w);

  // The drawer expects exactly the cash that the books say is there.
  const { version } = ok(await w.desk.get(url(w, 'drawers'))).current;
  const cash = await balance(w, '1000');
  expect(ok(await w.desk.post(url(w, `drawers/${drawer}/count`), { counted: cash, version }))).toMatchObject({ state: 'closed', expected: cash, variance: 0 });
  // The run really covered what it is meant to cover.
  const [seen] =
    await sql(`SELECT (SELECT COUNT(*) FROM invoices WHERE state = 'settled') AS settled, (SELECT COUNT(*) FROM invoices WHERE state = 'void') AS voided, (SELECT COUNT(*) FROM refunds r JOIN invoices i ON i.id = r.invoice_id WHERE i.state = 'void') AS cancelled,
    (SELECT COUNT(*) FROM invoices WHERE written_off > 0) AS lost, (SELECT COUNT(*) FROM tenders WHERE state = 'unmatched') AS late, (SELECT COUNT(*) FROM invoices WHERE state = 'partially_paid') AS open,
    (SELECT COUNT(*) FROM refunds WHERE state = 'succeeded') AS refunded, (SELECT COUNT(*) FROM invoice_lines WHERE package_use_id IS NOT NULL) AS used, (SELECT COUNT(DISTINCT kind) FROM invoice_lines) AS kinds,
    (SELECT COUNT(*) FROM deposit_events WHERE kind = 'applied') AS deposits, (SELECT COUNT(*) FROM tenders WHERE method = 'credit') AS credit`);
  expect(Math.min(...(Object.values(seen) as number[])), JSON.stringify(seen)).toBeGreaterThan(0);
}
