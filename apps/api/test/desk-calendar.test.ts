import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, bookOnline, day, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const path = (p: string) => `/v1/branches/${w.branch}${p}`;
/** Bring a visit close to now, whatever the clock says while the test runs. */
const inHours = (visitId: string, hours: number) => sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', now() + hours * 3600, now() + hours * 3600 + 3600, visitId);
const calendar = async (from: number, to: number) => (await w.desk.get(path(`/calendar?from=${from}&to=${to}`))).body;

describe('calendar operations (TBL-046)', () => {
  it('moving a visit into maintenance fails and the visit keeps its place', async () => {
    const a = (await bookDesk(w, at(3, '09:00'), [pick(w.service.cut, w.staff.rani)], { pins: [w.unit.chair1] })).body;
    await w.manager.post(path('/blocks'), { resourceId: w.unit.chair2, kind: 'maintenance', starts: at(3, '12:00'), ends: at(3, '15:00'), reason: 'New hydraulics' });
    const r = await w.desk.post(path(`/visits/${a.visitId}/move`), { start: at(3, '12:30'), version: 2, pins: [w.unit.chair2], reason: 'Asked for later' });
    expect([r.status, r.body.code]).toEqual([409, 'slot_unavailable']);
    // The database refuses it too, whatever the search said.
    await expect(
      sql(
        "INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) SELECT 'clm_m', branch_id, visit_id, item_id, ?, ?, ? FROM claims WHERE visit_id = ? LIMIT 1",
        w.unit.chair2,
        at(3, '12:30'),
        at(3, '13:00'),
        a.visitId,
      ),
    ).rejects.toThrow(/resource_blocked/);
    const seen = (await w.desk.get(path(`/visits/${a.visitId}`))).body;
    expect([seen.starts, seen.version, seen.units.some((u: any) => u.id === w.unit.chair1)]).toEqual([at(3, '09:00'), 2, true]);
  });

  it('offers free times for another practitioner and moves there with a reason', async () => {
    const a = (await bookDesk(w, at(4, '09:00'), [pick(w.service.cut, w.staff.rani)])).body;
    await bookDesk(w, at(4, '10:00'), [pick(w.service.cut, w.staff.mira)]);
    const free = (await w.desk.get(path(`/visits/${a.visitId}/alternatives?date=${day(4)}&staffIds=${w.staff.mira}`))).body.slots.map((s: any) => s.start);
    expect(free).toContain(at(4, '09:00'));
    expect(free).not.toContain(at(4, '10:00'));
    const move = { start: at(4, '09:00'), version: 2, staffIds: [w.staff.mira], reason: 'Rani is ill' };
    const k = key();
    expect((await w.desk.post(path(`/visits/${a.visitId}/move`), move, k)).status).toBe(200);
    expect((await w.desk.post(path(`/visits/${a.visitId}/move`), move, k)).headers.get('Idempotent-Replay')).toBe('true');
    const seen = (await w.desk.get(path(`/visits/${a.visitId}`))).body;
    expect(seen.items[0].staff).toBe('Mira');
    expect(seen.history.find((h: any) => h.kind === 'moved').detail.reason).toBe('Rani is ill');
  });

  it('a client whose practitioner is full moves to anyone who is free (TBL-037)', async () => {
    const c = await guest();
    const { visitId } = (await bookOnline(w, c, at(9, '09:00'), [pick(w.service.cut, w.staff.rani)])).body;
    await bookDesk(w, at(9, '11:00'), [pick(w.service.cut, w.staff.rani)]);
    const free = async (extra = '') => (await c.get(`/v1/visits/${visitId}/alternatives?date=${day(9)}${extra}`)).body.slots.map((s: any) => s.start);
    expect(await free()).not.toContain(at(9, '11:00'));
    const anyone = await free('&anyone=1');
    expect(anyone).toContain(at(9, '11:00'));
    // Its own time is no other time.
    expect(anyone).not.toContain(at(9, '09:00'));
    const before = (await c.get(`/v1/visits/${visitId}`)).body;
    expect(before.items[0]).toMatchObject({ staff: 'Rani', chosen: true });
    const move = (more: object) => c.post(`/v1/bookings/${visitId}/move`, { start: at(9, '11:00'), version: before.version, ...more });
    expect((await move({})).status).toBe(409);
    const moved = await move({ anyone: true });
    expect(moved.status).toBe(200);
    c.visitToken = moved.body.token;
    const after = (await c.get(`/v1/visits/${visitId}`)).body;
    expect(after).toMatchObject({ starts: at(9, '11:00'), total: before.total });
    expect(after.items[0]).toMatchObject({ staff: 'Mira', chosen: false });
  });

  it('a visit says which options it had and when it is due again, so it can be booked once more (TBL-036)', async () => {
    const chosen = [w.option.long ?? '', w.option.gloss ?? ''];
    const a = (await bookDesk(w, at(5, '09:00'), [pick(w.service.colour, w.staff.rani, chosen), pick(w.service.cut, w.staff.rani)])).body;
    const seen = (await w.desk.get(path(`/visits/${a.visitId}`))).body;
    expect(seen.items.map((i: any) => i.optionIds)).toEqual([chosen, []]);
    // Colour is due after 42 days and a haircut after 35, and the first of them counts.
    expect(seen.rebookDays).toBe(35);
    const c = await guest();
    c.visitToken = a.token;
    expect((await c.get(`/v1/visits/${a.visitId}`)).body.items[0].optionIds).toEqual(chosen);
  });

  it('returns lanes, opening hours, closures and downtime in one answer', async () => {
    await w.manager.post(path('/closures'), { dateFrom: day(6), dateTo: day(6), reasonId: 'Libur', reasonEn: 'Holiday' });
    const c = await calendar(at(3, '00:00'), at(7, '00:00'));
    expect(c.hours).toHaveLength(7);
    expect(c.closures).toEqual([{ dateFrom: day(6), dateTo: day(6), reasonId: 'Libur', reasonEn: 'Holiday' }]);
    expect(c.blocks[0].reason).toBe('New hydraulics');
    expect(c.lanes.map((l: any) => l.kind)).toEqual(['basin', 'chair', 'chair', 'person', 'person']);
    expect((await w.rani.get(path(`/calendar?from=${at(3, '00:00')}&to=${at(4, '00:00')}`))).status).toBe(403);
  });

  it('lists what can be booked here and who does it, for reception only', async () => {
    const r = (await w.desk.get(path('/desk/services'))).body;
    expect(r.services.map((x: any) => x.id)).toContain(w.service.cut);
    expect(r.categories.length).toBeGreaterThan(0);
    const does = (id: string) => r.people.filter((x: any) => x.services.includes(id)).map((x: any) => x.name);
    expect(does(w.service.cut)).toEqual(['Mira', 'Rani']);
    expect((await w.rani.get(path('/desk/services'))).status).toBe(403);
    expect((await w.desk.get(`/v1/branches/${w.other}/desk/services`)).status).toBeGreaterThanOrEqual(403);
  });
});

describe('cancellation and no-shows (TBL-037)', () => {
  it('shows the consequence first and refuses an amount that changed', async () => {
    const v = (await bookDesk(w, at(8, '09:00'), [pick(w.service.cut)])).body;
    await inHours(v.visitId, 3);
    const seen = (await w.desk.get(path(`/visits/${v.visitId}`))).body;
    // Inside the 24 hour window half of the price applies when the client cancels, and nothing when the salon does.
    expect([seen.outcomes.client.fee, seen.outcomes.salon.fee, seen.outcomes.no_show.fee]).toEqual([90_000, 0, 180_000]);
    const close = (body: object) => w.desk.post(path(`/visits/${v.visitId}/close`), { version: 2, ...body });
    expect((await close({ reason: 'client', acceptFee: 0 })).body).toMatchObject({ code: 'fee_changed', details: { fee: 90_000 } });
    expect((await close({ reason: 'no_show', acceptFee: 180_000 })).body.code).toBe('grace_period');
    expect((await close({ reason: 'client', exempt: true, acceptFee: 0 })).status).toBe(403);
    expect((await close({ reason: 'client', acceptFee: 90_000 })).body).toMatchObject({ state: 'cancelled', fee: 90_000 });
  });

  it('uses the inclusive cutoff', async () => {
    const v = (await bookDesk(w, at(9, '09:00'), [pick(w.service.cut)])).body;
    const fee = async (minutesBefore: number) => {
      await sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', now() + minutesBefore * 60 + 2, now() + minutesBefore * 60 + 3602, v.visitId);
      return (await w.desk.get(path(`/visits/${v.visitId}`))).body.outcomes.client.fee;
    };
    expect([await fee(1440), await fee(1439)]).toEqual([0, 90_000]);
  });

  it('a duplicate cancellation never returns a deposit twice', async () => {
    const v = (await bookDesk(w, at(10, '09:00'), [pick(w.service.cut)])).body;
    await sql("INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_a', ?, 'verified', 50000, 'x')", v.visitId);
    const close = () => w.desk.post(path(`/visits/${v.visitId}/close`), { version: 2, reason: 'client', acceptFee: 0 });
    const all = await Promise.all([close(), close(), close()]);
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await sql("SELECT kind, amount FROM deposit_events WHERE visit_id = ? AND kind <> 'verified'", v.visitId)).toEqual([{ kind: 'released', amount: 50_000 }]);
  });

  it('keeps a late deposit apart until someone reviews it', async () => {
    const v = (await bookDesk(w, at(8, '13:00'), [pick(w.service.cut)])).body;
    await inHours(v.visitId, 4);
    await sql("INSERT INTO deposit_events (id, visit_id, kind, amount, actor) VALUES ('dep_b', ?, 'verified', 120000, 'x')", v.visitId);
    await w.desk.post(path(`/visits/${v.visitId}/close`), { version: 2, reason: 'client', acceptFee: 90_000 });
    expect(await sql("SELECT kind, amount FROM deposit_events WHERE visit_id = ? AND kind <> 'verified' ORDER BY kind", v.visitId)).toEqual([
      { kind: 'released', amount: 30_000 },
      { kind: 'withheld', amount: 90_000 },
    ]);
  });
});

describe('arrival (TBL-047)', () => {
  it('checks in early without touching anyone else, and twice without harm', async () => {
    // Two visits today on two chairs, whatever the time of day the test runs.
    const make = async (n: number, chair: string, staff: string) => {
      const v = (await bookDesk(w, at(11 + n, '09:00'), [pick(w.service.cut, staff)], { pins: [chair] })).body;
      return v.visitId as string;
    };
    const first = await make(0, w.unit.chair1, w.staff.rani);
    const second = await make(1, w.unit.chair1, w.staff.rani);
    const day0 = at(0, '00:00');
    const shift = (id: string, start: number) => sql('UPDATE visits SET starts = ?, ends = ? WHERE id = ?', start, start + 3600, id);
    await shift(first, Math.max(day0, now() - 1800));
    await shift(second, Math.min(day0 + 86_399, now() + 7200));
    const before = await sql('SELECT * FROM claims ORDER BY id');
    const arrive = (id: string) => w.desk.post(path(`/visits/${id}/arrive`), { verified: 'code' });
    const both = await Promise.all([arrive(second), arrive(second)]);
    expect(both.some((r) => r.status === 200)).toBe(true);
    const again = await arrive(second);
    expect([again.status, again.body.state]).toEqual([200, 'arrived']);
    expect(await sql('SELECT * FROM claims ORDER BY id')).toEqual(before);
    expect((await sql("SELECT COUNT(*) AS n FROM visit_events WHERE visit_id = ? AND kind = 'arrived'", second))[0].n).toBe(1);
    expect((await sql('SELECT state FROM visits WHERE id = ?', first))[0].state).toBe('confirmed');
    const list = (await w.desk.get(path('/arrivals'))).body.visits;
    expect(list.find((v: any) => v.id === second).state).toBe('arrived');
  });

  it('finds a visit by its code and says whether forms are ready, without the answers', async () => {
    const v = (await bookDesk(w, at(14, '09:00'), [pick(w.service.cut)])).body;
    const found = (await w.desk.ask(path('/desk/find'), { q: v.code.toLowerCase() })).body.visits;
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(v.visitId);
    const readiness = async () => (await w.desk.get(path(`/visits/${v.visitId}`))).body.readiness;
    expect(await readiness()).toBe('none');
    await sql(
      "INSERT INTO form_templates (id, key, number, title_id, title_en, questions, state, created_by) VALUES ('frm_1', 'scalp', 1, 'Kulit kepala', 'Scalp', '[]', 'published', 'x')",
    );
    await sql("INSERT INTO service_requirements (service_id, form_key) VALUES (?, 'scalp')", w.service.cut);
    expect(await readiness()).toBe('missing');
    await sql(
      "INSERT INTO intakes (id, client_id, visit_id, branch_id, template_id, answers, submitted_by) SELECT 'int_1', client_id, id, branch_id, 'frm_1', '{\"q\":\"secret allergy\"}', 'x' FROM visits WHERE id = ?",
      v.visitId,
    );
    expect(await readiness()).toBe('review');
    await sql("UPDATE intakes SET review = 'reviewed', reviewed_by = 'x', reviewed_at = unixepoch() WHERE id = 'int_1'");
    expect(await readiness()).toBe('ready');
    expect(JSON.stringify((await w.desk.get(path(`/visits/${v.visitId}`))).body)).not.toContain('secret allergy');
    await sql("DELETE FROM service_requirements WHERE form_key = 'scalp'");
  });
});

describe('finding clients', () => {
  it('finds names of this outlet and full numbers in any notation', async () => {
    const other = await member('ubuddesk', [{ role: 'reception', branchId: w.other }]);
    await bookDesk(w, at(15, '09:00'), [pick(w.service.cut)], { contact: { name: 'Kartika Dewanti', phone: '0857-1234-5678', email: '', preference: 'whatsapp' } });
    const find = async (who: typeof w.desk, branch: string, q: string) => (await who.ask(`/v1/branches/${branch}/desk/find`, { q })).body.clients?.map((c: any) => c.name);
    expect(await find(w.desk, w.branch, 'kartika')).toEqual(['Kartika Dewanti']);
    expect(await find(w.desk, w.branch, 'dewanti')).toEqual(['Kartika Dewanti']);
    expect(await find(w.desk, w.branch, '+62 857 1234 5678')).toEqual(['Kartika Dewanti']);
    expect(await find(other, w.other, 'kartika')).toEqual([]);
    expect((await other.ask(path('/desk/find'), { q: 'kartika' })).status).toBe(403);
    expect((await w.finance.ask(path('/desk/find'), { q: 'kartika' })).status).toBe(403);
  });
  it('says what a client has booked here and had last time, to nobody else', async () => {
    const id = (await sql("SELECT id FROM clients WHERE name = 'Kartika Dewanti'"))[0].id as string;
    const seen = async () => (await w.desk.get(path(`/desk/clients/${id}/visits`))).body;
    const [first] = (await seen()).next;
    expect(await seen()).toMatchObject({
      locale: 'id',
      next: [{ starts: at(15, '09:00'), items: [{ serviceId: w.service.cut, title: { en: 'Haircut' }, optionIds: [] }] }],
      last: null,
    });
    const second = (await bookDesk(w, at(17, '09:00'), [pick(w.service.colour, w.staff.rani), pick(w.service.cut, w.staff.rani)], { clientId: id, contact: null })).body;
    for (const state of ['arrived', 'in_service', 'completed']) await sql('UPDATE visits SET state = ? WHERE id = ?', state, first.id);
    const both = await seen();
    expect(both.last.id).toBe(first.id);
    expect(both.next.map((v: any) => v.id)).toEqual([second.visitId]);
    expect(both.next[0].items.map((i: any) => [i.serviceId, i.staffId, i.staff])).toEqual([
      [w.service.colour, w.staff.rani, 'Rani'],
      [w.service.cut, w.staff.rani, 'Rani'],
    ]);
    // A cancelled visit is neither.
    await sql("UPDATE visits SET state = 'cancelled' WHERE id = ?", second.visitId);
    expect((await seen()).next).toEqual([]);
    const other = await member('ubudlook', [{ role: 'reception', branchId: w.other }]);
    expect((await other.get(path(`/desk/clients/${id}/visits`))).status).toBe(403);
    expect((await other.get(`/v1/branches/${w.other}/desk/clients/${id}/visits`)).status).toBe(404);
    expect((await w.finance.get(path(`/desk/clients/${id}/visits`))).status).toBe(403);
  });
  it('shares a private link and can stop the earlier ones', async () => {
    const c = await guest();
    const b = (await bookOnline(w, c, at(16, '09:00'), [pick(w.service.cut)])).body;
    const made = await w.desk.post(path(`/visits/${b.visitId}/link`), { replace: true });
    expect(made.status).toBe(201);
    expect((await c.get('/v1/visit-link')).body.code).toBe('link_invalid');
    c.visitToken = made.body.token;
    expect((await c.get('/v1/visit-link')).body.code).toBe(b.code);
  });
});
