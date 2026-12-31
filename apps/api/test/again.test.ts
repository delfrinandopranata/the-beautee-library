import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { at, bookDesk, day, guest, pick, sql, type World, world } from './helpers.ts';
import { ok, past } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const again = async (c: { get(p: string): Promise<any> }) => ok(await c.get('/v1/me/again')).services;
/** A signed-in client whose earlier visits are linked to the account. */
async function regular(name: string, daysAgo: number, services?: object[]) {
  const me = await account(name);
  const v = await past(w, daysAgo, { name, ...(services ? { services } : {}) });
  ok(await me.post('/v1/me/visits/link', { token: v.token }));
  const [c] = await sql('SELECT client_id FROM visits WHERE id = ?', v.id);
  return { me, visit: v.id, clientId: c.client_id as string };
}

it('says when a service is due again, from the menu or from what the practitioner chose', async () => {
  const { me, visit } = await regular('Sekar', 10);
  // The menu says 35 days for a cut.
  expect(await again(me)).toEqual([
    expect.objectContaining({
      serviceId: w.service.cut,
      title: { id: expect.any(String), en: 'Haircut' },
      staffId: w.staff.rani,
      late: false,
      date: day(25),
      branchSlug: 'kemang',
    }),
  ]);
  await sql('UPDATE visits SET return_days = 9 WHERE id = ?', visit);
  expect(await again(me)).toEqual([expect.objectContaining({ late: true, date: '' })]);
  await sql('UPDATE visits SET return_days = 365 WHERE id = ?', visit);
  expect(await again(me)).toEqual([expect.objectContaining({ late: false, date: '' })]);
});

it('counts the last time only, and leaves out what is booked, long ago or no longer sold', async () => {
  const { me, visit, clientId } = await regular('Tari', 30);
  await sql('UPDATE visits SET return_days = 1 WHERE id = ?', visit);
  const newer = await past(w, 3, { clientId });
  expect(await again(me)).toEqual([expect.objectContaining({ late: false, date: day(32) })]);
  const next = ok(await bookDesk(w, at(20, '15:00'), [pick(w.service.cut)], { clientId, contact: undefined }));
  expect(await again(me)).toEqual([]);
  await sql("UPDATE visits SET state = 'cancelled' WHERE id = ?", next.visitId);
  expect(await again(me)).toHaveLength(1);
  await sql("UPDATE services SET status = 'retired' WHERE id = ?", w.service.cut);
  expect(await again(me)).toEqual([]);
  await sql("UPDATE services SET status = 'published' WHERE id = ?", w.service.cut);
  await sql('UPDATE visits SET starts = starts - 11000000, ends = ends - 11000000, completed_at = completed_at - 11000000 WHERE id IN (?, ?)', newer.id, visit);
  expect(await again(me)).toEqual([]);
});

it('belongs to the signed-in client alone', async () => {
  await regular('Wati', 10);
  expect(await again(await account('Lain'))).toEqual([]);
  expect((await (await guest()).get('/v1/me/again')).status).toBe(401);
  expect((await w.desk.get('/v1/me/again')).status).toBe(401);
});
