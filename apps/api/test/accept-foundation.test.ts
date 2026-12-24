import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { dispatch, MAX_ATTEMPTS } from '../src/core/jobs.ts';
import { begin, booked, clean, finish, nextDay, ok, openDay } from './care-helpers.ts';
import { drain, eventsOf } from './desk-helpers.ts';
import { doneVisit, draft, issue, openDrawer, payCash, sale } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, contact, day, guest, now, pick, sql, type World, world } from './helpers.ts';
import { feature, past, system, tick, url } from './insight-helpers.ts';

let w: World;
const cut = () => [pick(w.service.cut, w.staff.rani)];

beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
});

describe('TBL-004 resources of another outlet', () => {
  it('refuses a chair or a colleague of another outlet, in the app and in the database (TBL-004)', async () => {
    const v = ok(await bookDesk(w, at(9, '10:00'), cut()));
    const chair = ok(await w.owner.post(`/v1/branches/${w.other}/units`, { kind: 'chair', name: 'Kursi jauh' })).id;
    const [claim] = await sql('SELECT * FROM claims WHERE visit_id = ? LIMIT 1', v.visitId);
    const count = async () => (await sql('SELECT COUNT(*) AS n FROM claims'))[0].n;
    const before = await count();
    const take = (branchId: string, resourceId: string) =>
      sql(
        'INSERT INTO claims (id, branch_id, visit_id, item_id, stage, resource_id, starts, ends) VALUES (?, ?, ?, ?, 0, ?, ?, ?)',
        `clm_${resourceId}_${branchId}`,
        branchId,
        v.visitId,
        claim.item_id,
        resourceId,
        at(9, '15:00'),
        at(9, '16:00'),
      );
    // Neither under the outlet of the visit, nor under the outlet of the chair.
    await expect(take(w.branch, chair)).rejects.toThrow();
    await expect(take(w.other, chair)).rejects.toThrow();
    expect(await count()).toBe(before);
    // The same row with a chair of this outlet is accepted, so the refusals above are about the outlet.
    await take(w.branch, w.unit.chair2);
    expect(await count()).toBe(before + 1);
    await sql('DELETE FROM claims WHERE id = ?', `clm_${w.unit.chair2}_${w.branch}`);
    // Rani works in the first outlet only.
    const far = await w.owner.post(`/v1/branches/${w.other}/visits`, {
      selections: [pick(w.service.cut, w.staff.rani)],
      start: at(9, '13:00'),
      contact: contact('Dewi'),
      source: 'reception',
      termsExplained: true,
    });
    expect(far.status).toBeGreaterThanOrEqual(400);
    expect(far.status).toBeLessThan(500);
    expect(await count()).toBe(before);
  });
});

describe('TBL-005 holidays', () => {
  it('closes new slots only at the outlet on holiday and lists its existing visits for review (TBL-005)', async () => {
    const u = `/v1/branches/${w.other}`;
    const ayu = ok(await w.owner.post(`${u}/team`, { name: 'Ayu', slug: 'ayu' })).id;
    ok(await w.owner.put(`${u}/team/${ayu}/skills`, { skills: [{ serviceId: w.service.cut, validFrom: '2024-01-01' }] }));
    ok(
      await w.owner.put(`${u}/team/${ayu}/roster`, {
        from: '2024-01-01',
        rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts: 540, ends: 1080 })),
      }),
    );
    ok(await w.owner.post(`${u}/units`, { kind: 'chair', name: 'Kursi Ubud' }));
    const slots = async (branchId: string, n: number) =>
      ok(await (await guest()).ask('/v1/availability', { branchId, selections: [pick(w.service.cut)], date: day(n) })).slots.length as number;
    const mine = ok(await bookDesk(w, at(5, '10:00'), cut()));
    const nextMorning = ok(await bookDesk(w, at(6, '10:00'), cut()));
    const theirs = ok(
      await w.owner.post(`${u}/visits`, { selections: [pick(w.service.cut)], start: at(5, '10:00'), contact: contact('Dewi'), source: 'reception', termsExplained: true }),
    );
    const [before, otherBefore, laterBefore] = [await slots(w.branch, 5), await slots(w.other, 5), await slots(w.branch, 6)];
    expect(Math.min(before, otherBefore, laterBefore)).toBeGreaterThan(0);

    const closure = ok(await w.manager.post(url(w, 'closures'), { dateFrom: day(5), dateTo: day(5), reasonId: 'Libur', reasonEn: 'Holiday' }));
    expect(closure.affected).toEqual([{ id: mine.visitId, code: mine.code, starts: at(5, '10:00') }]);
    expect(await slots(w.branch, 5)).toBe(0);
    expect(await slots(w.other, 5)).toBe(otherBefore);
    expect(await slots(w.branch, 6)).toBe(laterBefore);
    const review = ok(await w.desk.get(url(w, 'interventions'))).items;
    expect(review.map((i: any) => [i.visitId, i.reason, i.state])).toEqual([[mine.visitId, 'closure', 'confirmed']]);
    expect(ok(await w.owner.get(`${u}/interventions`)).items).toEqual([]);
    // Nothing is cancelled for the client. A person decides.
    expect(await sql('SELECT DISTINCT state FROM visits WHERE id IN (?, ?, ?)', mine.visitId, nextMorning.visitId, theirs.visitId)).toEqual([{ state: 'confirmed' }]);
  });
});

/** A worker whose database stops answering writes after it has taken its events. */
class Crashed extends Db {
  override async write(): Promise<void> {
    throw new Error('worker gone');
  }
}
/** A worker that cannot store the notice, and whose error carries client details. */
class Refusing extends Db {
  override async write(parts: Parameters<Db['write']>[0]): Promise<void> {
    if (parts.some((p) => 'sql' in p && p.sql.includes('INTO notifications'))) throw new Error('could not reach Dewi on +62 812 0000 0000');
    return super.write(parts);
  }
}
/** A worker that stalls before its first write until it is let go. */
class Stalled extends Db {
  release = () => {};
  private readonly gate = new Promise<void>((go) => {
    this.release = go;
  });
  arrived = () => {};
  readonly waiting = new Promise<void>((go) => {
    this.arrived = go;
  });
  override async write(parts: Parameters<Db['write']>[0]): Promise<void> {
    this.arrived();
    await this.gate;
    return super.write(parts);
  }
}
const worker = (when: number, db: Db = new Db(env.DB)): Ctx => ({ ...system(when), db });

describe('TBL-009 delivery after a crash', () => {
  let hour = 8;
  afterEach(() => vi.restoreAllMocks());
  /** Pay for a visit at the desk. Earlier events are delivered first, so only those of the payment wait. */
  async function paid() {
    const v = await doneVisit(w, at(8, `${String(++hour).padStart(2, '0')}:00`), cut());
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await drain();
    await payCash(w, d.id);
    const event = async () =>
      (await sql("SELECT id, state, attempts, due_at, lease_until, last_error, done_at FROM outbox WHERE topic = 'invoice.paid' AND payload LIKE ?", `%${v.id}%`))[0];
    const receipts = () => sql("SELECT id FROM notifications WHERE visit_id = ? AND kind = 'receipt_ready'", v.id);
    expect(await event()).toMatchObject({ state: 'pending', attempts: 0 });
    return { ...v, event, receipts };
  }

  it('leaves one recoverable event after a crash and delivers it once when the lease has ended (TBL-009)', async () => {
    const v = await paid();
    const t = now();
    await expect(dispatch(worker(t, new Crashed(env.DB)), 50)).rejects.toThrow('worker gone');
    const held = await v.event();
    expect(held).toMatchObject({ state: 'leased', attempts: 1, done_at: null });
    expect(await v.receipts()).toHaveLength(0);
    // Another worker leaves it alone while the lease runs.
    expect(await dispatch(worker(held.lease_until), 50)).toBe(0);
    expect(await v.event()).toEqual(held);
    // Two workers arrive together afterwards. Only one of them takes it.
    const taken = await Promise.all([dispatch(worker(held.lease_until + 1), 50), dispatch(worker(held.lease_until + 1), 50)]);
    expect(Math.min(...taken)).toBe(0);
    expect(Math.max(...taken)).toBeGreaterThan(0);
    expect(await v.event()).toMatchObject({ id: held.id, state: 'sent', attempts: 2, last_error: null });
    expect(await v.receipts()).toHaveLength(1);
    expect(await dispatch(worker(held.lease_until + 86_400), 50)).toBe(0);
    expect(await v.receipts()).toHaveLength(1);
    expect(await eventsOf(v.id, 'invoice.paid')).toHaveLength(1);
  });

  it('sends one receipt when a stalled worker delivers the same event a second time (TBL-009)', async () => {
    const v = await paid();
    const t = now();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const slow = new Stalled(env.DB);
    const first = dispatch(worker(t, slow), 50);
    await slow.waiting;
    await drain(t + 121);
    const done = await v.event();
    expect(done).toMatchObject({ state: 'sent', attempts: 2 });
    const receipt = await v.receipts();
    expect(receipt).toHaveLength(1);
    slow.release();
    expect(await first).toBeGreaterThan(0);
    expect(await v.receipts()).toEqual(receipt);
    expect(await v.event()).toEqual(done);
    expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ event: 'event_retry', eventId: done.id, reason: 'precondition_failed' }),
    );
  });

  it('stops retrying at the limit, keeps the dead event and records no client details (TBL-009)', async () => {
    const v = await paid();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      const { due_at } = await v.event();
      await dispatch(worker(Math.max(due_at, now()), new Refusing(env.DB)), 50);
      const e = await v.event();
      expect([e.state, e.attempts]).toEqual([n < MAX_ATTEMPTS ? 'pending' : 'dead', n]);
      if (n < MAX_ATTEMPTS) expect(e.due_at).toBeGreaterThan(due_at);
    }
    const dead = await v.event();
    expect(dead).toMatchObject({ last_error: 'Error' });
    expect(dead.done_at).not.toBeNull();
    // A healthy worker does not pick it up again by itself.
    await drain(dead.done_at + 86_400);
    expect(await v.event()).toEqual(dead);
    expect(await v.receipts()).toHaveLength(0);
    const lines = [...warn.mock.calls, ...error.mock.calls].map(([line]) => String(line)).filter((line) => line.includes(dead.id));
    expect(lines).toHaveLength(MAX_ATTEMPTS);
    expect(JSON.parse(lines.at(-1) ?? '')).toEqual({
      event: 'event_dead',
      eventId: dead.id,
      topic: 'invoice.paid',
      requestId: expect.any(String),
      attempts: MAX_ATTEMPTS,
      reason: 'Error',
    });
    expect(lines.join()).not.toMatch(/Dewi|\+62|reach/);
  });
});

describe('TBL-010 switches', () => {
  it('refuses new online holds while an existing visit goes through arrival, work and checkout (TBL-010)', async () => {
    const v = await booked(w, now(), cut());
    const c = await guest();
    const ask = { branchId: w.branch, selections: cut(), date: day(1) };
    const q = ok(await c.ask('/v1/availability', ask));
    const hold = (offerId: string) => c.post('/v1/holds', { branchId: w.branch, quoteId: q.quote.id, offerId });
    const [{ n }] = await sql('SELECT COUNT(*) AS n FROM visits');

    await feature(w, 'online_booking', false);
    const late = await hold(q.slots[0].offerId);
    expect([late.status, late.body.code]).toEqual([409, 'online_booking_off']);
    const fresh = await bookOnline(w, await guest(), at(1, '10:00'), cut());
    expect([fresh.status, fresh.body.code]).toEqual([409, 'online_booking_off']);
    expect(await sql('SELECT COUNT(*) AS n FROM visits')).toEqual([{ n }]);

    await begin(w, w.rani, v);
    await finish(w.rani, v);
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    await payCash(w, d.id);
    expect(await sale(w, d.id)).toMatchObject({ state: 'settled', totals: { total: 180_000, due: 0 } });
    expect(await sql('SELECT state FROM visits WHERE id = ?', v.id)).toEqual([{ state: 'completed' }]);

    // The same offer is good again once the switch is back on, so nothing else refused it.
    await feature(w, 'online_booking', true);
    const again = await hold(q.slots[0].offerId);
    expect(again.status).toBe(201);
    ok(await c.post(`/v1/holds/${again.body.holdId}/release`));
  });

  it('takes no new walk-ins while the guest already in line can still be seated (TBL-010)', async () => {
    await nextDay();
    const add = (name: string) => w.desk.post(url(w, 'queue'), { name, selections: cut() });
    const walkIn = () => bookDesk(w, at(0, '14:00'), cut(), { source: 'walk_in' });
    const waiting = ok(await add('Tari'));
    const board = async () => (await (await guest()).get('/v1/queue/kemang')).status;
    expect(await board()).toBe(200);

    await feature(w, 'walk_ins', false);
    const [ticket, visit] = [await add('Lina'), await walkIn()];
    expect([ticket.status, ticket.body.code, visit.status, visit.body.code]).toEqual([409, 'walk_ins_off', 409, 'walk_ins_off']);
    expect(await board()).toBe(404);
    const seated = ok(await w.desk.post(url(w, `queue/${waiting.id}/start`), { selections: cut(), termsExplained: true }));
    expect(await sql('SELECT state FROM visits WHERE id = ?', seated.visitId)).toEqual([{ state: 'arrived' }]);

    await feature(w, 'walk_ins', true);
    expect((await walkIn()).status).toBe(201);
  });

  it('sends no marketing message while marketing is off, even for a campaign approved before (TBL-010)', async () => {
    await nextDay();
    await feature(w, 'marketing');
    const client = await past(w, 30, { name: 'Setuju' });
    ok(await w.desk.post(url(w, `clients/${client.clientId}/marketing`), { granted: true, how: 'in_person' }));
    const segment = { seenWithin: null, notSeenFor: null, minVisits: 1, serviceId: null, tag: '' };
    const body = { kind: 'offer', name: 'Akhir tahun', messageId: 'Ada penawaran.', messageEn: 'An offer.', promotionId: null, segment, minGapDays: 1, sendAt: null };
    const create = async () => ok(await w.manager.post(url(w, 'campaigns'), body)).id as string;
    const approve = (id: string) => w.manager.post(url(w, `campaigns/${id}/approve`), { version: 1, seenAudience: 1 });
    const messages = (id: string) => sql('SELECT client_id, state, reason FROM outreach WHERE campaign_id = ?', id);
    const [approved, waiting] = [await create(), await create()];
    ok(await approve(approved));

    await feature(w, 'marketing', false);
    const refused = await approve(waiting);
    expect([refused.status, refused.body.code]).toEqual([422, 'marketing_off']);
    await tick();
    await tick();
    expect(await messages(approved)).toEqual([{ client_id: client.clientId, state: 'stopped', reason: 'marketing_off' }]);

    await feature(w, 'marketing');
    ok(await approve(waiting));
    await tick();
    await tick();
    expect(await messages(waiting)).toEqual([{ client_id: client.clientId, state: 'ready', reason: '' }]);
  });
});

describe('TBL-007 photos', () => {
  const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const JFIF = segment(0xe0, [...[...'JFIF\0'].map((c) => c.charCodeAt(0)), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const REST = [...segment(0xdb, Array(65).fill(1)), ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9];
  const PHOTO = btoa(String.fromCharCode(0xff, 0xd8, ...JFIF, ...REST));

  it('refuses finance the photo file and the list of a client whose bill they can open (TBL-007)', async () => {
    await nextDay();
    await clean();
    await feature(w, 'photos');
    const v = await booked(w, now(), cut());
    await begin(w, w.rani, v);
    ok(await v.client.post(`${v.own}/consents`, { purpose: 'private_photo', granted: true, document: 'private_photo:1' }));
    const photo = ok(await w.rani.post(`${v.care}/photos`, { kind: 'before', data: PHOTO }));
    const [{ client_id }] = await sql('SELECT client_id FROM visits WHERE id = ?', v.id);
    const paths = [url(w, `care/photos/${photo.id}/file`), url(w, `care/clients/${client_id}/photos`)];
    for (const path of paths) expect((await w.rani.get(path)).status).toBe(200);
    await finish(w.rani, v);
    const d = await draft(w, {}, v.id);
    await issue(w, d);
    expect((await w.finance.get(url(w, `sales/${d.id}`))).status).toBe(200);
    for (const path of paths) {
      const r = await w.finance.get(path);
      expect([r.status, r.body.code]).toEqual([403, 'forbidden']);
      expect(JSON.stringify(r.body)).not.toContain(photo.id);
    }
  });
});
