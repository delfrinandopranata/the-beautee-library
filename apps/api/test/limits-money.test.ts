import { beforeAll, describe, expect, it } from 'vitest';
import { runAllJobs } from '../src/core/jobs.ts';
import { rateFor } from '../src/modules/finance/commission.ts';
import { ok } from './care-helpers.ts';
import { account, drain } from './desk-helpers.ts';
import { draft, gift, issue, openDrawer, payCash, product, retail, storedValue, url } from './finance-helpers.ts';
import { at, bookDesk, CUT, contact, day, now, pick, sql, type World, world } from './helpers.ts';
import { system } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world({ depositBps: 5000, depositThreshold: 0 });
});
const u = (path: string) => `/v1/branches/${w.branch}/${path}`;
const cut = () => [pick(w.service.cut, w.staff.rani)];
let price = CUT.priceMin;
/** The menu gets a new price while someone still looks at the old one. */
async function raise(): Promise<{ old: number; fresh: number }> {
  const old = price;
  price += 10_000;
  const v = ok(await w.owner.post(`/v1/services/${w.service.cut}/versions`, { content: { ...CUT, priceMin: price, priceMax: price } }));
  ok(await w.owner.post(`/v1/services/${w.service.cut}/publish`, { versionId: v.versionId ?? v.id }));
  return { old, fresh: price };
}

describe('the price on the screen is the price that is booked', () => {
  it('a repeat booking stops when the price changed after the preview', async () => {
    const { old, fresh } = await raise();
    const body = { selections: cut(), everyDays: 7, occurrences: [0, 1].map((i) => ({ index: i, start: at(3 + 7 * i, '10:00') })), contact: contact(), termsExplained: true };
    const stale = await w.desk.post(u('series'), { ...body, acceptTotal: old, acceptMax: old });
    expect([stale.status, stale.body.code]).toEqual([409, 'quote_changed']);
    expect(await sql('SELECT 1 FROM series')).toEqual([]);
    const s = ok(await w.desk.post(u('series'), { ...body, acceptTotal: fresh, acceptMax: fresh }));
    // Another change later leaves the agreed visits as they are.
    await raise();
    expect((await sql('SELECT DISTINCT quote_total AS t, deposit_required AS d FROM visits WHERE series_id = ?', s.seriesId)).map((v) => [v.t, v.d])).toEqual([[fresh, 0]]);
  });

  it('so does a single booking at the desk', async () => {
    const { old, fresh } = await raise();
    expect((await bookDesk(w, at(4, '10:00'), cut(), { acceptTotal: old })).body.code).toBe('quote_changed');
    expect((await bookDesk(w, at(4, '10:00'), cut(), { acceptTotal: fresh })).status).toBe(201);
  });

  it('and a group, guest by guest', async () => {
    const { old, fresh } = await raise();
    const guest = (staffId: string, start: number, price: number) => ({
      selections: [pick(w.service.cut, staffId)],
      start,
      contact: contact(),
      acceptTotal: price,
      acceptMax: price,
    });
    const book = (second: number) =>
      w.desk.post(u('parties'), {
        name: 'Rombongan',
        members: [guest(w.staff.rani, at(5, '10:00'), fresh), guest(w.staff.mira, at(5, '10:00'), second)],
        payer: null,
        allowPartial: true,
        termsExplained: true,
      });
    const stale = await book(old);
    expect([stale.status, stale.body.code]).toEqual([409, 'quote_changed']);
    expect(await sql('SELECT 1 FROM parties')).toEqual([]);
    expect(ok(await book(fresh)).visits).toHaveLength(2);
  });

  it('a series is not cancelled past a deposit that came in meanwhile', async () => {
    const [a] = await sql('SELECT id, series_id FROM visits WHERE series_id IS NOT NULL ORDER BY series_index');
    const from = u(`series/${a.series_id}/cancel`);
    // The money lands between reading the visits and saving. A trigger plays the part of the other till.
    await sql(`CREATE TRIGGER late_money BEFORE INSERT ON guard WHEN NEW.code = 'stale_version' AND NOT EXISTS (SELECT 1 FROM deposit_events WHERE id = 'dep_late')
      BEGIN INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_late', '${a.id}', 'verified', 5000, 'x'); END`);
    const r = await w.desk.post(from, { from: 0, reason: 'client', acceptFee: 0 });
    await sql('DROP TRIGGER late_money');
    expect([r.status, r.body.code]).toEqual([409, 'stale_version']);
    expect((await sql("SELECT COUNT(*) AS n FROM visits WHERE series_id = ? AND state = 'confirmed'", a.series_id))[0].n).toBe(2);
    ok(await w.desk.post(from, { from: 0, reason: 'client', acceptFee: 0 }));
  });
});

describe('an offer from the waiting list that asks for a deposit', () => {
  const wish = (n: number) => ({ branchId: w.branch, selections: cut(), dateFrom: day(n), dateTo: day(n), contactOk: true });
  const free = async (n: number) => {
    const v = ok(await bookDesk(w, at(n, '10:00'), cut()));
    return () => w.desk.post(u(`visits/${v.visitId}/close`), { reason: 'client', version: 2, acceptFee: 0 });
  };
  it('names the deposit before it is accepted, and goes to the next person when it is not paid', async () => {
    ok(await w.owner.put(u('features'), { feature: 'deposits', enabled: true }));
    const [first, second] = [await account('Pertama'), await account('Kedua')];
    for (const c of [first, second]) ok(await c.post('/v1/waitlist', wish(8)));
    ok(await (await free(8))());
    await drain();
    const offer = async (c: typeof first) => ok(await c.get('/v1/me/waitlist')).items[0];
    const id = (await offer(first)).offer.id;
    const seen = ok(await first.get(`/v1/offers/${id}`));
    expect(seen.deposit).toBe(price / 2);
    const answer = { acceptTotal: seen.total, acceptMax: seen.totalMax, policyId: seen.policyId };
    // Someone who has not seen the deposit, or saw another one, has to look again.
    for (const extra of [{}, { acceptDeposit: 1 }]) expect((await first.post(`/v1/offers/${id}/accept`, { ...answer, ...extra })).body.code).toBe('quote_changed');
    const taken = ok(await first.post(`/v1/offers/${id}/accept`, { ...answer, acceptDeposit: seen.deposit }));
    expect(taken.state).toBe('awaiting_deposit');
    expect(ok(await first.get('/v1/me/waitlist')).items).toEqual([]);
    // Nobody pays. The hold ends, the first person keeps their place and the second one gets the time.
    await sql('DROP TRIGGER IF EXISTS hold_locked');
    await sql('UPDATE visits SET hold_expires = unixepoch() - 120 WHERE id = ?', taken.visitId);
    const later = now() + 1900;
    await runAllJobs(system(later));
    await drain(later);
    expect((await sql('SELECT state FROM visits WHERE id = ?', taken.visitId))[0].state).toBe('expired');
    expect(await offer(first)).toMatchObject({ state: 'waiting', offer: null });
    expect((await offer(second)).offer.starts).toBe(at(8, '10:00'));
    // A second run changes nothing.
    await runAllJobs(system(later));
    await drain(later);
    expect((await sql('SELECT COUNT(*) AS n FROM waitlist_offers'))[0].n).toBe(2);
  });
});

describe('gift codes at the till', () => {
  it('only codes that lead nowhere use up the limit', async () => {
    await openDrawer(w);
    await storedValue(w, true);
    const g = await draft(w, { lines: [gift(1_000_000)] });
    await issue(w, g);
    const code = (await payCash(w, g.id)).gifts[0].code as string;
    const serum = await retail(w, 50_000);
    const pay = async (c: string, amount: number) => {
      const s = ok(await w.desk.get(url(w, `sales/${bill.id}`)));
      return w.desk.post(url(w, `sales/${bill.id}/tenders`), { method: 'credit', amount, code: c, version: s.version });
    };
    const bill = await draft(w, { lines: [product(serum, 4)] });
    await issue(w, bill);
    for (let i = 0; i < 25; i++) expect((await pay(code, 1000)).status).toBe(201);
    for (let i = 0; i < 20; i++) expect((await pay(`TIDAK-ADA-${i}`, 1000)).body.code).toBe('credit_unknown');
    expect((await pay('TIDAK-ADA-X', 1000)).body.code).toBe('too_many_attempts');
    // While locked, a real code waits too. Otherwise the answer would tell which guess was right.
    expect((await pay(code, 1000)).body.code).toBe('too_many_attempts');
  });
});

describe('a commission rate that ends', () => {
  it('leaves the more general rate, and a plan is only taken back before it starts', async () => {
    const c = w.finance;
    const rules = async () => ok(await c.get(url(w, 'commission-rules'))).rules.filter((r: any) => r.applies === 'product');
    const set = async (staffId: string | null, rateBps: number, effectiveFrom: string) =>
      ok(await c.post(url(w, 'commission-rules'), { applies: 'product', refId: null, staffId, rateBps, effectiveFrom })).id as string;
    const on = async (date: string) =>
      rateFor(
        await sql(
          'SELECT applies, ref_id AS refId, staff_id AS staffId, rate_bps AS rateBps, ended FROM commission_rules WHERE effective_from <= ? ORDER BY effective_from DESC, created_at DESC, rowid DESC',
          date,
        ),
        'product',
        'prd_any',
        w.staff.rani,
      );
    await set(null, 1000, day(0));
    const special = await set(w.staff.rani, 2500, day(0));
    const change = (rule: string, what: string, body: object = {}) => c.post(url(w, `commission-rules/${rule}/${what}`), body);
    expect((await change(special, 'end', { from: day(-1) })).body.code).toBe('date_past');
    expect((await w.manager.post(url(w, `commission-rules/${special}/end`), { from: day(5) })).status).toBe(403);
    ok(await change(special, 'end', { from: day(5) }));
    expect([await on(day(4)), await on(day(5))]).toEqual([2500, 1000]);
    const ending = (await rules()).find((r: any) => r.ended);
    expect((await change(ending.id, 'end', { from: day(6) })).body.code).toBe('invalid_transition');

    // Taking the end back leaves the special rate, and what already applies cannot be taken back.
    ok(await change(ending.id, 'withdraw'));
    expect(await on(day(9))).toBe(2500);
    expect((await change(special, 'withdraw')).body.code).toBe('invalid_transition');
    const plan = await set(w.staff.rani, 3000, day(20));
    await set(w.staff.rani, 3500, day(20));
    ok(await change(plan, 'withdraw'));
    expect(await rules()).toHaveLength(2);
  });
});

describe('a commission rate for oneself', () => {
  const rate = (c: World['finance'], staffId: string | null) => c.post(u('commission-rules'), { applies: 'service', refId: null, staffId, rateBps: 5000, effectiveFrom: day(0) });

  it('is set by someone else, and by oneself only without a colleague', async () => {
    const [user] = await sql("SELECT u.id FROM users u JOIN grants g ON g.user_id = u.id WHERE g.role = 'finance'");
    const [owner] = await sql("SELECT u.id FROM users u JOIN grants g ON g.user_id = u.id WHERE g.role = 'owner'");
    await sql('UPDATE staff SET user_id = ? WHERE id = ?', user.id, w.staff.mira);
    const own = await rate(w.finance, w.staff.mira);
    expect([own.status, own.body.code]).toEqual([409, 'second_person_required']);
    ok(await rate(w.finance, w.staff.rani));
    ok(await rate(w.owner, w.staff.mira));

    await sql("UPDATE users SET status = 'ended' WHERE id = ?", owner.id);
    ok(await rate(w.finance, w.staff.mira));
    const [entry] = await sql("SELECT detail FROM audit WHERE action = 'commission.rule' ORDER BY rowid DESC LIMIT 1");
    expect(JSON.parse(entry.detail)).toMatchObject({ alone: true });
  });
});
