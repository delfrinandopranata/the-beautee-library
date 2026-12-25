import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, contact, day, guest, key, member, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const path = (p = '') => `/v1/branches/${w.branch}/series${p}`;
const cut = () => [pick(w.service.cut, w.staff.rani)];

describe('recurring appointments (TBL-039)', () => {
  let seriesId = '';
  it('shows a holiday on the third date before anything is saved', async () => {
    await w.manager.post(`/v1/branches/${w.branch}/closures`, { dateFrom: day(17), dateTo: day(17), reasonId: 'Libur nasional', reasonEn: 'National holiday' });
    // Beyond the online booking window too, because the desk plans further ahead.
    const p = (await w.desk.ask(path('/preview'), { selections: cut(), date: day(3), minute: 600, everyDays: 7, occurrences: 10 })).body;
    expect(p.occurrences).toHaveLength(10);
    expect(p.occurrences[2]).toMatchObject({ index: 2, date: day(17), problem: 'closed', reason: { en: 'National holiday' } });
    expect(p.occurrences.filter((o: any) => o.problem)).toHaveLength(1);
    expect(p.occurrences[1].start).toBe(at(10, '10:00'));
    expect((await sql('SELECT COUNT(*) AS n FROM visits'))[0].n).toBe(0);
  });

  it('refuses the whole series when an agreed date is gone, and books the agreed ones once', async () => {
    await bookDesk(w, at(10, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const body = (list: number[]) => ({
      selections: cut(),
      everyDays: 7,
      occurrences: list.map((i) => ({ index: i, start: at(3 + i * 7, '10:00') })),
      contact: contact('Ratna'),
      termsExplained: true,
    });
    const refused = await w.desk.post(path(), body([0, 1, 3]));
    expect(refused.body).toMatchObject({ code: 'series_conflict', details: { occurrences: [{ index: 1, problem: 'full' }] } });
    expect(refused.body.details.occurrences[0].others.length).toBeGreaterThan(0);
    expect((await sql('SELECT COUNT(*) AS n FROM visits'))[0].n).toBe(1);
    const k = key();
    const ok = await w.desk.post(path(), body([0, 3, 4, 5]), k);
    expect(ok.status).toBe(201);
    expect((await w.desk.post(path(), body([0, 3, 4, 5]), k)).body).toEqual(ok.body);
    seriesId = ok.body.seriesId;
    expect((await sql("SELECT series_index AS i FROM visits WHERE series_id = ? AND state = 'confirmed' ORDER BY 1", seriesId)).map((r) => r.i)).toEqual([0, 3, 4, 5]);
  });

  it('changing the future leaves the past and the finished visits as they were', async () => {
    const before = await sql('SELECT id, starts, version FROM visits WHERE series_id = ? ORDER BY series_index', seriesId);
    await sql("UPDATE visits SET state = 'arrived' WHERE id = ?", before[0].id);
    await sql("UPDATE visits SET state = 'in_service' WHERE id = ?", before[0].id);
    await sql("UPDATE visits SET state = 'completed', completed_at = unixepoch() WHERE id = ?", before[0].id);
    const finished = await sql('SELECT * FROM visits WHERE id = ?', before[0].id);
    const preview = (await w.desk.ask(path(`/${seriesId}/move-preview`), { from: 0, minute: 14 * 60, days: 1 })).body.occurrences;
    expect(preview.map((o: any) => [o.index, o.start, o.problem])).toEqual([3, 4, 5].map((i) => [i, at(4 + i * 7, '14:00'), null]));
    // One date is left as it is.
    const chosen = preview.filter((o: any) => o.index !== 4).map((o: any) => ({ index: o.index, start: o.start }));
    const moved = await w.desk.post(path(`/${seriesId}/move`), { from: 0, occurrences: chosen, reason: 'New work hours' });
    expect(moved.body).toEqual({ moved: 2 });
    const after = await sql('SELECT id, starts FROM visits WHERE series_id = ? ORDER BY series_index', seriesId);
    expect(after.map((v) => v.starts)).toEqual([before[0].starts, at(25, '14:00'), before[2].starts, at(39, '14:00')]);
    expect(await sql('SELECT * FROM visits WHERE id = ?', before[0].id)).toEqual(finished);
    const claims = await sql('SELECT MIN(starts) AS s FROM claims WHERE visit_id = ?', after[1].id);
    expect(claims[0].s).toBe(at(25, '14:00'));
    expect((await sql('SELECT starts FROM visit_items WHERE visit_id = ?', after[1].id))[0].starts).toBe(at(25, '14:00'));
    expect((await sql("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'visit.moved' AND payload LIKE ?", `%${after[1].id}%`))[0].n).toBe(1);
  });

  it('a blocked move keeps every visit where it was', async () => {
    await bookDesk(w, at(31, '16:00'), [pick(w.service.cut, w.staff.rani)]);
    const before = await sql('SELECT starts, version FROM visits WHERE series_id = ? ORDER BY series_index', seriesId);
    const r = await w.desk.post(path(`/${seriesId}/move`), {
      from: 3,
      occurrences: [
        { index: 3, start: at(25, '16:00') },
        { index: 4, start: at(31, '16:00') },
      ],
      reason: 'Later',
    });
    expect(r.body).toMatchObject({ code: 'series_conflict', details: { occurrences: [{ index: 4 }] } });
    expect(await sql('SELECT starts, version FROM visits WHERE series_id = ? ORDER BY series_index', seriesId)).toEqual(before);
  });

  it('cancels only what is still ahead, under the shown fee', async () => {
    const seen = (await w.desk.get(path(`/${seriesId}`))).body.visits;
    expect(seen.map((v: any) => v.changeable)).toEqual([false, true, true, true]);
    expect((await w.desk.post(path(`/${seriesId}/cancel`), { from: 4, reason: 'client', acceptFee: 5 })).body.code).toBe('fee_changed');
    expect((await w.desk.post(path(`/${seriesId}/cancel`), { from: 4, reason: 'client', acceptFee: 0 })).body).toEqual({ cancelled: 2, fee: 0, waits: 0 });
    expect((await sql('SELECT state FROM visits WHERE series_id = ? ORDER BY series_index', seriesId)).map((v) => v.state)).toEqual([
      'completed',
      'confirmed',
      'cancelled',
      'cancelled',
    ]);
    const outsider = await member('ubuds', [{ role: 'reception', branchId: w.other }]);
    expect((await outsider.get(`/v1/branches/${w.other}/series/${seriesId}`)).status).toBe(404);
    expect((await w.rani.post(path(`/${seriesId}/cancel`), { from: 0, reason: 'client', acceptFee: 0 })).status).toBe(403);
  });
});

describe('group bookings (TBL-040)', () => {
  const people = (n: number, start: number) =>
    Array.from({ length: n }, (_, i) => ({ selections: [pick(w.service.cut)], start, contact: { ...contact(`Tamu ${i + 1}`), phone: `+62 813 0000 000${i}` } }));
  const party = (body: object, k = key()) =>
    w.desk.post(`/v1/branches/${w.branch}/parties`, { name: 'Pernikahan Ayu', payer: 0, allowPartial: false, termsExplained: true, ...body }, k);

  it('plans guests around each other and books everyone or nobody', async () => {
    const three = people(3, at(5, '09:00'));
    const p = (await w.desk.ask(`/v1/branches/${w.branch}/parties/preview`, { members: three.map(({ contact: _c, ...m }) => m) })).body.members;
    // Two chairs and two stylists, so the third guest cannot start together with the others.
    expect(p.map((m: any) => m.ok)).toEqual([true, true, false]);
    expect(p[2].others[0]).toBeGreaterThan(at(5, '09:00'));
    const n = (await sql('SELECT COUNT(*) AS n FROM clients'))[0].n;
    const refused = await party({ members: three });
    expect([refused.status, refused.body.code]).toEqual([409, 'party_conflict']);
    expect((await sql('SELECT COUNT(*) AS n FROM parties'))[0].n).toBe(0);
    expect((await sql('SELECT COUNT(*) AS n FROM clients'))[0].n).toBe(n);
    const k = key();
    const body = { members: three.map((m, i) => (i === 2 ? { ...m, start: p[2].others[0] } : m)) };
    const ok = await party(body, k);
    expect([ok.status, ok.body.visits.length, ok.body.left]).toEqual([201, 3, []]);
    expect((await party(body, k)).body.partyId).toBe(ok.body.partyId);
    expect((await sql('SELECT COUNT(DISTINCT client_id) AS n FROM visits WHERE party_id = ?', ok.body.partyId))[0].n).toBe(3);
  });

  it('books a smaller group only after that was agreed', async () => {
    const ok = await party({ members: people(3, at(6, '09:00')), allowPartial: true });
    expect([ok.status, ok.body.visits.length, ok.body.left]).toEqual([201, 2, [2]]);
    expect((await sql('SELECT allow_partial AS p FROM parties WHERE id = ?', ok.body.partyId))[0].p).toBe(1);
  });

  it('the coordinator sees times and charges, and nothing private', async () => {
    const made = (await party({ members: people(2, at(7, '09:00')) })).body;
    const v = made.visits[1].id;
    await sql("UPDATE visits SET request_note = 'secret request' WHERE id = ?", v);
    await sql(
      "INSERT INTO form_templates (id, key, number, title_id, title_en, questions, state, created_by) VALUES ('frm_p', 'skin', 1, 'Kulit', 'Skin', '[]', 'published', 'x')",
    );
    await sql(
      "INSERT INTO intakes (id, client_id, visit_id, branch_id, template_id, answers, submitted_by) SELECT 'int_p', client_id, id, branch_id, 'frm_p', '{\"q\":\"secret allergy\"}', 'x' FROM visits WHERE id = ?",
      v,
    );
    const c = await guest();
    c.visitToken = made.token;
    const seen = (await c.get('/v1/party-link')).body;
    expect(seen).toMatchObject({ payer: 'Tamu 1', total: 360_000 });
    expect(seen.visits.map((x: any) => [x.guest, x.starts, x.total])).toEqual([
      ['Tamu 1', at(7, '09:00'), 180_000],
      ['Tamu 2', at(7, '09:00'), 180_000],
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/secret|813 ?0000|vis_/);
    // The group link opens no single visit, and one guest's link does not open another's.
    expect((await c.get('/v1/visit-link')).status).toBe(404);
    expect((await c.get(`/v1/visits/${v}`)).status).toBe(404);
    c.visitToken = made.visits[0].token;
    expect((await c.get(`/v1/visits/${v}`)).status).toBe(404);
    expect((await c.get('/v1/party-link')).status).toBe(404);
  });

  it('is closed to other outlets', async () => {
    const outsider = await member('ubudp', [{ role: 'reception', branchId: w.other }]);
    const id = (await sql('SELECT id FROM parties LIMIT 1'))[0].id;
    expect((await outsider.get(`/v1/branches/${w.other}/parties/${id}`)).status).toBe(404);
    expect(
      (await outsider.post(`/v1/branches/${w.branch}/parties`, { name: 'x', members: people(2, at(8, '09:00')), payer: null, allowPartial: false, termsExplained: true })).status,
    ).toBe(403);
  });
});
