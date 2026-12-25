import { toLocal } from '@tbl/domain';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type Booked, begin, booked, finish, nextDay, ok, openDay } from './care-helpers.ts';
import { balance, booksBalance, cart, issue, openDrawer, payCash, payWith, product, rate, retail, runJobs, sale, url } from './finance-helpers.ts';
import { at, bookOnline, type Client, day, guest, now, pick, sql, type World, world, ZONE } from './helpers.ts';

/** One working day, step by step in the order it happens. Later steps build on earlier ones. */
let w: World;
let serum: string;
let drawer: string;
let today: string;
const visits: Record<string, Booked> = {};
const sales: Record<string, string> = {};
/** Move the clock of the Worker forward to a local time of the day. */
const clock = (time: string) => {
  const t = at(0, time);
  if (t < now()) throw new Error(`The day runs forward only: ${time}`);
  vi.setSystemTime(t * 1000);
};
const b = (path: string) => url(w, path);
const board = async () => ok(await w.manager.get(b(`day/${today}`)));
const open = (list: { key: string; count: number }[]) => list.filter((c) => c.count > 0).map((c) => c.key);
const seat = (c: Client, visit: { visitId: string; code: string }): Booked => ({
  id: visit.visitId,
  code: visit.code,
  client: c,
  care: b(`care/visits/${visit.visitId}`),
  own: `/v1/visits/${visit.visitId}/care`,
});
/** Clean every unit that waits for it, the way the floor does. */
async function reset() {
  for (const r of ok(await w.rani.get(b('resets'))).open) ok(await w.rani.post(b(`resets/${r.id}`), { done: r.tasks.map((t: any) => t.id) }));
}
/** Bill a finished visit at the desk. */
async function bill(visitId: string, change: object = {}) {
  const s = ok(await w.desk.post(b('sales'), { visitId }));
  const d = ok(await w.desk.put(b(`sales/${s.id}/cart`), { ...cart(change), version: (await sale(w, s.id)).version }));
  await issue(w, d);
  return d.id as string;
}

beforeAll(async () => {
  openDay();
  vi.setSystemTime(at(1, '08:30') * 1000);
  w = await world({ depositBps: 5000, depositThreshold: 250_000 });
  for (const feature of ['deposits', 'walk_ins']) ok(await w.owner.put(b('features'), { feature, enabled: true }));
  serum = await retail(w, 150_000, 5);
  await rate(w, 3000);
  today = toLocal(now(), ZONE).date;
});

describe('TBL-098 a full day at the salon', () => {
  it('08:30 opens: the team clocks in, the drawer opens and the manager signs', async () => {
    for (const c of [w.rani, w.mira]) ok(await c.post(b('clock'), { kind: 'in' }));
    const d = await board();
    expect(open(d.opening.checks)).toEqual([]);
    expect(d.team.map((t: any) => t.name)).toEqual(['Mira', 'Rani']);
    ok(await w.manager.post(b(`day/${today}/sign`), { kind: 'opening' }));
    drawer = await openDrawer(w, 300_000);
  });

  it('takes an online booking that waits for its deposit, then confirms it from the bank record', async () => {
    const c = await guest();
    const r = ok(await bookOnline(w, c, at(0, '13:00'), [pick(w.service.colour, w.staff.rani)]));
    expect(r).toMatchObject({ state: 'awaiting_deposit', deposit: 150_000 });
    expect(ok(await w.desk.post(b('deposits/verify'), { visitId: r.visitId, channel: 'transfer', amount: 150_000, reference: 'BCA-77', seenInMerchantRecord: true })).outcome).toBe(
      'confirmed',
    );
    expect(ok(await c.get('/v1/visit-link')).state).toBe('confirmed');
    visits.colour = seat(c, r);
  });

  it('books three more by phone', async () => {
    visits.cut = await booked(w, at(0, '09:00'), [pick(w.service.cut, w.staff.mira)]);
    visits.missed = await booked(w, at(0, '10:30'), [pick(w.service.cut, w.staff.mira)]);
    visits.called = await booked(w, at(0, '16:45'), [pick(w.service.cut, w.staff.mira)]);
  });

  it('09:00 serves the first guest, sells a serum and takes cash with a tip', async () => {
    clock('09:00');
    const v = visits.cut as Booked;
    await begin(w, w.mira, v);
    clock('09:55');
    await finish(w.mira, v);
    const id = await bill(v.id, { lines: [product(serum)], tips: [{ staffId: w.staff.mira, amount: 20_000 }] });
    expect((await sale(w, id)).totals).toMatchObject({ total: 350_000 });
    await payCash(w, id);
    expect((await sale(w, id)).state).toBe('settled');
    sales.cut = id;
    expect(ok(await v.client.get(`/v1/visits/${v.id}/receipt`))).toBeTruthy();
  });

  it('10:05 seats a walk-in once the chair is clean', async () => {
    clock('10:05');
    await reset();
    const t = ok(await w.desk.post(b('queue'), { name: 'Tari', phone: '', selections: [pick(w.service.cut)] }));
    const c = await guest();
    const s = ok(await w.desk.post(b(`queue/${t.id}/start`), { selections: [pick(w.service.cut)], termsExplained: true }));
    c.visitToken = s.token;
    const v = seat(c, s);
    visits.walkIn = v;
    const work = ok(await w.rani.get(v.care));
    ok(await w.rani.post(`${v.care}/start`, { version: work.version }));
    clock('11:00');
    await finish(w.rani, v);
    sales.walkIn = await bill(v.id);
    await payWith(w, sales.walkIn, 'qris', 'QR-1');
  });

  it('records the guest who never came, after the grace period', async () => {
    const v = visits.missed as Booked;
    const seen = ok(await w.desk.get(b(`visits/${v.id}`)));
    const r = ok(await w.desk.post(b(`visits/${v.id}/close`), { reason: 'no_show', version: seen.version, acceptFee: seen.outcomes.no_show.fee }));
    expect(r.state).toBe('no_show');
  });

  it('12:55 serves the deposit guest, who changes stylist halfway, and only asks for the rest', async () => {
    clock('12:55');
    await reset();
    const v = visits.colour as Booked;
    clock('13:00');
    const s = await begin(w, w.rani, v);
    clock('13:30');
    ok(await w.rani.post(`${v.care}/handoff`, { itemId: s.items[0].id, fromStaffId: w.staff.rani, toStaffId: w.staff.mira, note: 'Bilas jam 14.00' }));
    expect((await w.rani.get(v.care)).status).toBe(404);
    const day = ok(await w.mira.get(b('my-day'))).visits.find((x: any) => x.id === v.id);
    expect(day.handover).toEqual([{ from: 'Rani', note: 'Bilas jam 14.00' }]);
    clock('14:30');
    await finish(w.mira, v);
    sales.colour = await bill(v.id);
    expect((await sale(w, sales.colour)).totals).toMatchObject({ total: 300_000, due: 150_000 });
    await payWith(w, sales.colour, 'card', 'APPR-9');
    expect((await sale(w, sales.colour)).state).toBe('settled');
    expect(await balance(w, '2100')).toBe(0);
  });

  it('cancels a guest who calls off by phone, and frees the time', async () => {
    const v = visits.called as Booked;
    const seen = ok(await w.desk.get(b(`visits/${v.id}`)));
    ok(await w.desk.post(b(`visits/${v.id}/close`), { reason: 'client', version: seen.version, acceptFee: seen.outcomes.client.fee }));
    const free = ok(await (await guest()).ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut, w.staff.mira)], date: today }));
    expect(free.slots.map((s: any) => s.start)).toContain(at(0, '16:45'));
  });

  it('18:00 names what is still open, and closes once it is settled', async () => {
    clock('18:00');
    expect(open((await board()).closing.checks).sort()).toEqual(['clocked_in', 'drawer', 'resets']);
    expect((await w.manager.post(b(`day/${today}/sign`), { kind: 'closing' })).body.code).toBe('day_not_ready');
    await reset();
    ok(await w.desk.post(b(`drawers/${drawer}/moves`), { kind: 'out', amount: 20_000, reason: 'Tip Mira', account: '2200', staffId: w.staff.mira }));
    const d = ok(await w.desk.get(b('drawers'))).current;
    // Opening 300,000 + cash sale 350,000 with the tip - tip paid out 20,000.
    expect(ok(await w.desk.post(b(`drawers/${drawer}/count`), { counted: 630_000, version: d.version }))).toMatchObject({ state: 'closed', variance: 0 });
    for (const c of [w.rani, w.mira]) ok(await c.post(b('clock'), { kind: 'out' }));
    expect(open((await board()).closing.checks)).toEqual([]);
    ok(await w.manager.post(b(`day/${today}/sign`), { kind: 'closing', handover: 'Kursi 1 perlu dicek' }));
  });

  it('ends with books, reports and earnings that agree with each other', async () => {
    await runJobs();
    expect(await booksBalance()).toBe(true);
    // Services 180,000 + 180,000 + 300,000 and one serum at 150,000.
    const r = ok(await w.owner.get(b(`reports/overview?from=${today}&to=${today}`)));
    expect(r.current).toMatchObject({ service: 660_000, retail: 150_000, net: 810_000, tickets: 3, states: { completed: 3, no_show: 1, cancelled: 1 } });
    expect(r.current.received).toBe(150_000 + 350_000 + 180_000 + 150_000);
    expect(r.waiting).toMatchObject({ unbilled: 0, unverified: 0, unposted: 0 });
    expect(await balance(w, '1000')).toBe(630_000);
    const earned = await sql('SELECT staff_id, kind, SUM(amount) AS n FROM earnings GROUP BY staff_id, kind ORDER BY kind, n');
    expect(earned.filter((e) => e.kind === 'commission').reduce((a, e) => a + e.n, 0)).toBe(660_000 * 0.3);
    expect((await sql('SELECT SUM(qty) AS n FROM stock_moves WHERE product_id = ?', serum))[0].n).toBe(4);
  });

  it('the next morning shows the handover and starts clean', async () => {
    await nextDay();
    today = day(0);
    const d = await board();
    expect(d.previous).toMatchObject({ handover: 'Kursi 1 perlu dicek' });
    expect(open(d.opening.checks)).toEqual(['handover']);
    ok(await w.manager.post(b(`handovers/${d.previous.id}/read`)));
    ok(await w.manager.post(b(`day/${today}/sign`), { kind: 'opening' }));
    await openDrawer(w, 630_000);
    expect(await balance(w, '1000')).toBe(630_000);
  });
});
