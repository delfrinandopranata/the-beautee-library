import { beforeAll, describe, expect, it } from 'vitest';
import { booked, ok, openDay, publishForm, question, requireForms, work } from './care-helpers.ts';
import { at, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const desk = (id: string) => `/v1/branches/${w.branch}/visits/${id}`;

describe('check-in (TBL-047)', () => {
  it('needs to know how the client was verified, and keeps that with the arrival', async () => {
    const v = await booked(w, at(0, '15:00'), [pick(w.service.cut, w.staff.mira)]);
    const arrive = (body: object) => w.desk.post(`${desk(v.id)}/arrive`, body);
    for (const body of [{}, { verified: true }, { verified: 'guess' }]) expect((await arrive(body)).status).toBe(422);
    expect((await sql('SELECT state FROM visits WHERE id = ?', v.id))[0].state).toBe('confirmed');
    ok(await arrive({ verified: 'phone' }));
    // A second desk changes nothing, not even the record of who was asked what.
    expect(ok(await arrive({ verified: 'code' })).state).toBe('arrived');
    const seen = ok(await w.desk.get(desk(v.id))).history.filter((e: any) => e.kind === 'arrived');
    expect(seen).toMatchObject([{ detail: { verified: 'phone' }, actor: 'desk' }]);
    expect((await sql("SELECT detail FROM audit WHERE action = 'visit.arrive' AND target = ? ORDER BY rowid", v.id)).map((a) => JSON.parse(a.detail))).toMatchObject([
      { repeated: false, verified: 'phone' },
      { repeated: true },
    ]);
  });

  it('the desk sees the same readiness as the start action, also in the list of arrivals', async () => {
    await publishForm(w, 'patch', [question('reaction')]);
    await requireForms(w, w.service.colour, [{ formKey: 'patch', validDays: 30 }]);
    const v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    const other = await booked(w, at(0, '16:30'), [pick(w.service.cut, w.staff.mira)]);
    const arrivals = async (id: string) => ok(await w.desk.get(`/v1/branches/${w.branch}/arrivals`)).visits.find((x: any) => x.id === id).readiness;
    const shown = async () => {
      const one = ok(await w.desk.get(desk(v.id))).readiness;
      expect(await arrivals(v.id)).toBe(one);
      // Never "ready" while the start would be refused, and never the reverse.
      expect(one === 'ready').toBe((await work(w.rani, v)).ready);
      return one;
    };
    const fill = async () => ok(await v.client.post(`${v.own}/forms`, { templateId: ok(await v.client.get(v.own)).forms[0].templateId, answers: { reaction: 'no' } }));
    const review = async (decision: string) =>
      ok(await w.rani.post(`${v.care}/intakes/${ok(await w.rani.get(`${v.care}/intakes`)).intakes[0].id}/review`, { decision, note: 'Dibahas' }));
    expect(await arrivals(other.id)).toBe('none');
    expect(await shown()).toBe('missing');
    await fill();
    expect(await shown()).toBe('review');
    await review('reviewed');
    expect(await shown()).toBe('ready');
    // The manager changes the form in a way that asks for a new review.
    await publishForm(w, 'patch', [question('reaction'), question('fever', { required: false })]);
    expect(await shown()).toBe('missing');
    await fill();
    await review('deferred');
    expect(await shown()).toBe('deferred');
    expect(JSON.stringify(ok(await w.desk.get(`/v1/branches/${w.branch}/arrivals`)))).not.toMatch(/reaction|Dibahas/);
  });
});
