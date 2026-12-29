import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, nextDay, openDay } from './care-helpers.ts';
import { at, pick, sql, type World, world } from './helpers.ts';
import { clientOf, ok, past, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const month = async (who = w.rani) => ok(await who.get(url(w, 'my-month')));

describe('a practitioner’s own month (TBL-051, TBL-085)', () => {
  it('counts own finished visits, who came back and who asked by name', async () => {
    const empty = { visits: 0, clients: 0, chosen: 0, again: 0 };
    expect(await month()).toMatchObject({ linked: true, now: empty, before: empty, reviews: [] });
    // Move to the 20th, so that days before today are in this month and in the last one.
    await nextDay();
    while (new Date(at(0, '10:00') * 1000).getUTCDate() !== 20) await nextDay();
    const first = await past(w, 3);
    await past(w, 1, { clientId: first.clientId });
    await past(w, 2, { services: [pick(w.service.cut, w.staff.mira)] });
    // Not chosen by the client, only given to Rani.
    const any = await past(w, 4);
    await sql('UPDATE visit_items SET preferred_staff_id = NULL WHERE visit_id = ?', any.id);
    // Last month, once before the 20th and once after it.
    await past(w, 35);
    await past(w, 22);
    // The helper moves the visit only.
    await sql('UPDATE visit_items SET (starts, ends) = (SELECT starts, ends FROM visits v WHERE v.id = visit_id)');
    const m = await month();
    expect(m.now).toEqual({ visits: 3, clients: 2, chosen: 2, again: 1 });
    expect(m.before).toEqual({ visits: 1, clients: 1, chosen: 1, again: 0 });
    expect((await month(w.mira)).now).toEqual({ visits: 1, clients: 1, chosen: 1, again: 0 });
  });

  it('shows the published words about own visits, and no trace of private feedback', async () => {
    const write = async (time: string, publish: boolean) => {
      const v = await booked(w, at(0, time), [pick(w.service.cut, w.staff.rani)]);
      await begin(w, w.rani, v);
      await finish(w.rani, v);
      return { v, id: ok(await v.client.post(`/v1/visits/${v.id}/review`, { rating: publish ? 5 : 2, body: publish ? 'Rapi sekali' : 'Rahasia', publish, displayName: '' })).id };
    };
    await nextDay();
    const open = await write('10:00', true);
    expect((await month()).reviews).toEqual([]);
    await sql("UPDATE reviews SET state = 'approved' WHERE visit_id = ?", open.v.id);
    await nextDay();
    await write('10:00', false);
    const m = await month();
    expect(m.reviews).toMatchObject([{ rating: 5, body: 'Rapi sekali', services: [{ en: expect.any(String) }] }]);
    expect(JSON.stringify(m)).not.toContain('Rahasia');
    expect((await month(w.mira)).reviews).toEqual([]);
    // The client takes the permission back.
    await sql(
      "INSERT INTO consents (id, client_id, visit_id, purpose, granted, document, actor, origin_client_id, at) SELECT 'x_back', client_id, visit_id, purpose, 0, document, actor, origin_client_id, at + 9 FROM consents WHERE client_id = ? AND purpose = 'testimonial' LIMIT 1",
      await clientOf(open.v.id),
    );
    expect((await month()).reviews).toEqual([]);
  });

  it('is for whoever treats clients, and says when an account has no profile', async () => {
    expect((await w.desk.get(url(w, 'my-month'))).status).toBe(403);
    expect((await w.rani.get(url(w, 'my-month', w.other))).status).toBe(403);
  });
});
