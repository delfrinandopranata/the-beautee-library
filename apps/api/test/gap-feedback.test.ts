import { beforeAll, describe, expect, it } from 'vitest';
import { type Booked, begin, booked, finish, nextDay, openDay } from './care-helpers.ts';
import { account, eventsOf } from './desk-helpers.ts';
import { at, bookDesk, type Client, contact, guest, member, now, pick, sql, type World, world } from './helpers.ts';
import { clientOf, drain, ok, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const LATER = 2 * 3600;
/** A visit worked from arrival to the last stage, which is what announces that it is complete. */
async function done(extra: object = {}): Promise<Booked> {
  await nextDay();
  const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)], extra);
  await begin(w, w.rani, v);
  await finish(w.rani, v);
  await drain();
  return v;
}
const asked = (id: string) => sql("SELECT audience, client_id, params FROM notifications WHERE visit_id = ? AND kind = 'visit_feedback'", id);
const outcome = async (id: string) => (await eventsOf(id, 'visit.feedback')).map((e) => [e.state, e.last_error]);
const waiting = async (id: string, c: Client = w.desk) => ok(await c.get(url(w, 'handoffs'))).items.find((i: any) => i.visitId === id && i.kind === 'visit_feedback');
const review = (v: Booked, rating = 5) => v.client.post(`/v1/visits/${v.id}/review`, { rating, body: 'Rapi', publish: false, displayName: '' });

describe('asking for feedback after a visit (TBL-085)', () => {
  it('asks a guest once through the desk, two hours after the visit, with a link that opens the review form', async () => {
    const v = await done();
    expect(await asked(v.id)).toEqual([]);
    await drain(now() + LATER - 60);
    expect(await asked(v.id)).toEqual([]);
    await drain(now() + LATER + 1);
    expect(await asked(v.id)).toEqual([{ audience: 'desk', client_id: await clientOf(v.id), params: '{}' }]);
    // The same completion delivered again asks nothing more.
    await sql("UPDATE outbox SET state = 'pending', due_at = 0, attempts = 0 WHERE topic = 'visit.feedback' AND payload LIKE ?", `%${v.id}%`);
    await drain(now() + LATER + 2);
    expect(await asked(v.id)).toHaveLength(1);

    // A visit that is still to come is told first. Asking how it was can wait.
    ok(await bookDesk(w, at(12, '10:00'), [pick(w.service.cut, w.staff.rani)], { contact: contact('Nanti') }));
    await drain(now() + LATER + 3);
    const kinds = ok(await w.desk.get(url(w, 'handoffs'))).items.map((i: any) => i.kind);
    expect(kinds).toContain('visit_confirmed');
    expect(kinds.lastIndexOf('visit_confirmed')).toBeLessThan(kinds.indexOf('visit_feedback'));

    const item = await waiting(v.id);
    const text = ok(await w.desk.post(url(w, `handoffs/${item.id}/compose`)));
    expect(text.link).toMatch(/^\/visit\?review#[\w-]{43}$/);
    const c = await guest();
    c.visitToken = text.link.split('#')[1];
    expect(ok(await c.get(`/v1/visits/${v.id}/review`))).toMatchObject({ canReview: true, review: null });
    ok(await w.desk.post(url(w, `handoffs/${item.id}/done`), { sent: true }));
    expect(await waiting(v.id)).toBeUndefined();
    const other = await member('ubudf', [{ role: 'reception', branchId: w.other }]);
    expect((await other.post(url(w, `handoffs/${item.id}/compose`))).status).toBe(403);
  });

  it('asks a client with an account in the app only, without marketing consent', async () => {
    const me = await account('Kirana');
    const v = await done({ clientId: me.clientId, contact: undefined });
    await drain(now() + LATER + 1);
    expect((await asked(v.id)).map((n) => n.audience)).toEqual(['client']);
    expect(await sql("SELECT COUNT(*) AS n FROM consents WHERE client_id = ? AND purpose = 'marketing' AND granted = 1", me.clientId)).toEqual([{ n: 0 }]);
    const mine = ok(await me.get('/v1/me/notices')).items.filter((n: any) => n.kind === 'visit_feedback');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ visitId: v.id, unread: true });
    expect(await waiting(v.id)).toBeUndefined();
  });

  it('does not ask after a review, with an open complaint, or when the client wants no messages', async () => {
    const written = await done();
    ok(await review(written));
    await drain(now() + LATER + 1);
    expect([await asked(written.id), await outcome(written.id)]).toEqual([[], [['suppressed', 'review_written']]]);

    const unhappy = await done();
    ok(await w.desk.post(url(w, 'cases'), { visitCode: unhappy.code, summary: 'Tidak rata' }));
    await drain(now() + LATER + 1);
    expect([await asked(unhappy.id), await outcome(unhappy.id)]).toEqual([[], [['suppressed', 'open_complaint']]]);

    // The visit that puts it right belongs to the same complaint until that is resolved.
    const redo = await done();
    await sql("UPDATE visits SET corrective_of = ?, source = 'corrective' WHERE id = ?", unhappy.id, redo.id);
    await drain(now() + LATER + 1);
    expect([await asked(redo.id), await outcome(redo.id)]).toEqual([[], [['suppressed', 'open_complaint']]]);

    const quiet = await done({ contact: { ...contact('Diam'), preference: 'none' } });
    await drain(now() + LATER + 1);
    expect([await asked(quiet.id), await outcome(quiet.id)]).toEqual([[], [['suppressed', 'client_declined']]]);

    // The preference counts at the moment of asking, not when the visit ended.
    const changed = await done();
    const clientId = await clientOf(changed.id);
    const { version } = ok(await w.desk.get(url(w, `clients/${clientId}`)));
    ok(await w.desk.put(url(w, `clients/${clientId}`), { ...contact('Dewi'), preference: 'none', locale: 'id', version }));
    await drain(now() + LATER + 1);
    expect([await asked(changed.id), await outcome(changed.id)]).toEqual([[], [['suppressed', 'client_declined']]]);
  });

  it('takes the request off the desk list once the client reviewed or complained', async () => {
    for (const change of [(v: Booked) => review(v), (v: Booked) => w.desk.post(url(w, 'cases'), { visitCode: v.code, summary: 'Tidak rata' })]) {
      const v = await done();
      await drain(now() + LATER + 1);
      const item = await waiting(v.id);
      expect(item).toBeTruthy();
      ok(await change(v));
      expect(await waiting(v.id)).toBeUndefined();
      expect((await w.desk.post(url(w, `handoffs/${item.id}/compose`))).body.code).toBe('message_outdated');
    }
  });
});
