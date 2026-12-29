import { beforeAll, describe, expect, it } from 'vitest';
import { booked, ok, openDay } from './care-helpers.ts';
import { at, day, pick, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
const visit = (clock: string) => booked(w, at(5, clock), [pick(w.service.cut, w.staff.mira)]);
const seen = async (id: string) => ok(await w.desk.get(`/v1/branches/${w.branch}/visits/${id}`));
const report = async () => ok(await w.manager.get(`/v1/branches/${w.branch}/reports/capacity?from=${day(5)}&to=${day(5)}`)).bookings;
const close = async (id: string, body: object) => w.desk.post(`/v1/branches/${w.branch}/visits/${id}/close`, { version: (await seen(id)).version, ...body });

describe('why a client cancels (TBL-043, TBL-087)', () => {
  it('is kept when the client says it, and is never required', async () => {
    const [a, b] = [await visit('09:00'), await visit('10:00')];
    const cancel = async (v: typeof a, more: object) => v.client.post(`/v1/bookings/${v.id}/cancel`, { version: (await seen(v.id)).version, acceptFee: 0, ...more });
    expect((await cancel(a, { why: 'ill' })).status).toBe(422);
    ok(await cancel(a, { why: 'time' }));
    ok(await cancel(b, {}));
    expect(await seen(a.id)).toMatchObject({ state: 'cancelled', cancelWhy: 'time' });
    expect((await seen(b.id)).cancelWhy).toBeNull();
    expect((await report()).why).toEqual([
      { why: 'time', count: 1 },
      { why: 'unsaid', count: 1 },
    ]);
  });

  it('is written down by reception for the client, and not when the salon cancels', async () => {
    const [a, b] = [await visit('13:00'), await visit('14:00')];
    ok(await close(a.id, { reason: 'client', why: 'price' }));
    ok(await close(b.id, { reason: 'salon', why: 'price' }));
    expect((await seen(a.id)).cancelWhy).toBe('price');
    expect((await seen(b.id)).cancelWhy).toBeNull();
    const r = await report();
    expect(r).toMatchObject({ cancelled: 4 });
    expect(r.why.find((x: any) => x.why === 'price').count).toBe(1);
    expect(r.why.reduce((n: number, x: any) => n + x.count, 0)).toBe(3);
  });
});
