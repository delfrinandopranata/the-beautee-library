import { beforeAll, describe, expect, it } from 'vitest';
import { resetToken } from '../src/modules/accounts.ts';
import { account, drain, eventsOf, noticesOf, PROOF } from './desk-helpers.ts';
import { at, bookDesk, bookOnline, contact, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const cut = () => [pick(w.service.cut)];
const clientOf = async (visitId: string) => (await sql('SELECT client_id AS id FROM visits WHERE id = ?', visitId))[0].id as string;
const visits = async (c: { get(p: string): Promise<any> }) => (await c.get('/v1/me/visits')).body;

describe('client account (TBL-042)', () => {
  it('a matching name or phone number claims nothing', async () => {
    const g = await guest();
    const v = (await bookOnline(w, g, at(3, '09:00'), cut())).body;
    const { name, phone } = contact();
    const same = await account('Kembar', { name, phone });
    expect((await visits(same)).upcoming).toEqual([]);
    expect((await same.get(`/v1/visits/${v.visitId}`)).status).toBe(404);
    // The booking code read out at the desk is no proof either.
    expect((await same.post('/v1/me/visits/link', { code: `${v.code}AA` })).body.code).toBe('code_invalid');
    expect((await visits(same)).upcoming).toEqual([]);
  });

  it('the private link proves control and moves just that visit', async () => {
    const g = await guest();
    const v = (await bookOnline(w, g, at(4, '09:00'), cut())).body;
    const me = await account('Sari');
    expect((await g.post(`/v1/bookings/${v.visitId}/found`, { by: 'friend' })).status).toBe(200);
    const k = key();
    expect((await me.post('/v1/me/visits/link', { token: v.token }, k)).body).toEqual({ linked: 1 });
    // What the guest said about how they found the salon goes along.
    expect((await sql('SELECT c.found_by FROM clients c JOIN visits v ON v.client_id = c.id WHERE v.id = ?', v.visitId))[0].found_by).toBe('friend');
    expect((await me.post('/v1/me/visits/link', { token: v.token }, k)).body).toEqual({ linked: 1 });
    expect((await visits(me)).upcoming.map((x: any) => x.code)).toEqual([v.code]);
    expect((await visits(me)).upcoming[0].items[0]).toMatchObject({ serviceId: w.service.cut, title: { en: 'Haircut' } });
    // Someone who gets hold of the link later cannot take the visit away from its account.
    const thief = await account('Lain');
    expect((await thief.post('/v1/me/visits/link', { token: v.token })).body.code).toBe('visit_has_account');
    expect((await thief.post('/v1/me/visits/link', { token: 'x'.repeat(43) })).body.code).toBe('link_invalid');
  });

  it('a one-time code from the desk adds the whole history once', async () => {
    const a = (await bookDesk(w, at(5, '09:00'), cut(), { contact: contact('Tari') })).body;
    const clientId = await clientOf(a.visitId);
    const b = (await bookDesk(w, at(6, '09:00'), cut(), { clientId, contact: null })).body;
    const path = `/v1/branches/${w.branch}/clients/${clientId}/link-code`;
    expect((await w.desk.post(path, {})).status).toBe(422);
    expect((await w.rani.post(path, { verified: true })).status).toBe(403);
    const { code } = (await w.desk.post(path, { verified: true })).body;
    const me = await account('Tari');
    expect((await me.post('/v1/me/visits/link', { code: ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} ` })).body).toEqual({ linked: 2 });
    expect((await visits(me)).upcoming.map((x: any) => x.id)).toEqual([a.visitId, b.visitId]);
    const other = await account('Kedua');
    expect((await other.post('/v1/me/visits/link', { code })).body.code).toBe('code_invalid');
    const outsider = await member('ubuda', [{ role: 'reception', branchId: w.other }]);
    expect((await outsider.post(`/v1/branches/${w.other}/clients/${clientId}/link-code`, { verified: true })).status).toBe(404);
  });

  it('someone without a phone number starts with news in the account only', async () => {
    const c = await account('Tanpanomor', { phone: '' });
    expect((await c.get('/v1/me/profile')).body.contact).toBe('inbox');
  });

  it('changes the profile with consent history and refuses stale edits', async () => {
    const me = await account('Vina');
    const p = (await me.get('/v1/me/profile')).body;
    const body = { name: 'Vina M', phone: '+62 812 3333 4444', locale: 'en', contact: 'inbox', marketing: true, version: p.version };
    expect((await me.put('/v1/me/profile', body)).body).toEqual({ version: 2 });
    expect((await me.put('/v1/me/profile', body)).body.code).toBe('stale_version');
    expect((await me.put('/v1/me/profile', { ...body, version: 2, marketing: false })).status).toBe(200);
    expect(await sql("SELECT granted FROM consents WHERE client_id = ? AND purpose = 'marketing' ORDER BY rowid", me.clientId)).toEqual([{ granted: 1 }, { granted: 0 }]);
  });

  it('resets a forgotten password with a desk code and signs every device out', async () => {
    const me = await account('Yuni');
    const path = `/v1/branches/${w.branch}/clients/${me.clientId}/reset-code`;
    expect((await w.finance.post(path, { verified: true })).status).toBe(403);
    const { code } = (await w.desk.post(path, { verified: true })).body;
    const g = await guest();
    const fresh = 'n'.repeat(43);
    const reset = async (c: string) => g.post('/v1/auth/reset', { token: await resetToken('Yuni@client.test', c), proof: fresh });
    expect((await reset('AAAAAAAA')).body.code).toBe('invite_expired');
    expect((await reset(code)).status).toBe(200);
    expect((await reset(code)).body.code).toBe('invite_expired');
    expect((await me.get('/v1/me/profile')).status).toBe(401);
    const login = (proof: string) => g.post('/v1/auth/login', { kind: 'client', handle: 'yuni@client.test', proof });
    expect([(await login(PROOF)).status, (await login(fresh)).status]).toEqual([401, 200]);
  });

  it('changes a password only with the current one, and keeps this device', async () => {
    const me = await account('Zahra');
    const second = await guest();
    await second.post('/v1/auth/login', { kind: 'client', handle: 'zahra@client.test', proof: PROOF });
    await second.open();
    expect((await me.post('/v1/me/password', { current: 'w'.repeat(43), proof: 'n'.repeat(43) })).body.code).toBe('wrong_password');
    expect((await me.post('/v1/me/password', { current: PROOF, proof: 'n'.repeat(43) })).status).toBe(200);
    expect([(await me.get('/v1/me/profile')).status, (await second.get('/v1/me/profile')).status]).toEqual([200, 401]);
  });
});

describe('self-service changes (TBL-043)', () => {
  it('a used link cannot edit another visit, and the change shows the new date', async () => {
    const [a, b] = [await guest(), await guest()];
    const mine = (await bookOnline(w, a, at(8, '09:00'), cut())).body;
    const theirs = (await bookOnline(w, b, at(8, '12:00'), cut())).body;
    expect((await a.post(`/v1/bookings/${theirs.visitId}/move`, { start: at(8, '15:00'), version: 2 })).status).toBe(404);
    expect((await a.post(`/v1/bookings/${theirs.visitId}/cancel`, { version: 2, acceptFee: 0 })).status).toBe(404);
    const old = a.visitToken;
    const moved = (await a.post(`/v1/bookings/${mine.visitId}/move`, { start: at(8, '15:00'), version: 2 })).body;
    expect((await a.post(`/v1/bookings/${mine.visitId}/move`, { start: at(8, '16:00'), version: 3 })).status).toBe(404);
    a.visitToken = moved.token;
    expect((await a.get('/v1/visit-link')).body).toMatchObject({ starts: at(8, '15:00'), cancellation: { fee: 0, refundable: 0 }, canChange: true });
    expect(old).not.toBe(moved.token);
  });
});

describe('reminders and calendar (TBL-044)', () => {
  it('moving a visit replaces its reminders, and a moved or cancelled visit is never announced', async () => {
    const me = await account('Intan');
    const v = (await bookOnline(w, me, at(10, '09:00'), cut())).body;
    await drain();
    expect((await eventsOf(v.visitId, 'visit.reminder')).map((e) => [e.state, e.due_at])).toEqual([
      ['pending', at(9, '09:00')],
      ['pending', at(10, '07:00')],
    ]);
    const moved = (await me.post(`/v1/bookings/${v.visitId}/move`, { start: at(12, '10:00'), version: 2 })).body;
    expect(moved.version).toBe(3);
    // Even before the change is processed, an old reminder that comes due is held back.
    await sql("UPDATE outbox SET due_at = unixepoch() - 500 WHERE topic = 'visit.reminder' AND payload LIKE ? AND due_at = ?", `%${v.visitId}%`, at(9, '09:00'));
    await drain();
    const all = await eventsOf(v.visitId, 'visit.reminder');
    expect(all.filter((e) => e.state === 'pending').map((e) => e.due_at)).toEqual([at(11, '10:00'), at(12, '08:00')]);
    expect(
      all
        .filter((e) => e.state !== 'pending')
        .map((e) => e.state)
        .sort(),
    ).toEqual(['superseded', 'suppressed']);
    expect((await noticesOf(v.visitId)).filter((n) => n.audience === 'client').map((n) => n.kind)).toEqual(['visit_confirmed', 'visit_moved']);
    // The reminder arrives once, in the inbox and on the desk's list.
    await sql("UPDATE outbox SET due_at = unixepoch() WHERE topic = 'visit.reminder' AND payload LIKE ? AND due_at = ?", `%${v.visitId}%`, at(11, '10:00'));
    await drain();
    await drain();
    expect(
      (await noticesOf(v.visitId))
        .filter((n) => n.kind === 'reminder_day')
        .map((n) => n.audience)
        .sort(),
    ).toEqual(['client', 'desk']);
    const waiting = async () => (await w.desk.get(`/v1/branches/${w.branch}/handoffs`)).body.items.filter((h: any) => h.visitId === v.visitId);
    const [item] = await waiting();
    expect(item.kind).toBe('reminder_day');
    // The client cancels before the desk gets to it: the message disappears and cannot be composed.
    await me.post(`/v1/bookings/${v.visitId}/cancel`, { version: 3, acceptFee: 0 });
    expect(await waiting()).toEqual([]);
    expect((await w.desk.post(`/v1/branches/${w.branch}/handoffs/${item.id}/compose`)).body.code).toBe('message_outdated');
    await drain();
    expect((await eventsOf(v.visitId, 'visit.reminder')).filter((e) => e.state === 'pending')).toEqual([]);
  });

  it('respects a client who wants no messages, read when the reminder is due', async () => {
    const me = await account('Joko');
    const v = (await bookOnline(w, me, at(13, '09:00'), cut())).body;
    await drain();
    await me.put('/v1/me/profile', { name: 'Joko', phone: '', locale: 'id', contact: 'none', marketing: false, version: 1 });
    await sql("UPDATE outbox SET due_at = unixepoch() WHERE topic = 'visit.reminder' AND payload LIKE ?", `%${v.visitId}%`);
    await drain();
    expect((await eventsOf(v.visitId, 'visit.reminder')).map((e) => [e.state, e.last_error])).toEqual([
      ['suppressed', 'client_declined'],
      ['suppressed', 'client_declined'],
    ]);
    expect((await noticesOf(v.visitId)).filter((n) => n.audience !== 'staff').map((n) => n.kind)).toEqual(['visit_confirmed']);
  });

  it('desk bookings leave a message to pass on, once, and never to another outlet', async () => {
    const v = (await bookDesk(w, at(14, '09:00'), cut(), { contact: contact('Lina'), locale: 'en' })).body;
    await drain();
    const base = `/v1/branches/${w.branch}/handoffs`;
    const item = (await w.desk.get(base)).body.items.find((h: any) => h.visitId === v.visitId);
    expect(item).toMatchObject({ kind: 'visit_confirmed', client: 'Lina', contact: 'whatsapp' });
    const text = (await w.desk.post(`${base}/${item.id}/compose`)).body;
    expect(text).toMatchObject({ name: 'Lina', phone: contact().phone, locale: 'en' });
    const c = await guest();
    c.visitToken = text.link.split('#')[1];
    expect((await c.get('/v1/visit-link')).body.code).toBe(v.code);
    const before = (await w.desk.get(`${base}/count`)).body.waiting;
    expect((await w.desk.post(`${base}/${item.id}/done`, { sent: true })).status).toBe(200);
    expect((await w.desk.post(`${base}/${item.id}/done`, { sent: true })).status).toBe(200);
    expect((await w.desk.get(`${base}/count`)).body.waiting).toBe(before - 1);
    const outsider = await member('ubudh', [{ role: 'reception', branchId: w.other }]);
    expect((await outsider.post(`/v1/branches/${w.other}/handoffs/${item.id}/compose`)).status).toBe(404);
    expect((await w.rani.get(base)).status).toBe(403);
    // Stored notices hold no names or numbers.
    expect(JSON.stringify(await sql('SELECT params FROM notifications'))).not.toMatch(/Lina|812 ?0000/);
  });

  it('tells the booked practitioner, who can mark notices as read', async () => {
    const v = (await bookDesk(w, at(15, '09:00'), [pick(w.service.cut, w.staff.rani)])).body;
    await drain();
    const box = (await w.rani.get('/v1/me/notices')).body;
    expect(box.items[0]).toMatchObject({ kind: 'team_visit_new', visitId: v.visitId, code: v.code, client: 'Dewi', unread: true });
    expect((await w.mira.get('/v1/me/notices')).body.items.some((n: any) => n.visitId === v.visitId)).toBe(false);
    await w.rani.post('/v1/me/notices/read', { upTo: box.items[0].id });
    expect((await w.rani.get('/v1/me/notices')).body.unread).toBe(0);
  });

  it('the calendar file keeps its identifier, raises its sequence and leaves out private notes', async () => {
    const c = await guest();
    const v = (await bookOnline(w, c, at(16, '09:00'), cut())).body;
    await sql("UPDATE visits SET request_note = 'secret allergy' WHERE id = ?", v.visitId);
    const file = async () => (await c.get(`/v1/visits/${v.visitId}/calendar`)).body.ics as string;
    const first = await file();
    expect(first).toContain('DTSTART;TZID=Asia/Jakarta:');
    expect(first).toMatch(/DTSTART;TZID=Asia\/Jakarta:\d{8}T090000/);
    expect(first).toContain('TZOFFSETTO:+0700');
    expect(first).not.toMatch(/secret|Haircut|Potong|Rani|Mira|Sari/);
    expect(first.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    c.visitToken = (await c.post(`/v1/bookings/${v.visitId}/move`, { start: at(16, '13:00'), version: 2 })).body.token;
    const second = await file();
    const line = (t: string, name: string) => t.split('\r\n').find((l) => l.startsWith(name));
    expect(line(second, 'UID')).toBe(line(first, 'UID'));
    expect([line(first, 'SEQUENCE'), line(second, 'SEQUENCE')]).toEqual(['SEQUENCE:2', 'SEQUENCE:3']);
    expect(second).toMatch(/DTSTART;TZID=Asia\/Jakarta:\d{8}T130000/);
    await c.post(`/v1/bookings/${v.visitId}/cancel`, { version: 3, acceptFee: 0 });
    expect(await file()).toContain('STATUS:CANCELLED');
  });
});

describe('client preferences (TBL-048)', () => {
  it('the assigned practitioner sees them, reception a part, everyone else nothing', async () => {
    const me = await account('Maya');
    expect(
      (await me.put('/v1/me/preferences', { products: 'No perfume', communication: 'Indonesian only', accessibility: 'Wheelchair', quiet: 'yes', other: 'Tea, no sugar' })).status,
    ).toBe(200);
    expect((await me.put('/v1/me/preferences', { other: '' })).status).toBe(200);
    expect((await me.get('/v1/me/preferences')).body.values).toEqual({ products: 'No perfume', communication: 'Indonesian only', accessibility: 'Wheelchair', quiet: 'yes' });
    const v = (await bookOnline(w, me, at(17, '09:00'), [pick(w.service.cut, w.staff.rani)])).body;
    const path = `/v1/branches/${w.branch}/visits/${v.visitId}/preferences`;
    // Too early to need them.
    expect((await w.rani.get(path)).status).toBe(403);
    await sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', now() + 7200, now() + 10_800, v.visitId);
    expect((await w.rani.get(path)).body.values.products).toBe('No perfume');
    expect((await w.mira.get(path)).status).toBe(403);
    expect((await w.finance.get(path)).status).toBe(403);
    expect(Object.keys((await w.desk.get(path)).body.values).sort()).toEqual(['accessibility', 'communication', 'quiet']);
    expect((await w.desk.put(path, { products: 'x' })).status).toBe(403);
    expect((await w.desk.put(path, { accessibility: 'Needs a ramp' })).status).toBe(200);
    expect((await me.get('/v1/me/preferences')).body.values.accessibility).toBe('Needs a ramp');
    // Nothing leaks into lists, boards or messages.
    await drain();
    const calendar = await w.desk.get(`/v1/branches/${w.branch}/calendar?from=${now() - 86_400}&to=${now() + 86_400 * 3}`);
    const board = await (await guest()).get('/v1/queue/kemang');
    const handoffs = await w.desk.get(`/v1/branches/${w.branch}/handoffs`);
    for (const r of [calendar, board, handoffs]) expect(JSON.stringify(r.body)).not.toMatch(/perfume|ramp|Indonesian only/);
    expect(JSON.stringify(await sql("SELECT detail FROM audit WHERE action = 'preferences.update'"))).not.toMatch(/perfume|ramp/);
  });
});
