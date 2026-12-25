import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../src/core/errors.ts';
import { inspectImage } from '../src/modules/care/image.ts';
import { type Booked, begin, booked, finish, nextDay, ok, openDay, work } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, now, pick, sql, type World, world } from './helpers.ts';
import { tick } from './insight-helpers.ts';

let w: World;
const base = () => `/v1/branches/${w.branch}`;
beforeAll(async () => {
  openDay();
  w = await world();
  ok(await w.owner.put(`${base()}/features`, { feature: 'photos', enabled: true }));
});

const vault = () => (env as unknown as { PHOTOS: R2Bucket }).PHOTOS;
/** A private photo with a file behind it. */
async function photo(v: Booked, id: string): Promise<void> {
  await vault().put(`vault/${id}`, new Uint8Array([1]));
  await sql(
    "INSERT INTO photos (id, branch_id, client_id, visit_id, kind, state, storage_key, content_type, bytes, created_by, created_at) SELECT ?, branch_id, client_id, id, 'before', 'private', ?, 'image/jpeg', 1, 'x', ? FROM visits WHERE id = ?",
    id,
    `vault/${id}`,
    now(),
    v.id,
  );
}
const state = async (id: string) => (await sql('SELECT state FROM photos WHERE id = ?', id))[0].state;

describe('what a grant and an assignment open', () => {
  let v: Booked;
  let clientId: string;

  it('a grant to read never deletes a photo', async () => {
    v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    clientId = (await begin(w, w.rani, v)).clientId;
    ok(await v.client.post(`${v.own}/consents`, { purpose: 'private_photo', granted: true, document: 'private_photo:1' }));
    await photo(v, 'pho_grant');
    ok(await w.owner.post(`${base()}/care/grants`, { userId: w.manager.userId, visitCode: v.code, purpose: 'Menangani keluhan', hours: 2 }));
    expect((await w.manager.get(`${base()}/care/photos/pho_grant/file`)).status).toBe(200);
    expect((await w.manager.post(`${base()}/care/photos/pho_grant/remove`)).status).toBe(404);
    expect(await state('pho_grant')).toBe('private');
  });

  it('a legal hold keeps the file of a withdrawn photo until it is released, and nobody can open it', async () => {
    const hold = ok(await w.manager.post(`${base()}/clients/${clientId}/legal-holds`, { reason: 'dispute', note: 'Sengketa hasil' }));
    ok(await v.client.post(`${v.own}/consents`, { purpose: 'private_photo', granted: false, document: '' }));
    await drain(now() + 5);
    await tick();
    expect((await w.rani.get(`${base()}/care/photos/pho_grant/file`)).status).toBe(404);
    expect(await state('pho_grant')).toBe('withdrawn');
    expect(await vault().get('vault/pho_grant')).not.toBeNull();
    ok(await w.manager.post(`${base()}/legal-holds/${hold.id}/release`));
    await tick();
    expect(await state('pho_grant')).toBe('deleted');
    expect(await vault().get('vault/pho_grant')).toBeNull();
  });

  it('a handover note reaches the practitioner, not the supervisor', async () => {
    await sql(
      "INSERT INTO stage_handoffs (id, visit_id, item_id, from_staff_id, to_staff_id, note, actor) SELECT 'hof_1', visit_id, id, ?, staff_id, 'RAHASIA alergi amonia', 'x' FROM visit_items WHERE visit_id = ?",
      w.staff.mira,
      v.id,
    );
    expect((await work(w.rani, v)).handoffs[0].note).toBe('RAHASIA alergi amonia');
    for (const c of [w.manager, w.owner]) {
      const seen = await work(c, v);
      expect(seen.handoffs).toMatchObject([{ fromName: 'Mira', toName: 'Rani' }]);
      expect(JSON.stringify(seen)).not.toContain('RAHASIA');
    }
  });

  it('private feedback in a review does not reach reception through the complaint it opens', async () => {
    await finish(w.rani, v);
    ok(await v.client.post(`/v1/visits/${v.id}/review`, { rating: 2, body: 'RAHASIA resepsionis kasar', publish: false }));
    expect(JSON.stringify(ok(await w.manager.get(`${base()}/cases`)))).toContain('RAHASIA');
    const seen = ok(await w.desk.get(`${base()}/cases`));
    expect(seen.cases).toMatchObject([{ origin: 'review', code: v.code }]);
    expect(JSON.stringify(seen)).not.toContain('RAHASIA');
  });

  it('nothing private is written about someone who was taken out of the records', async () => {
    const url = `${v.care}/notes`;
    const note = ok(await w.rani.post(url, { kind: 'note', body: 'Sebelum dihapus' }));
    await sql('UPDATE clients SET anonymized_at = ? WHERE id = ?', now(), clientId);
    expect((await w.rani.post(url, { kind: 'note', body: 'Sesudah dihapus' })).status).toBe(404);
    expect((await w.rani.post(`${base()}/care/notes/${note.id}/correct`, { number: 1, body: 'Sesudah dihapus', reason: 'x' })).status).toBe(404);
  });

  it('a visit nobody closed does not keep private records open for good', async () => {
    await nextDay();
    const old = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    const [row] = await sql('SELECT client_id FROM visits WHERE id = ?', old.id);
    const url = `${base()}/care/clients/${row.client_id}/history`;
    expect((await w.rani.get(url)).status).toBe(200);
    await sql('UPDATE visits SET starts = starts - 30 * 86400, ends = ends - 30 * 86400 WHERE id = ?', old.id);
    expect((await w.rani.get(url)).status).toBe(404);
    expect((await w.rani.get(`${old.care}/intakes`)).status).toBe(404);
  });
});

describe('image size', () => {
  const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (kind: string, body: number[]) => [...u32(body.length), ...chars(kind), ...body, 0, 0, 0, 0];
  const png = (...chunks: number[][]) => new Uint8Array([0x89, ...chars('PNG'), 13, 10, 26, 10, ...chunks.flat()]);
  const header = (x: number, y: number) => chunk('IHDR', [...u32(x), ...u32(y), 8, 2, 0, 0, 0]);
  const jpeg = (x: number, y: number) =>
    new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, y >> 8, y & 255, x >> 8, x & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0xff, 0xd9]);
  const webp = (kind: string, body: number[]) => {
    const inner = [...chars('WEBP'), ...chars(kind), ...[...u32(body.length)].reverse(), ...body, ...(body.length % 2 ? [0] : [])];
    return new Uint8Array([...chars('RIFF'), ...[...u32(inner.length)].reverse(), ...inner]);
  };
  const vp8 = (x: number, y: number) => webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, x & 255, x >> 8, y & 255, y >> 8]);
  const vp8l = (x: number, y: number) => {
    const bits = (x - 1) | ((y - 1) << 14);
    return webp('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
  };
  const refused = (b: Uint8Array) => {
    try {
      return inspectImage(b);
    } catch (e) {
      return e instanceof ApiError ? e.code : String(e);
    }
  };

  it('a small file that unpacks into an enormous picture is refused', () => {
    expect(refused(png(header(1600, 1200), chunk('IDAT', [1]), chunk('IEND', [])))).toBe('image/png');
    expect(refused(png(header(60_000, 60_000), chunk('IDAT', [1]), chunk('IEND', [])))).toBe('image_too_large');
    expect(refused(jpeg(1600, 1200))).toBe('image/jpeg');
    expect(refused(jpeg(60_000, 60_000))).toBe('image_too_large');
    expect(refused(vp8(1600, 1200))).toBe('image/webp');
    expect(refused(vp8(16_000, 16_000))).toBe('image_too_large');
    expect(refused(vp8l(1600, 1200))).toBe('image/webp');
    expect(refused(vp8l(16_000, 16_000))).toBe('image_too_large');
  });

  it('a file without a picture is refused', () => {
    expect(refused(png(chunk('IEND', [])))).toBe('image_damaged');
    expect(refused(jpeg(0, 0))).toBe('image_damaged');
  });
});
