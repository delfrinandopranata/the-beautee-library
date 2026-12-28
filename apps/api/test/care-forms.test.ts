import { beforeAll, describe, expect, it } from 'vitest';
import { ALLERGY, arrive, type Booked, begin, booked, ok, openDay, pass, publishForm, question, requireForms, work } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  ok(await w.owner.put(`/v1/branches/${w.branch}/features`, { feature: 'photos', enabled: true }));
});
const ready = async (v: Booked) => ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${v.id}/readiness`));
const review = async (v: Booked, decision = 'reviewed', note = '') => {
  const list = ok(await w.rani.get(`${v.care}/intakes`)).intakes;
  const open = list.find((i: any) => i.review === 'pending');
  return w.rani.post(`${v.care}/intakes/${open.id}/review`, { decision, note });
};

describe('forms and versions', () => {
  it('TBL-049 keeps earlier answers with their version and asks for a new review after a change that needs one', async () => {
    const first = await publishForm(w, 'colour-check');
    await requireForms(w, w.service.cut, [{ formKey: 'colour-check', validDays: 180 }]);
    const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    ok(await v.client.post(`${v.own}/forms`, { templateId: first, answers: { allergy: 'yes', which: 'Lateks' } }));
    ok(await review(v, 'reviewed', 'Pakai sarung tangan nitril'));
    expect((await ready(v)).ready).toBe(true);

    // A wording fix does not disturb anyone. A real change does.
    await publishForm(w, 'colour-check', ALLERGY, { reReview: false });
    expect((await ready(v)).ready).toBe(true);
    const third = await publishForm(w, 'colour-check', [question('allergy', { flag: ['yes'] }), question('pregnant', { flag: ['yes'] })]);
    const after = await ready(v);
    expect([after.ready, after.checks[0].status]).toEqual([false, 'outdated']);

    // The first answers are still there, under the questions they were given to.
    const kept = ok(await w.rani.get(`${v.care}/intakes`)).intakes;
    expect(kept[0]).toMatchObject({
      number: 1,
      review: 'reviewed',
      answers: [
        { id: 'allergy', flagged: true },
        { id: 'which', answer: { id: 'Lateks' } },
      ],
    });
    const form = ok(await v.client.get(v.own)).forms[0];
    expect(form).toMatchObject({ status: 'todo', again: true, templateId: third });
    expect((await v.client.post(`${v.own}/forms`, { templateId: first, answers: { allergy: 'no' } })).body.code).toBe('form_changed');
    ok(await v.client.post(`${v.own}/forms`, { templateId: third, answers: { allergy: 'no', pregnant: 'no' } }));
    expect((await ready(v)).checks[0].status).toBe('pending');
    ok(await review(v));
    expect((await ready(v)).ready).toBe(true);
    await expect(sql('UPDATE intakes SET answers = ? WHERE visit_id = ?', '{"allergy":"no"}', v.id)).rejects.toThrow('version_immutable');
    expect(
      (await w.manager.put('/v1/forms/colour-check/draft', { draftId: 'frm_gone', titleId: 'a', titleEn: 'a', audience: 'client', reReview: true, questions: ALLERGY })).body.code,
    ).toBe('stale_version');
  });

  it('follows conditions, drops hidden answers and flags on the server', async () => {
    const t = await publishForm(w, 'conditions');
    await requireForms(w, w.service.colour, [{ formKey: 'conditions', validDays: 0 }]);
    const v = await booked(w, at(1, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    const send = (answers: object, k = key()) => v.client.post(`${v.own}/forms`, { templateId: t, answers }, k);
    expect((await send({ allergy: 'yes' })).body).toMatchObject({ code: 'answer_required', details: { question: 'which' } });
    expect((await send({ allergy: 'maybe' })).body.code).toBe('answer_invalid');
    const k = key();
    expect((await send({ allergy: 'no', which: 'Lateks', drink: 'tea' }, k)).status).toBe(201);
    expect((await send({ allergy: 'no', which: 'Lateks', drink: 'tea' }, k)).status).toBe(200);
    const rows = await sql('SELECT answers, flagged FROM intakes WHERE visit_id = ?', v.id);
    expect(rows).toEqual([{ answers: '{"allergy":"no","drink":"tea"}', flagged: '[]' }]);
    // The desk sees that a form came in and the open answer, never the private ones.
    const seen = await ready(v);
    expect(seen.notes).toEqual([{ question: { id: 'Minum apa?', en: 'Which drink?' }, answer: { id: 'Teh', en: 'Tea' } }]);
    expect(JSON.stringify(seen)).not.toContain('allergy');
    // The client page does not send answers back, and does not reveal what is flagged.
    const own = ok(await v.client.get(v.own));
    expect(own.forms[0].status).toBe('sent');
    expect(JSON.stringify(own)).not.toMatch(/flag|restricted/);
  });

  it('TBL-049 asks for the answers in the message about the visit, and tells the practitioner when awaited ones come in', async () => {
    const t = await publishForm(w, 'before-visit');
    const plain = await booked(w, at(4, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    await requireForms(w, w.service.cut, [{ formKey: 'before-visit', validDays: 0 }]);
    const v = await booked(w, at(4, '13:00'), [pick(w.service.cut, w.staff.rani)]);
    await requireForms(w, w.service.cut, []);
    // What counts is what is needed when the message is written.
    await requireForms(w, w.service.cut, [{ formKey: 'before-visit', validDays: 0 }]);
    await drain(now() + 5);
    const asked = async (visit: string, kind: string) =>
      (await sql("SELECT DISTINCT json_extract(params, '$.forms') AS n FROM notifications WHERE visit_id = ? AND kind = ? AND audience = 'desk'", visit, kind)).map((r) => r.n);
    expect(await asked(v.id, 'visit_confirmed')).toEqual([1]);
    const remind = async (id: string) => {
      await sql("UPDATE outbox SET due_at = unixepoch() - 1 WHERE topic = 'visit.reminder' AND payload LIKE ? AND payload LIKE '%\"day\"%'", `%${id}%`);
      await drain(now() + 5);
    };
    await remind(plain.id);
    expect(await asked(plain.id, 'reminder_day')).toEqual([1]);

    const news = () => sql("SELECT kind FROM notifications WHERE visit_id = ? AND user_id = ? AND kind LIKE 'intake%' ORDER BY rowid", v.id, w.rani.userId);
    const send = async (answers: object) => ok(await v.client.post(`${v.own}/forms`, { templateId: t, answers }));
    await send({ allergy: 'no' });
    expect(await news()).toEqual([]);
    ok(await review(v, 'deferred', 'Tunggu hasil uji'));
    await send({ allergy: 'no' });
    expect(await news()).toEqual([{ kind: 'intake_sent' }]);
    // Once they are in, the reminder asks for nothing.
    await remind(v.id);
    expect(await asked(v.id, 'reminder_day')).toEqual([0]);
    await requireForms(w, w.service.cut, []);
  });

  it('refuses forms that make no sense, and roles that do not manage forms', async () => {
    const save = (questions: object[]) => w.manager.put('/v1/forms/broken/draft', { draftId: null, titleId: 'a', titleEn: 'a', audience: 'client', reReview: true, questions });
    expect((await save([question('a'), question('a')])).status).toBe(422);
    expect((await save([question('a', { show_if: { question: 'later', value: 'yes' } })])).status).toBe(422);
    expect((await save([{ ...question('a'), type: 'choice', options: [] }])).status).toBe(422);
    for (const c of [w.desk, w.rani, w.finance]) expect((await c.get('/v1/forms')).status).toBe(403);
    expect((await w.manager.put(`/v1/services/${w.service.cut}/requirements`, { requirements: [{ formKey: 'broken', validDays: 0 }] })).body.code).toBe('form_not_published');
  });
});

describe('consent', () => {
  it('TBL-050 declining photos and marketing does not hold up an eligible visit', async () => {
    await requireForms(w, w.service.cut, []);
    const v = await booked(w, at(0, '11:30'), [pick(w.service.cut, w.staff.mira)]);
    const page = ok(await v.client.get(v.own));
    expect(page.consents.map((c: any) => [c.purpose, c.granted])).toEqual([
      ['private_photo', null],
      ['portfolio', null],
      ['marketing', null],
    ]);
    for (const c of page.consents) ok(await v.client.post(`${v.own}/consents`, { purpose: c.purpose, granted: false, document: c.document }));
    pass(90);
    const s = await begin(w, w.mira, v);
    expect(s).toMatchObject({ state: 'in_service', ready: true, photos: { allowed: false } });
  });

  it('keeps purposes apart, stores the accepted words, and only ever adds rows', async () => {
    const v = await booked(w, at(2, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const decide = (purpose: string, granted: boolean, document = `${purpose}:1`) => v.client.post(`${v.own}/consents`, { purpose, granted, document });
    expect((await decide('private_photo', true, 'private_photo:0')).body.code).toBe('consent_text_changed');
    expect((await decide('private_photo', true)).status).toBe(201);
    let page = ok(await v.client.get(v.own));
    expect(page.consents.map((c: any) => c.granted)).toEqual([true, null, null]);
    expect((await decide('private_photo', false)).status).toBe(201);
    page = ok(await v.client.get(v.own));
    expect(page.consents[0].granted).toBe(false);
    const rows = await sql("SELECT granted, document, actor, visit_id FROM consents WHERE purpose = 'private_photo' AND visit_id = ? ORDER BY rowid", v.id);
    expect(rows.map((r) => r.granted)).toEqual([1, 0]);
    expect(rows[0].document).toContain('Praktisi saya boleh mengambil foto');
    expect(rows[0].actor).toMatch(/^guest:/);
    await expect(sql('UPDATE consents SET granted = 1 WHERE visit_id = ?', v.id)).rejects.toThrow('consent_immutable');
    await expect(sql('DELETE FROM consents WHERE visit_id = ?', v.id)).rejects.toThrow('consent_immutable');
  });

  it('is closed to other links, other outlets and people who do not work on the visit', async () => {
    const v = await booked(w, at(3, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const stranger = await guest();
    expect((await stranger.get(v.own)).status).toBe(404);
    const elsewhere = await member('ubud', [{ role: 'reception', branchId: w.other }]);
    const desk = `/v1/branches/${w.branch}/visits/${v.id}/client-care`;
    expect((await elsewhere.get(desk)).status).toBe(404);
    expect((await elsewhere.get(`/v1/branches/${w.other}/visits/${v.id}/client-care`)).status).toBe(404);
    expect((await w.mira.get(desk)).status).toBe(404);
    expect((await w.finance.get(desk)).status).toBe(404);
    expect((await w.desk.get(desk)).status).toBe(200);
  });
});

describe('readiness', () => {
  // The visits above are over, so their chairs are free.
  beforeAll(() => sql("UPDATE visits SET state = 'completed' WHERE state = 'in_service'"));

  it('TBL-052 blocks the start while a review is missing, also with a reviewed but expired one, and never clears anyone by itself', async () => {
    const t = await publishForm(w, 'patch-test', [question('reaction', { flag: ['yes'] })], { audience: 'team' });
    await requireForms(w, w.service.colour, [{ formKey: 'patch-test', validDays: 30 }]);
    const v = await booked(w, at(0, '14:00'), [pick(w.service.colour, w.staff.rani)]);
    await arrive(w, v);
    const start = async () => w.rani.post(`${v.care}/start`, { version: (await work(w.rani, v)).version });
    expect((await start()).body).toMatchObject({ code: 'not_ready', details: { forms: ['patch-test'] } });
    // A team form is not offered to the client, and the desk cannot fill it in.
    expect(ok(await v.client.get(v.own)).forms).toEqual([]);
    expect((await v.client.post(`${v.own}/forms`, { templateId: t, answers: { reaction: 'no' } })).status).toBe(404);
    const desk = `/v1/branches/${w.branch}/visits/${v.id}/client-care/forms`;
    expect((await w.desk.post(desk, { templateId: t, answers: { reaction: 'no' } })).status).toBe(404);
    ok(await w.rani.post(desk, { templateId: t, answers: { reaction: 'no' } }));
    // Nothing was flagged, and still a person has to review it.
    expect((await start()).body.code).toBe('not_ready');
    expect((await w.mira.post(`${v.care}/intakes/x_1/review`, { decision: 'reviewed' })).status).toBe(404);
    expect((await w.manager.post(`${v.care}/intakes/x_1/review`, { decision: 'reviewed' })).status).toBe(403);
    ok(await review(v));
    await sql('UPDATE intakes SET reviewed_at = reviewed_at - 31 * 86400 WHERE visit_id = ?', v.id);
    expect((await start()).body.code).toBe('not_ready');
    expect((await ready(v)).checks[0].status).toBe('expired');
    await sql('UPDATE intakes SET reviewed_at = reviewed_at + 31 * 86400 WHERE visit_id = ?', v.id);
    pass(150);
    expect((await start()).status).toBe(200);
  });

  it('a supervisor can accept a gap with a reason, but not a deferral, and a newer answer is not covered', async () => {
    const t = await publishForm(w, 'per-visit');
    await requireForms(w, w.service.cut, [{ formKey: 'per-visit', validDays: 0 }]);
    const v = await booked(w, at(0, '16:30'), [pick(w.service.cut, w.staff.rani)]);
    await arrive(w, v);
    const version = (await work(w.rani, v)).version;
    expect((await w.rani.post(`${v.care}/override`, { reason: 'x', version })).status).toBe(403);
    expect((await w.manager.post(`${v.care}/override`, { reason: '', version })).status).toBe(422);
    ok(await w.manager.post(`${v.care}/override`, { reason: 'Formulir kertas sudah diperiksa', version }));
    expect((await work(w.rani, v)).ready).toBe(true);
    expect((await sql("SELECT detail FROM audit WHERE action = 'care.override' AND target = ?", v.id))[0].detail).toContain('per-visit:missing');
    ok(await v.client.post(`${v.own}/forms`, { templateId: t, answers: { allergy: 'yes', which: 'Lem' } }));
    expect((await w.rani.post(`${v.care}/start`, { version })).body.code).toBe('not_ready');
    expect((await review(v, 'deferred')).body.code).toBe('reason_required');
    ok(await review(v, 'deferred', 'Tunggu hasil dokter'));
    expect((await w.rani.post(`${v.care}/start`, { version })).body.code).toBe('treatment_deferred');
    expect((await w.manager.post(`${v.care}/override`, { reason: 'Tetap lanjut', version })).body.code).toBe('treatment_deferred');
    expect((await sql("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'care_deferred' AND visit_id = ?", v.id))[0].n).toBe(2);
  });
});
