import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sendDue } from '../src/modules/crm/outreach.ts';
import { openDay, pass } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { cart, doneVisit, draft, openDrawer } from './finance-helpers.ts';
import { at, bookDesk, type Client, guest, now, pick, sql, type World, world } from './helpers.ts';
import { feature, ok, past, refusal, system, tick, url } from './insight-helpers.ts';

let w: World;
const agree = async (clientId: string, granted = true) => ok(await w.desk.post(url(w, `clients/${clientId}/marketing`), { granted, how: 'in_person' }));
const promo = (code: string, extra: object = {}) => ({
  code,
  nameId: 'Diskon',
  nameEn: 'Discount',
  type: 'percent',
  value: 2000,
  cap: null,
  serviceIds: null,
  minSpend: 0,
  priority: 100,
  stackable: false,
  weekdays: null,
  minuteFrom: null,
  minuteTo: null,
  startsAt: now() - 60,
  endsAt: now() + 86_400 * 60,
  maxUses: null,
  perClient: null,
  ...extra,
});
const publish = async (code: string, extra: object = {}) => {
  const p = ok(await w.manager.post(url(w, 'promotions'), promo(code, extra)));
  ok(await w.manager.post(url(w, `promotions/${p.id}/state`), { to: 'active' }));
  return p.id as string;
};
const segment = { seenWithin: null, notSeenFor: null, minVisits: 1, serviceId: null, tag: '' };
const campaign = (extra: object = {}) => ({
  kind: 'offer',
  name: 'Akhir tahun',
  messageId: 'Ada penawaran untuk Anda.',
  messageEn: 'An offer for you.',
  promotionId: null,
  segment,
  minGapDays: 1,
  sendAt: null,
  ...extra,
});
async function start(extra: object = {}) {
  const c = ok(await w.manager.post(url(w, 'campaigns'), campaign(extra)));
  const a = ok(await w.manager.ask(url(w, 'campaigns/audience'), { kind: 'offer', segment, minGapDays: 1, ...pickKeys(extra) }));
  return { id: c.id as string, audience: a, approve: () => w.manager.post(url(w, `campaigns/${c.id}/approve`), { version: 1, seenAudience: a.willReceive }) };
}
const pickKeys = (o: any) => Object.fromEntries(['kind', 'segment', 'minGapDays'].flatMap((k) => (k in o ? [[k, o[k]]] : [])));
const states = (campaignId: string) => sql('SELECT client_id, state, reason FROM outreach WHERE campaign_id = ?', campaignId);

beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
  await feature(w, 'marketing');
});

describe('TBL-083 promotions', () => {
  it('gives a live code more days and uses, never fewer, and says at the till that a code has ended', async () => {
    const ends = now() + 86_400 * 5;
    const promotionId = await publish('LANJUT', { endsAt: ends, maxUses: 2, serviceIds: [w.service.colour] });
    const extend = (body: object, who = w.manager) => who.post(url(w, `promotions/${promotionId}/extend`), body);
    expect((await extend({ endsAt: ends - 60, maxUses: 2 })).body.code).toBe('promo_only_more');
    expect((await extend({ endsAt: ends, maxUses: 1 })).body.code).toBe('promo_only_more');
    expect((await extend({ endsAt: ends + 60, maxUses: 3 }, w.desk)).status).toBe(403);
    ok(await extend({ endsAt: ends + 86_400, maxUses: 3 }));
    expect(await sql('SELECT ends_at, max_uses FROM promotions WHERE id = ?', promotionId)).toEqual([{ ends_at: ends + 86_400, max_uses: 3 }]);
    ok(await extend({ endsAt: ends + 86_400, maxUses: null }));
    expect((await extend({ endsAt: ends + 86_400, maxUses: 100 })).body.code).toBe('promo_only_more');

    const v = await doneVisit(w, at(3, '15:00'), [pick(w.service.cut, w.staff.rani)]);
    const d = await draft(w, { promo: 'LANJUT' }, v.id);
    expect(d.blockers).toEqual(['promo_nothing']);
    ok(await w.manager.post(url(w, `promotions/${promotionId}/state`), { to: 'ended' }));
    expect((await extend({ endsAt: ends + 86_400 * 9, maxUses: null })).body.code).toBe('promo_not_live');
    expect(ok(await w.desk.get(url(w, `sales/${d.id}`))).blockers).toEqual(['promo_ended']);
  });

  it('lets the last redemption commit once when two tills issue at the same moment', async () => {
    const promotionId = await publish('LAST1', { maxUses: 1 });
    const a = await doneVisit(w, at(2, '10:00'));
    const b = await doneVisit(w, at(2, '14:00'));
    const da = await draft(w, { promo: 'LAST1' }, a.id);
    const db = await draft(w, { promo: 'LAST1' }, b.id);
    expect(da.totals.total).toBe(240_000);
    const r = await Promise.all([da, db].map((d) => w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await sql('SELECT COUNT(*) AS n FROM promo_uses WHERE promotion_id = ? AND released_at IS NULL', promotionId)).toEqual([{ n: 1 }]);
  });

  it('never gives more than the eligible price', async () => {
    await publish('BIG', { type: 'fixed', value: 5_000_000, serviceIds: [w.service.cut] });
    const v = await doneVisit(w, at(3, '10:00'), [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)]);
    const d = await draft(w, { promo: 'BIG' }, v.id);
    expect(d.totals.total).toBe(300_000);
    expect((await w.manager.post(url(w, 'promotions'), promo('OVER', { value: 10_001 }))).body.code).toBe('promo_percent');
  });

  it('previews what is left and says unknown while product costs are missing', async () => {
    const r = ok(await w.manager.ask(url(w, 'promotions/preview'), { type: 'percent', value: 5000, cap: null, serviceIds: null }));
    expect(r.items.find((i: any) => i.id === w.service.cut)).toMatchObject({ price: 180_000, discount: 90_000, net: 90_000, contribution: null });
  });

  it('refuses a taken code, a live edit, other roles and other outlets', async () => {
    const promotionId = await publish('ONCE');
    expect((await w.manager.post(url(w, 'promotions'), promo('once'))).body.code).toBe('promo_code_taken');
    expect((await w.manager.put(url(w, `promotions/${promotionId}`), promo('ONCE2'))).body.code).toBe('promo_live');
    expect((await w.desk.post(url(w, 'promotions'), promo('DESK'))).status).toBe(403);
    expect((await w.manager.post(url(w, 'promotions'), promo('KOSONG', { serviceIds: [] }))).status).toBe(422);
    expect((await w.manager.post(url(w, 'promotions', w.other), promo('ELSE'))).status).toBe(403);
    expect((await w.desk.put(url(w, 'sales/none/cart'), { ...cart(), version: 1 })).status).toBe(404);
  });
});

describe('TBL-084 campaigns', () => {
  beforeEach(async () => {
    await sql("UPDATE outreach SET state = 'stopped', reason = 'skipped', sent_at = NULL, ready_at = NULL");
  });
  it('counts only clients who agreed, and needs approval before anything is queued', async () => {
    const yes = await past(w, 30, { name: 'Setuju' });
    await past(w, 30, { name: 'Belum' });
    await agree(yes.clientId);
    const c = await start();
    expect(c.audience.willReceive).toBeGreaterThanOrEqual(1);
    expect(c.audience.notAgreed).toBeGreaterThanOrEqual(1);
    await tick();
    expect(await states(c.id)).toEqual([]);
    ok(await c.approve());
    expect((await c.approve()).status).toBe(409);
    await tick();
    const s = await states(c.id);
    expect(s.map((x) => x.client_id)).toContain(yes.clientId);
    expect(s).toHaveLength(c.audience.willReceive + c.audience.recent + c.audience.unreachable);
  });

  it('sends nothing to a client who withdrew consent after the campaign was scheduled, while reminders stay on', async () => {
    const v = await past(w, 30, { name: 'Tarik' });
    await agree(v.clientId);
    const c = await start({ sendAt: now() + 7200 });
    ok(await c.approve());
    await agree(v.clientId, false);
    pass(180);
    await tick();
    expect((await states(c.id)).filter((x) => x.client_id === v.clientId)).toEqual([]);
    // Also when the message was already queued.
    expect(
      await refusal(
        "INSERT INTO outreach (id, branch_id, client_id, kind, campaign_id, dedupe, due_at, created_at) VALUES ('otr_x', ?, ?, 'campaign', ?, 'x', 0, 0)",
        w.branch,
        v.clientId,
        c.id,
      ),
    ).toBeNull();
    await tick();
    expect(await sql("SELECT state, reason FROM outreach WHERE id = 'otr_x'")).toEqual([{ state: 'stopped', reason: 'opted_out' }]);
    expect(await refusal("UPDATE outreach SET state = 'sent' WHERE id = 'otr_x'")).toBe('consent_missing');
    const b = ok(await bookDesk(w, at(8, '14:00'), [pick(w.service.cut, w.staff.mira)], { clientId: v.clientId, contact: undefined }));
    await tick(at(7, '15:00'));
    expect((await sql('SELECT kind FROM notifications WHERE visit_id = ?', b.visitId)).length).toBeGreaterThan(0);
  });

  it('waits for the end of quiet hours', async () => {
    const v = await past(w, 30, { name: 'Malam' });
    await agree(v.clientId);
    const c = await start();
    ok(await c.approve());
    await tick(at(1, '22:00'));
    await tick(at(1, '23:00'));
    const [row] = await sql('SELECT state, due_at FROM outreach WHERE campaign_id = ? AND client_id = ?', c.id, v.clientId);
    expect(row).toEqual({ state: 'waiting', due_at: at(2, '09:00') });
  });

  it('gives the desk a message to pass on, with a link that stops everything without signing in', async () => {
    const v = await past(w, 30, { name: 'Oper' });
    await agree(v.clientId);
    const c = await start();
    ok(await c.approve());
    await tick();
    await tick();
    const mine = async (who: Client) => ok(await who.get(url(w, 'outreach/by-hand'))).items.find((i: any) => i.clientId === v.clientId);
    const item = await mine(w.desk);
    expect(item.text).toContain('Ada penawaran');
    expect((await w.rani.get(url(w, 'outreach/by-hand'))).status).toBe(403);
    const token = /#stop=(\S+)/.exec(item.text)?.[1] ?? '';
    const visitor = await guest();
    expect(ok(await visitor.ask('/v1/opt-out/check', { token }))).toEqual({ on: true });
    expect((await visitor.post('/v1/opt-out', { token: `${token.slice(0, -4)}AAAA` })).status).toBeGreaterThanOrEqual(400);
    ok(await visitor.post('/v1/opt-out', { token }));
    expect(await mine(w.desk)).toBeUndefined();
    expect((await w.desk.post(url(w, `outreach/${item.id}/done`), { sent: true })).status).toBe(409);
  });

  it('shows an account holder the notice in the app, once', async () => {
    const c = await account('Kenanga');
    const v = await past(w, 20, { clientId: c.clientId });
    expect(v.clientId).toBe(c.clientId);
    await agree(c.clientId);
    const k = await start();
    ok(await k.approve());
    await tick();
    await tick();
    await tick();
    const list = ok(await c.get('/v1/me/notices')).items.filter((n: any) => n.kind === 'outreach');
    expect(list).toHaveLength(1);
    expect(list[0].params.message).toContain('Ada penawaran');
    expect(list[0].params.book).toMatch(/^\/book\?branch=[\w-]+$/);
  });

  it('names the last day of a code, gives a link to book, and holds the message back once the code is gone', async () => {
    const v = await past(w, 30, { name: 'Kode' });
    await agree(v.clientId);
    const ends = at(20, '00:00');
    const promotionId = await publish('SAMPAI', { endsAt: ends, maxUses: 1 });
    const late = await w.manager.post(url(w, 'campaigns'), campaign({ promotionId, sendAt: ends + 60 }));
    expect(late.body.code).toBe('promo_ends_first');
    const c = await start({ promotionId });
    ok(await c.approve());
    await tick();
    await tick();
    const mine = async () => ok(await w.desk.get(url(w, 'outreach/by-hand'))).items.find((i: any) => i.clientId === v.clientId);
    const last = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date((ends - 1) * 1000));
    const { text } = await mine();
    expect(text).toContain(`Kode: SAMPAI, sampai ${last}`);
    expect(text).toMatch(/Pilih jadwal: https?:\/\/[^/]+\/book\?branch=/);
    // The only use is taken while the message still waits at the desk, and before the next campaign leaves.
    const next = await start({ promotionId, sendAt: now() + 3600 });
    const sale = await doneVisit(w, at(4, '16:00'));
    const d = await draft(w, { promo: 'SAMPAI' }, sale.id);
    ok(await w.desk.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total }));
    expect(await mine()).toBeUndefined();
    await sql("UPDATE outreach SET state = 'stopped', ready_at = NULL WHERE campaign_id = ?", c.id);
    ok(await next.approve());
    await tick(now() + 3700);
    await tick(now() + 3800);
    expect((await states(next.id)).find((x) => x.client_id === v.clientId)).toMatchObject({ state: 'stopped', reason: 'code_ended' });
  });
});

describe('TBL-084 automatic follow-up', () => {
  const settings = async (rules: object[]) => {
    const s = ok(await w.manager.get(url(w, 'outreach/settings')));
    ok(await w.manager.put(url(w, 'outreach/settings'), { version: s.version, quietFrom: 0, quietTo: 0, gapDays: 1, referral: s.referral, rules }));
  };
  const rule = (kind: string, days = 0) => ({ kind, enabled: true, days, messageId: `Pesan ${kind}`, messageEn: `Message ${kind}` });
  const follow = async (visitId: string) => Object.fromEntries((await sql('SELECT kind, state, reason, due_at FROM outreach WHERE visit_id = ?', visitId)).map((r) => [r.kind, r]));
  const finished = async (name: string) => {
    const v = await past(w, 0, { name });
    await agree(v.clientId);
    await sql(
      "INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id) VALUES (?, 'visit.completed', ?, ?, ?, 0, 'r')",
      `evt_${v.id}`,
      w.branch,
      JSON.stringify({ visitId: v.id, version: 9 }),
      `t:${v.id}`,
    );
    await tick();
    return v;
  };

  it('queues the check-in and the rebooking message at the interval of the service', async () => {
    await settings([rule('checkin', 1), rule('rebooking')]);
    const v = await finished('Ikut');
    const f = await follow(v.id);
    const [{ completed_at }] = await sql('SELECT completed_at FROM visits WHERE id = ?', v.id);
    expect(f.checkin).toMatchObject({ state: 'waiting', due_at: completed_at + 86_400 });
    expect(f.rebooking).toMatchObject({ state: 'waiting', due_at: completed_at + 35 * 86_400 });
    // The practitioner knows better than the menu when this client should be back.
    const choose = async (days: number | null) => ok(await w.rani.post(url(w, `care/visits/${v.id}/return`), { days }));
    const due = async () => (await follow(v.id)).rebooking?.due_at;
    await choose(14);
    expect(await due()).toBe(completed_at + 14 * 86_400);
    await choose(null);
    expect(await due()).toBe(completed_at + 35 * 86_400);
    // The person at the desk meets the same day, on the client's page and when booking the next visit.
    await choose(21);
    expect(ok(await w.desk.get(url(w, `visits/${v.id}`)))).toMatchObject({ rebookDays: 21, returnAsked: true });
    expect(ok(await w.desk.get(url(w, `clients/${v.clientId}`))).rebookDue).toBe(completed_at + 21 * 86_400);
    // A reminder that already went out stays as it is, and no second one is made.
    await sql("UPDATE outreach SET state = 'sent' WHERE visit_id = ? AND kind = 'rebooking'", v.id);
    await choose(28);
    expect((await follow(v.id)).rebooking).toMatchObject({ state: 'sent', due_at: completed_at + 21 * 86_400 });
    expect(await sql("SELECT COUNT(*) AS n FROM outreach WHERE visit_id = ? AND kind = 'rebooking'", v.id)).toEqual([{ n: 1 }]);
  });

  it('leads from the message to the page to book with the same service, or to the visit, and counts what came of it', async () => {
    await settings([rule('checkin', 1), rule('rebooking')]);
    const c = await account('Melati');
    const v = await past(w, 0, { clientId: c.clientId });
    await agree(c.clientId);
    const event = (n: number) =>
      sql(
        "INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id) VALUES (?, 'visit.completed', ?, ?, ?, 0, 'r')",
        `evt_${n}_${v.id}`,
        w.branch,
        JSON.stringify({ visitId: v.id, version: 9 }),
        `t${n}:${v.id}`,
      );
    await event(1);
    await tick();
    await sendDue(system(now() + 2 * 86_400));
    const told = async () => ok(await c.get('/v1/me/notices')).items.filter((n: any) => n.kind === 'outreach');
    const [checkin] = await told();
    expect(checkin).toMatchObject({ visitId: v.id, params: { message: 'Pesan checkin' } });
    expect(checkin.params.book).toBeUndefined();
    await sendDue(system(now() + 36 * 86_400));
    const rebooking = (await told()).find((n: any) => n.params.message === 'Pesan rebooking');
    expect(rebooking.visitId).toBeNull();
    expect(rebooking.params.book).toMatch(new RegExp(`^/book\\?branch=[\\w-]+&pick=${w.service.cut}\\.${w.staff.rani}$`));
    // As if the message had gone out a day ago, with a booking since then.
    await sql("UPDATE outreach SET sent_at = ? WHERE client_id = ? AND kind = 'rebooking'", now() - 86_400, c.clientId);
    const next = ok(await bookDesk(w, at(41, '14:00'), [pick(w.service.cut, w.staff.mira)], { clientId: c.clientId, contact: undefined }));
    // The database stamps a visit with the real clock, which this file does not follow.
    await sql('UPDATE visits SET created_at = ? WHERE id = ?', now(), next.visitId);
    const s = ok(await w.manager.get(url(w, 'outreach/settings')));
    expect(s.results.find((x: any) => x.kind === 'rebooking')).toEqual({ kind: 'rebooking', sent: 1, booked: 1 });
  });

  it('stops after a new booking, an open complaint or an opt-out', async () => {
    const booked = await finished('Pesan lagi');
    // A named person on a day that nothing else in this file uses.
    ok(await bookDesk(w, at(40, '14:00'), [pick(w.service.cut, w.staff.mira)], { clientId: booked.clientId, contact: undefined }));
    await tick();
    expect((await follow(booked.id)).rebooking).toMatchObject({ state: 'stopped', reason: 'booked_again' });

    const unhappy = await finished('Keluhan');
    await sql(
      "INSERT INTO cases (id, branch_id, visit_id, client_id, summary, origin, created_by) VALUES ('cas_1', ?, ?, ?, 'x', 'desk', 'x')",
      w.branch,
      unhappy.id,
      unhappy.clientId,
    );
    await sendDue(system(now() + 40 * 86_400));
    expect((await follow(unhappy.id)).checkin).toMatchObject({ state: 'stopped', reason: 'open_complaint' });

    const out = await finished('Berhenti');
    await agree(out.clientId, false);
    expect((await follow(out.id)).checkin).toMatchObject({ state: 'stopped', reason: 'opted_out' });
  });

  it('greets on a birthday only when the client gave the date for that', async () => {
    await settings([rule('birthday')]);
    const c = await account('Anggrek');
    await past(w, 20, { clientId: c.clientId });
    await agree(c.clientId);
    await tick();
    const count = () => sql("SELECT COUNT(*) AS n FROM outreach WHERE client_id = ? AND kind = 'birthday'", c.clientId);
    expect(await count()).toEqual([{ n: 0 }]);
    const today = new Date((now() + 7 * 3600) * 1000);
    const privacy = ok(await c.get('/v1/me/privacy'));
    ok(await c.put('/v1/me/birthday', { birthday: { month: today.getUTCMonth() + 1, day: today.getUTCDate() }, document: privacy.birthday.document }));
    await tick();
    await tick();
    expect(await count()).toEqual([{ n: 1 }]);
    ok(await c.put('/v1/me/birthday', { birthday: null }));
    expect(await sql('SELECT COUNT(*) AS n FROM birthday_consents WHERE client_id = ? AND month IS NOT NULL', c.clientId)).toEqual([{ n: 0 }]);
  });
});
