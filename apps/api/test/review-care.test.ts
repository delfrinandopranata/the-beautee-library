import { toInstant } from '@tbl/domain';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Booked, begin, booked, clean, finish, nextDay, ok, openDay, pass, publishForm, question, requireForms, work } from './care-helpers.ts';
import { at, day, member, pick, sql, type World, world, ZONE } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
beforeEach(() => nextDay());
const base = () => `/v1/branches/${w.branch}`;
const versionOf = async (id: string) => (await sql('SELECT version FROM visits WHERE id = ?', id))[0].version as number;
const handoff = async (v: Booked, to: string, note = '') => {
  const [item] = await sql('SELECT id, staff_id FROM visit_items WHERE visit_id = ?', v.id);
  return w.manager.post(`${v.care}/handoff`, { itemId: item.id, fromStaffId: item.staff_id, toStaffId: to, note });
};
/** Who does the service and until when, next to who is reserved at that moment. */
const plan = async (v: Booked) => {
  const [item] = await sql('SELECT staff_id, starts, ends FROM visit_items WHERE visit_id = ?', v.id);
  const people = await sql(
    "SELECT c.resource_id AS id, MIN(c.starts) AS starts, MAX(c.ends) AS ends FROM claims c JOIN resources r ON r.id = c.resource_id AND r.kind = 'person' WHERE c.visit_id = ? GROUP BY 1",
    v.id,
  );
  return { item, people, last: people.filter((p) => p.ends === item.ends).map((p) => p.id) };
};

describe('a hand-off at the same moment as another change', () => {
  it('never reserves two people, or the wrong one, for the time that is added', async () => {
    for (let i = 0; i < 6; i++) {
      await nextDay();
      const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
      await begin(w, w.rani, v);
      pass(10);
      const extend = async () => w.desk.post(`${v.care}/extend`, { minutes: 20, version: await versionOf(v.id) });
      const done = await Promise.all(i % 2 ? [handoff(v, w.staff.mira), extend()] : [extend(), handoff(v, w.staff.mira)]);
      expect(done.filter((r) => r.status < 300).length).toBeGreaterThan(0);
      const p = await plan(v);
      expect(p.last).toEqual([p.item.staff_id]);
    }
  });

  it('never leaves a reservation at the old time when the visit is moved', async () => {
    for (let i = 0; i < 6; i++) {
      await nextDay();
      const v = await booked(w, at(1, '10:00'), [pick(w.service.cut, w.staff.rani)]);
      const move = async () => w.desk.post(`${base()}/visits/${v.id}/move`, { start: at(1, '14:00'), version: await versionOf(v.id), reason: 'Diminta tamu' });
      await Promise.all(i % 2 ? [handoff(v, w.staff.mira), move()] : [move(), handoff(v, w.staff.mira)]);
      const p = await plan(v);
      expect(p.people).toEqual([{ id: p.item.staff_id, starts: p.item.starts, ends: p.item.ends }]);
    }
  });

  it('keeps an open offer for extra work valid, because the price and the time did not change', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const s = await begin(w, w.rani, v);
    const offer = ok(await w.rani.post(`${v.care}/changes`, { type: 'price', itemId: s.items[0].id, price: 200_000, minutes: 0, note: 'Rambut tebal', version: s.version }));
    ok(await handoff(v, w.staff.mira));
    ok(await v.client.post(`${v.own}/changes/${offer.id}`, { decision: 'accept' }));
  });
});

it('reserves the colleague who took over, also when the planned time was already over', async () => {
  const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
  await begin(w, w.rani, v);
  pass(65);
  ok(await handoff(v, w.staff.mira));
  ok(await w.desk.post(`${v.care}/extend`, { minutes: 30, version: await versionOf(v.id) }));
  const p = await plan(v);
  expect(p.last).toEqual([w.staff.mira]);
  expect(p.people.find((x) => x.id === w.staff.rani)?.ends).toBe(at(0, '11:00'));
});

it('the desk and the treatment room agree on whether the forms are in order', async () => {
  const first = await publishForm(w, 'colour-check');
  await requireForms(w, w.service.colour, [{ formKey: 'colour-check', validDays: 180 }]);
  const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
  const desk = async () => ok(await w.desk.get(`${base()}/visits/${v.id}`)).readiness;
  const send = async (templateId: string, answers: object) => ok(await v.client.post(`${v.own}/forms`, { templateId, answers }));
  const review = async (decision: string, note = '') => {
    const open = ok(await w.rani.get(`${v.care}/intakes`)).intakes.find((i: any) => i.review === 'pending');
    ok(await w.rani.post(`${v.care}/intakes/${open.id}/review`, { decision, note }));
  };
  expect(await desk()).toBe('missing');
  await send(first, { allergy: 'no' });
  expect(await desk()).toBe('review');
  await review('reviewed');
  expect(await desk()).toBe('ready');
  // New questions: the start is refused, so the desk must not say that all is well.
  const second = await publishForm(w, 'colour-check', [question('allergy'), question('pregnant')]);
  expect((await work(w.rani, v)).ready).toBe(false);
  expect(await desk()).toBe('missing');
  await send(second, { allergy: 'no', pregnant: 'yes' });
  expect(await desk()).toBe('review');
  await review('deferred', 'Tunggu dokter');
  expect(await desk()).toBe('deferred');
  await requireForms(w, w.service.colour, []);
  expect(await desk()).toBe('none');
});

it('a corrective visit that was cancelled can be booked again', async () => {
  const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
  await begin(w, w.rani, v);
  pass(60);
  await finish(w.rani, v);
  const k = ok(await w.desk.post(`${base()}/cases`, { visitCode: v.code, summary: 'Tidak rata' }));
  const one = `${base()}/cases/${k.id}`;
  const redo = async (clock: string) => {
    const c = ok(await w.manager.get(one));
    return w.manager.post(`${one}/redo`, { start: at(1, clock), itemIds: c.items.map((i: any) => i.id), staffId: null, version: c.version });
  };
  const made = ok(await redo('10:00'));
  expect((await redo('12:00')).body.code).toBe('redo_exists');
  ok(await w.desk.post(`${base()}/visits/${made.visitId}/close`, { reason: 'client', version: 2 }));
  const again = ok(await redo('12:00'));
  expect(ok(await w.manager.get(one)).redo).toMatchObject({ id: again.visitId, state: 'confirmed' });
  // It took place and did not help, so another one can be booked.
  const second = { ...v, id: again.visitId, code: again.code, care: `${base()}/care/visits/${again.visitId}` };
  vi.setSystemTime(at(1, '12:00') * 1000);
  await sql('UPDATE sessions SET expires_at = expires_at + 172800');
  await clean();
  const [who] = await sql('SELECT s.user_id FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = ?', second.id);
  const by = who.user_id === w.mira.userId ? w.mira : w.rani;
  await begin(w, by, second);
  pass(60);
  await finish(by, second);
  expect(ok(await redo('15:00')).visitId).not.toBe(again.visitId);
});

it('lists colleagues by the local day of the visit, not the day in Greenwich', async () => {
  // A visit at 06:00 in Jakarta falls on the day before in UTC.
  await sql('UPDATE branch_hours SET opens = 300 WHERE branch_id = ?', w.branch);
  await sql('UPDATE roster_rules SET starts = 300 WHERE branch_id = ?', w.branch);
  const v = await booked(w, at(2, '06:00'), [pick(w.service.cut, w.staff.rani)]);
  await sql('UPDATE staff_skills SET valid_from = ? WHERE staff_id = ?', day(2), w.staff.mira);
  vi.setSystemTime(toInstant(day(1), 1320, ZONE) * 1000);
  await sql('UPDATE sessions SET expires_at = expires_at + 90000');
  expect((await work(w.manager, v)).items[0].colleagues.map((c: any) => c.id)).toEqual([w.staff.mira]);
  ok(await handoff(v, w.staff.mira));
  await sql("UPDATE staff_skills SET valid_from = '2024-01-01'");
});

const news = (userId: string, caseId: string) =>
  sql("SELECT kind, read_at IS NOT NULL AS seen FROM notifications WHERE user_id = ? AND json_extract(params, '$.caseId') = ? ORDER BY rowid", userId, caseId);

it('tells people about a complaint from its first word to its outcome, and again when it comes back (TBL-060)', async () => {
  const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
  await begin(w, w.rani, v);
  pass(60);
  await finish(w.rani, v);
  const second = await member('wulan', [{ role: 'manager', branchId: w.branch }]);
  const k = ok(await w.desk.post(`${base()}/cases`, { visitCode: v.code, summary: 'Warna luntur' }));
  const one = `${base()}/cases/${k.id}`;
  const step = async () => ok(await w.manager.get(one)).version;
  // Nobody has it yet, so every manager hears of it. Whoever wrote it down does not.
  expect(await news(w.manager.userId, k.id)).toEqual([{ kind: 'case_new', seen: 0 }]);
  expect(await news(second.userId, k.id)).toEqual([{ kind: 'case_new', seen: 0 }]);
  expect(await news(w.desk.userId, k.id)).toEqual([]);

  ok(await w.manager.patch(one, { assigneeId: second.userId, dueOn: null, version: await step() }));
  expect(await news(w.manager.userId, k.id)).toEqual([{ kind: 'case_new', seen: 1 }]);
  ok(await w.manager.post(`${one}/notes`, { body: 'Klien minta ditelepon' }));
  ok(await second.post(`${one}/notes`, { body: 'Sudah ditelepon' }));
  expect((await news(second.userId, k.id)).map((n) => n.kind)).toEqual(['case_new', 'case_assigned', 'case_note']);

  const credit = ok(await w.manager.post(`${one}/credit`, { amount: 75_000, version: await step() }));
  const told = await sql("SELECT audience, kind, json_extract(params, '$.amount') AS amount FROM notifications WHERE json_extract(params, '$.accountId') = ?", credit.accountId);
  expect(told).toEqual([{ audience: 'desk', kind: 'credit_given_until', amount: 75_000 }]);

  expect((await w.manager.post(`${one}/reopen`, { reason: 'x', version: await step() })).body.code).toBe('stale_version');
  ok(await second.post(`${one}/resolve`, { outcome: 'Diwarnai ulang gratis', version: await step() }));
  expect((await news(w.desk.userId, k.id)).map((n) => n.kind)).toEqual(['complaint_done']);
  expect((await news(second.userId, k.id)).every((n) => n.seen === 1)).toBe(true);
  const settled = ok(await w.desk.get(`${base()}/cases?state=resolved`)).cases.find((c: any) => c.id === k.id);
  expect(settled).toMatchObject({ outcome: 'Diwarnai ulang gratis' });

  expect((await w.desk.post(`${one}/reopen`, { reason: 'Luntur lagi', version: await step() })).status).toBe(403);
  ok(await w.manager.post(`${one}/reopen`, { reason: 'Luntur lagi', version: await step() }));
  const again = ok(await w.manager.get(one));
  expect(again).toMatchObject({ state: 'in_progress', assigneeId: second.userId, outcome: '', resolvedAt: null, resolvedBy: null });
  expect(again.notes.map((n: any) => [n.body, n.author]).slice(-2)).toEqual([
    ['Diwarnai ulang gratis', 'wulan'],
    ['Luntur lagi', 'manager'],
  ]);
  expect((await news(second.userId, k.id)).at(-1)).toEqual({ kind: 'case_reopened', seen: 0 });

  // Once its owner no longer works here it belongs to nobody, and the managers hear of it again.
  ok(await second.post(`${one}/resolve`, { outcome: 'Beres', version: await step() }));
  await sql('DELETE FROM grants WHERE user_id = ?', second.userId);
  ok(await w.owner.post(`${one}/reopen`, { reason: 'Belum beres', version: await step() }));
  expect(ok(await w.manager.get(one))).toMatchObject({ state: 'open', assigneeId: null });
  expect((await news(w.manager.userId, k.id)).at(-1)).toEqual({ kind: 'case_new', seen: 0 });
});
