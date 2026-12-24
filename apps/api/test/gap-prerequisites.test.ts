import { beforeAll, describe, expect, it } from 'vitest';
import { arrive, booked, ok, openDay, publishForm, question, requireForms } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await member('ubudboss', [{ role: 'manager', branchId: w.other }]);
  await publishForm(w, 'patch', [question('reaction')]);
  await requireForms(w, w.service.colour, [{ formKey: 'patch', validDays: 0 }]);
});
const told = async (id: string) => (await sql("SELECT user_id AS u FROM notifications WHERE kind = 'prerequisite_open' AND visit_id = ? ORDER BY user_id", id)).map((n) => n.u);

describe('TBL-052 a missing prerequisite', () => {
  it('is reported once to the assigned practitioner and the manager, who can resolve it', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    await arrive(w, v);
    await arrive(w, v);
    await drain(now() + 5);
    // Delivered again after a lost lease.
    await sql("UPDATE outbox SET state = 'pending' WHERE topic = 'visit.arrived'");
    await sql("DELETE FROM notifications WHERE kind = 'team_visit_arrived'");
    await drain(now() + 5);
    expect(await told(v.id)).toEqual([w.manager.userId, w.rani.userId].sort());
    const box = ok(await w.rani.get('/v1/me/notices')).items.find((n: any) => n.kind === 'prerequisite_open');
    expect(box).toMatchObject({ visitId: v.id, code: v.code, params: { code: v.code } });
    // The notice names no form and no answer, and nobody is cleared by it.
    expect(JSON.stringify(box)).not.toMatch(/patch|reaction|Consultation/);
    const version = ok(await w.rani.get(v.care)).version;
    expect((await w.rani.post(`${v.care}/start`, { version })).body.code).toBe('not_ready');
  });

  it('goes to the practitioner alone when only the review is left, and to nobody when all is in order', async () => {
    const v = await booked(w, at(0, '12:00'), [pick(w.service.colour, w.staff.mira)]);
    const { templateId } = ok(await v.client.get(v.own)).forms[0];
    ok(await v.client.post(`${v.own}/forms`, { templateId, answers: { reaction: 'no' } }));
    await arrive(w, v);
    const fine = await booked(w, at(0, '15:00'), [pick(w.service.cut, w.staff.mira)]);
    await arrive(w, fine);
    await drain(now() + 5);
    expect(await told(v.id)).toEqual([w.mira.userId]);
    expect(await told(fine.id)).toEqual([]);
  });
});
