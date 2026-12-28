import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Booked, begin, booked, ok, openDay } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, guest, key, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let base: string;
const team = (staffId = w.staff.rani, b = w.branch) => `/v1/branches/${b}/team/${staffId}/portfolio`;
const vault = () => (env as unknown as { PHOTOS: R2Bucket }).PHOTOS;
beforeAll(async () => {
  openDay();
  w = await world();
  base = `/v1/branches/${w.branch}`;
  ok(await w.owner.put(`${base}/features`, { feature: 'photos', enabled: true }));
  await profile('published');
});

// A complete 1×1 JPEG as a browser canvas writes it.
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const JFIF = segment(0xe0, [...text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const REST = [...segment(0xdb, Array(65).fill(1)), ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9];
const base64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const CLEAN = base64([0xff, 0xd8, ...JFIF, ...REST]);
const WITH_EXIF = base64([0xff, 0xd8, ...segment(0xe1, [...text('Exif\0\0'), ...text('GPS -6.26 106.81')]), ...REST]);

const alt = { altId: 'Rambut balayage cokelat', altEn: 'Brown balayage' };
const own = (extra: object = {}) => ({ ...alt, source: { type: 'own', data: CLEAN, rights: 'rights:1', ...extra } });
const show = async (id: string, headers = {}) => (await guest()).raw('GET', `/v1/portfolio/${id}`, undefined, headers);
const onPage = async () => (await (await guest()).get('/v1/catalog?branch=kemang')).body.specialists.find((s: any) => s.slug === 'rani');
const list = async (c = w.manager) => ok(await c.get(team()));
const row = async (id: string) => (await sql('SELECT state, storage_key FROM photos WHERE id = ?', id))[0];

async function profile(profileState: string, c = w.manager) {
  const p = ok(await w.manager.get(`${base}/team`)).people.find((x: any) => x.id === w.staff.rani);
  const { name, slug, languages, specialties } = p;
  return ok(await c.put(`${base}/team/${p.id}`, { profile: { name, slug, languages, specialties, bioEn: 'Colourist' }, profileState, version: p.version }));
}

describe('TBL-024 portfolio', () => {
  let id: string;

  it('a practitioner adds a picture and a manager publishes it', async () => {
    const k = key();
    const first = await w.rani.post(team(), own(), k);
    expect([first.status, (await w.rani.post(team(), own(), k)).body.id]).toEqual([201, first.body.id]);
    id = first.body.id;
    expect((await list()).photos).toMatchObject([{ id, state: 'private', ofClient: false, allowed: true, alt: { id: alt.altId, en: alt.altEn } }]);
    expect((await show(id)).status).toBe(404);
    expect((await onPage()).photos).toEqual([]);
    expect((await sql("SELECT kind FROM notifications WHERE user_id IN ('usr_manager','usr_owner')")).map((n) => n.kind)).toEqual(['portfolio_waiting', 'portfolio_waiting']);
    const preview = await w.manager.get(`${team()}/${id}/file`);
    expect([preview.status, preview.headers.get('cache-control')]).toEqual([200, 'private, no-store']);

    expect((await w.rani.post(`${team()}/${id}/publish`)).status).toBe(403);
    const both = await Promise.all([w.manager.post(`${team()}/${id}/publish`), w.owner.post(`${team()}/${id}/publish`)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const seen = await show(id);
    expect([seen.status, seen.headers.get('content-type')]).toEqual([200, 'image/jpeg']);
    // A stored copy may only be used after asking again, so nothing outlives a withdrawal.
    expect(seen.headers.get('cache-control')).toBe('private, no-cache, must-revalidate');
    expect((await show(id, { 'If-None-Match': seen.headers.get('etag') ?? '' })).status).toBe(304);
    expect((await onPage()).photos).toEqual([{ id, altId: alt.altId, altEn: alt.altEn }]);
    expect(JSON.stringify([await list(), await onPage()])).not.toContain('vault/');
  });

  it('a draft profile is hidden, together with its pictures', async () => {
    // An edit by the practitioner waits for a manager again.
    await profile('published', w.rani);
    expect(await onPage()).toBeUndefined();
    expect((await show(id)).status).toBe(404);
    await profile('published');
    expect((await onPage()).bio.en).toBe('Colourist');
    expect((await show(id)).status).toBe(200);
  });

  it('needs a stated right, words in both languages and an image without metadata', async () => {
    expect((await w.rani.post(team(), own({ rights: 'no' }))).body.code).toBe('rights_needed');
    expect((await w.rani.post(team(), own({ data: WITH_EXIF }))).body.code).toBe('image_metadata');
    expect((await w.rani.post(team(), { ...own(), altEn: ' ' })).status).toBe(422);
    const [{ rights }] = await sql('SELECT rights FROM photos WHERE id = ?', id);
    expect(rights).toMatch(/^rights:1\n.{20,}/);
  });

  it('is closed to other roles, other practitioners and other outlets', async () => {
    for (const c of [w.desk, w.finance, w.stock, w.mira]) {
      expect((await c.get(team())).status).toBe(403);
      expect((await c.post(team(), own())).status).toBe(403);
      expect((await c.post(`${team()}/${id}/remove`)).status).toBe(403);
      expect((await c.get(`${team()}/${id}/file`)).status).toBe(403);
    }
    expect((await (await guest()).get(team())).status).toBe(401);
    const ubud = await member('ubud', [{ role: 'manager', branchId: w.other }]);
    expect((await ubud.post(`${team()}/${id}/publish`)).status).toBe(403);
    expect((await ubud.post(`${team(w.staff.rani, w.other)}/${id}/publish`)).status).toBe(404);
    expect((await ubud.post(team(w.staff.rani, w.other), own())).body.code).toBe('not_found');
    // The picture belongs to one person.
    expect((await w.manager.post(`${team(w.staff.mira)}/${id}/remove`)).status).toBe(404);
  });

  it('withdrawing publication removes the picture and everything made from it', async () => {
    await vault().put('vault/small', new Uint8Array([1]));
    await sql(
      "INSERT INTO photos (id, branch_id, staff_id, parent_id, kind, state, storage_key, content_type, bytes, rights, created_by) SELECT 'pho_small', branch_id, staff_id, id, 'portfolio', 'published', 'vault/small', content_type, 1, rights, created_by FROM photos WHERE id = ?",
      id,
    );
    const seen = await show(id);
    const { storage_key } = await row(id);
    ok(await w.rani.post(`${team()}/${id}/remove`));
    expect((await show(id)).status).toBe(404);
    // A browser that still holds a copy is told that it is gone.
    expect((await show(id, { 'If-None-Match': seen.headers.get('etag') ?? '' })).status).toBe(404);
    expect((await show('pho_small')).status).toBe(404);
    expect((await onPage()).photos).toEqual([]);
    await drain(now() + 5);
    expect([(await row(id)).state, (await row('pho_small')).state]).toEqual(['deleted', 'deleted']);
    expect([await vault().get(storage_key), await vault().get('vault/small')]).toEqual([null, null]);
    expect((await w.manager.post(`${team()}/${id}/publish`)).status).toBe(404);
  });
});

it('TBL-024 the practitioner hears that a picture was refused or taken down, unless they did it', async () => {
  const add = async () => ok(await w.rani.post(team(), own())).id as string;
  const news = async (id: string) =>
    (await sql("SELECT kind, user_id FROM notifications WHERE event_id LIKE ? AND kind <> 'portfolio_waiting' AND read_at IS NULL", `portfolio:${id}:%`)).map((n) => n.kind);
  const waiting = async (id: string) =>
    (await sql("SELECT COUNT(*) AS n FROM notifications WHERE event_id LIKE ? AND kind = 'portfolio_waiting' AND read_at IS NULL", `portfolio:${id}:%`))[0].n;
  const refused = await add();
  expect(await waiting(refused)).toBe(2);
  ok(await w.manager.post(`${team()}/${refused}/remove`));
  expect([await news(refused), await waiting(refused)]).toEqual([['portfolio_refused'], 0]);
  const shown = await add();
  ok(await w.manager.post(`${team()}/${shown}/publish`));
  expect([await news(shown), await waiting(shown)]).toEqual([['portfolio_published'], 0]);
  ok(await w.owner.post(`${team()}/${shown}/remove`));
  expect(await news(shown)).toEqual(['portfolio_removed']);
  const mine = await add();
  ok(await w.rani.post(`${team()}/${mine}/remove`));
  expect([await news(mine), await waiting(mine)]).toEqual([[], 0]);
});

describe('TBL-024 TBL-056 a picture of a client', () => {
  let v: Booked;
  let source: string;
  const consent = (purpose: string, granted: boolean) => v.client.post(`${v.own}/consents`, { purpose, granted, document: `${purpose}:1` });
  const link = (c = w.rani, photoId = source) => c.post(team(), { ...alt, source: { type: 'client', photoId } });
  const sources = async () => ok(await w.rani.get(`${team()}/sources`)).photos;

  it('needs a separate portfolio permission and the practitioner of the visit', async () => {
    v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    await begin(w, w.rani, v);
    ok(await consent('private_photo', true));
    source = ok(await w.rani.post(`${v.care}/photos`, { kind: 'after', data: CLEAN })).id;
    expect(await sources()).toEqual([]);
    expect((await link()).body.code).toBe('consent_missing');
    ok(await consent('portfolio', true));
    expect(await sources()).toMatchObject([{ id: source, kind: 'after', code: v.code }]);
    expect((await link(w.manager)).status).toBe(403);
    expect((await w.manager.get(`${team()}/sources`)).status).toBe(403);
    expect((await w.mira.post(team(w.staff.mira), { ...alt, source: { type: 'client', photoId: source } })).status).toBe(404);
  });

  it('withdrawn permission removes the public picture and its file, and only the client can bring it back', async () => {
    const id = ok(await link()).id;
    expect((await link()).body.code).toBe('already_exists');
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'care.open_photo' AND target = ?", id))[0].n).toBe(0);
    expect((await w.manager.get(`${team()}/${id}/file`)).status).toBe(200);
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'care.open_photo' AND target = ?", id))[0].n).toBe(1);
    ok(await w.manager.post(`${team()}/${id}/publish`));
    expect((await show(id)).status).toBe(200);
    expect((await onPage()).photos).toHaveLength(1);
    const { storage_key } = await row(id);

    ok(await consent('portfolio', false));
    expect((await show(id)).status).toBe(404);
    expect((await onPage()).photos).toEqual([]);
    await drain(now() + 5);
    expect((await row(id)).state).toBe('deleted');
    expect(await vault().get(storage_key)).toBeNull();
    // The private photo has its own permission and stays.
    expect((await row(source)).state).toBe('private');
    expect((await link()).body.code).toBe('consent_missing');
    ok(await consent('portfolio', true));
    expect((await show(id)).status).toBe(404);
  });

  it('permission withdrawn while a manager is publishing never leaves a public picture', async () => {
    const id = ok(await link()).id;
    await Promise.all([w.manager.post(`${team()}/${id}/publish`), consent('portfolio', false)]);
    expect((await show(id)).status).toBe(404);
    expect((await row(id)).state).toBe('withdrawn');
    ok(await consent('portfolio', true));
    expect((await show(id)).status).toBe(404);
  });

  it('withdrawing private photos, or deleting one, also takes down what was made from it', async () => {
    const a = ok(await link()).id;
    ok(await w.manager.post(`${team()}/${a}/publish`));
    ok(await w.rani.post(`${base}/care/photos/${source}/remove`));
    expect((await show(a)).status).toBe(404);
    source = ok(await w.rani.post(`${v.care}/photos`, { kind: 'after', data: CLEAN })).id;
    const b = ok(await link()).id;
    ok(await w.manager.post(`${team()}/${b}/publish`));
    expect((await show(b)).status).toBe(200);
    ok(await consent('private_photo', false));
    expect((await show(b)).status).toBe(404);
    await drain(now() + 5);
    expect((await sql("SELECT COUNT(*) AS n FROM photos WHERE state <> 'deleted'"))[0].n).toBe(0);
    expect((await vault().list({ prefix: 'vault/' })).objects).toEqual([]);
  });
});

it('TBL-024 says plainly when protected storage is not set up', async () => {
  const bindings = env as unknown as { PHOTOS?: R2Bucket };
  const kept = bindings.PHOTOS;
  const id = ok(await w.manager.post(team(), own())).id;
  ok(await w.manager.post(`${team()}/${id}/publish`));
  try {
    delete bindings.PHOTOS;
    expect(await list()).toMatchObject({ storage: false, canLink: false });
    expect((await w.rani.post(team(), own())).body.code).toBe('storage_unavailable');
    expect((await show(id)).status).toBe(404);
  } finally {
    if (kept) bindings.PHOTOS = kept;
  }
});
