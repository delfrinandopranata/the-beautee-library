import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Booked, begin, booked, finish, nextDay, ok, openDay, pass, work } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { at, guest, member, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
const base = () => `/v1/branches/${w.branch}`;
beforeAll(async () => {
  openDay();
  w = await world();
  ok(await w.owner.put(`${base()}/features`, { feature: 'photos', enabled: true }));
});

describe('service history', () => {
  let v: Booked;
  let clientId: string;
  let thread: string;

  it('TBL-055 a correction keeps the author and the earlier text, and the desk never sees formulas or notes', async () => {
    v = await booked(w, at(0, '10:00'), [pick(w.service.colour, w.staff.rani)]);
    clientId = (await begin(w, w.rani, v)).clientId;
    thread = ok(await w.rani.post(`${v.care}/notes`, { kind: 'formula', body: 'RAHASIA 7N 30 ml' })).id;
    const correct = (number: number, c = w.rani) => c.post(`${base()}/care/notes/${thread}/correct`, { number, body: 'RAHASIA 7N 35 ml', reason: 'Salah takar' });
    // Two corrections of the same text: one wins, the other is asked to read it again.
    const both = await Promise.all([correct(1), correct(1)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const url = `${base()}/care/clients/${clientId}/history`;
    const [note] = ok(await w.rani.get(url)).notes;
    expect(note).toMatchObject({ number: 2, body: 'RAHASIA 7N 35 ml', author: 'rani', reason: 'Salah takar', earlier: [{ number: 1, body: 'RAHASIA 7N 30 ml', author: 'rani' }] });
    await expect(sql('UPDATE care_notes SET body = ? WHERE thread_id = ?', 'x', thread)).rejects.toThrow();

    for (const c of [w.desk, w.manager, w.owner, w.finance, w.stock]) {
      expect((await c.get(url)).status).toBe(403);
      expect((await c.post(`${v.care}/notes`, { kind: 'note', body: 'x' })).status).toBe(403);
    }
    expect((await w.mira.get(url)).status).toBe(404);
    expect((await correct(2, w.mira)).status).toBe(404);
    expect((await v.client.get(url)).status).toBe(401);
    // No screen the desk or a supervisor can open repeats what was written.
    for (const path of [`${base()}/visits/${v.id}`, `${base()}/visits/${v.id}/readiness`, `${base()}/visits/${v.id}/client-care`, `${base()}/clients/${clientId}`]) {
      const r = await w.desk.get(path);
      expect(JSON.stringify(r.body)).not.toContain('RAHASIA');
    }
    expect(JSON.stringify(ok(await w.manager.get(v.care)))).not.toContain('RAHASIA');
    expect(JSON.stringify(await sql('SELECT detail FROM audit'))).not.toContain('RAHASIA');
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'care.read_history' AND target = ?", clientId))[0].n).toBe(1);
  });

  it('a stated purpose opens one client for a limited time, to be read only', async () => {
    const url = `${base()}/care/clients/${clientId}/history`;
    const grant = (c: typeof w.owner, userId: string, hours = 2) => c.post(`${base()}/care/grants`, { userId, visitCode: v.code, purpose: 'Menangani keluhan', hours });
    expect((await grant(w.desk, w.desk.userId)).status).toBe(403);
    expect((await grant(w.manager, w.manager.userId)).body.code).toBe('own_grant');
    ok(await grant(w.owner, w.manager.userId));
    const opened = ok(await w.manager.get(url));
    expect([opened.via, opened.canWrite, opened.notes.length]).toEqual(['grant', false, 1]);
    expect((await w.owner.get(url)).status).toBe(403);
    expect((await sql("SELECT detail FROM audit WHERE action = 'care.read_history' ORDER BY rowid DESC LIMIT 1"))[0].detail).toContain('grant');
    pass(121);
    expect((await w.manager.get(url)).status).toBe(403);
    const second = ok(await grant(w.owner, w.manager.userId));
    expect((await w.manager.get(url)).status).toBe(200);
    ok(await w.owner.post(`${base()}/care/grants/${second.id}/revoke`));
    expect((await w.manager.get(url)).status).toBe(403);
    // The client id does not open anything in another outlet.
    const ubud = await member('ubud', [{ role: 'practitioner', branchId: w.other }]);
    expect((await ubud.get(url)).status).toBe(403);
    expect((await ubud.get(`/v1/branches/${w.other}/care/clients/${clientId}/history`)).status).toBe(403);
  });

  it('closes a week after the visit', async () => {
    const url = `${base()}/care/clients/${clientId}/history`;
    await finish(w.rani, v);
    expect((await w.rani.get(url)).status).toBe(200);
    await sql('UPDATE visits SET completed_at = completed_at - 8 * 86400 WHERE id = ?', v.id);
    expect((await w.rani.get(url)).status).toBe(404);
    expect((await w.rani.post(`${v.care}/notes`, { kind: 'note', body: 'x' })).status).toBe(404);
  });
});

// A complete 1×1 JPEG as a browser canvas writes it: JFIF header, tables, one scan, end marker.
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const JFIF = segment(0xe0, [...text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const REST = [...segment(0xdb, Array(65).fill(1)), ...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9];
const base64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const CLEAN = base64([0xff, 0xd8, ...JFIF, ...REST]);
const WITH_EXIF = base64([0xff, 0xd8, ...segment(0xe1, [...text('Exif\0\0'), ...text('GPS -6.26 106.81')]), ...REST]);

describe('private photos', () => {
  let v: Booked;
  let clientId: string;
  const add = (data: string, c = w.rani) => c.post(`${v.care}/photos`, { kind: 'before', data });
  const consent = (purpose: string, granted: boolean) => v.client.post(`${v.own}/consents`, { purpose, granted, document: `${purpose}:1` });

  it('need permission, a real image and no metadata', async () => {
    await nextDay();
    v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    clientId = (await begin(w, w.rani, v)).clientId;
    expect((await add(CLEAN)).body.code).toBe('consent_missing');
    // Permission for the public portfolio is not permission for private photos.
    ok(await consent('portfolio', true));
    expect((await add(CLEAN)).body.code).toBe('consent_missing');
    ok(await consent('private_photo', true));
    expect((await add(WITH_EXIF)).body.code).toBe('image_metadata');
    expect((await add(base64([0xff, 0xd8, ...JFIF, ...REST, ...text('hidden')]))).body.code).toBe('image_metadata');
    expect((await add(btoa(`<svg onload="alert(1)">${' '.repeat(120)}`))).body.code).toBe('image_type');
    expect((await add(base64([0xff, 0xd8, ...JFIF, ...REST.slice(0, 80)]))).body.code).toBe('image_damaged');
    expect((await add(btoa('x'.repeat(720_000)))).status).toBeGreaterThanOrEqual(400);
    for (const c of [w.desk, w.manager, w.owner]) expect((await add(CLEAN, c)).status).toBe(403);
    expect((await add(CLEAN, w.mira)).status).toBe(404);
    expect((await add(CLEAN)).status).toBe(201);
  });

  it('TBL-056 have no public address, and withdrawal takes down the portfolio and deletes the files', async () => {
    const [row] = await sql("SELECT id, storage_key FROM photos WHERE kind = 'before'");
    const file = `${base()}/care/photos/${row.id}/file`;
    const seen = await w.rani.get(file);
    expect([seen.status, seen.headers.get('cache-control'), seen.headers.get('content-type')]).toEqual([200, 'private, no-store', 'image/jpeg']);
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'care.open_photo' AND target = ?", row.id))[0].n).toBe(1);
    expect((await (await guest()).get(file)).status).toBe(401);
    expect((await v.client.get(file)).status).toBe(401);
    for (const c of [w.desk, w.manager, w.owner]) expect((await c.get(file)).status).toBe(403);
    expect((await w.mira.get(file)).status).toBe(404);
    for (const path of [`/${row.storage_key}`, `/v1/${row.storage_key}`, `/media/${row.storage_key}`]) {
      const r = await (await guest()).get(path);
      expect(r.headers.get('content-type') ?? '').not.toContain('image');
    }
    expect(JSON.stringify(ok(await w.rani.get(`${base()}/care/clients/${clientId}/photos`)))).not.toContain(row.storage_key);

    // A published portfolio picture goes with its own permission. The private one stays.
    const vault = (env as unknown as { PHOTOS: R2Bucket }).PHOTOS;
    await vault.put('vault/portfolio-1', new Uint8Array([1]));
    await sql(
      "INSERT INTO photos (id, branch_id, client_id, visit_id, kind, state, storage_key, content_type, bytes, created_by, created_at) SELECT 'pho_public', branch_id, client_id, visit_id, 'portfolio', 'published', 'vault/portfolio-1', content_type, 1, created_by, created_at FROM photos WHERE id = ?",
      row.id,
    );
    ok(await consent('portfolio', false));
    const states = async () => Object.fromEntries((await sql('SELECT id, state FROM photos')).map((p) => [p.id, p.state]));
    expect(await states()).toEqual({ [row.id]: 'private', pho_public: 'withdrawn' });
    await drain(now() + 5);
    expect(await states()).toEqual({ [row.id]: 'private', pho_public: 'deleted' });
    expect(await vault.get('vault/portfolio-1')).toBeNull();

    ok(await consent('private_photo', false));
    // Closed at once, before the file itself is gone.
    expect((await w.rani.get(file)).status).toBe(404);
    expect((await add(CLEAN)).body.code).toBe('consent_missing');
    await drain(now() + 5);
    expect(await vault.get(row.storage_key)).toBeNull();
    ok(await consent('private_photo', true));
    expect((await w.rani.get(file)).status).toBe(404);
  });

  it('say clearly when the outlet has them switched off', async () => {
    ok(await w.owner.put(`${base()}/features`, { feature: 'photos', enabled: false }));
    expect((await add(CLEAN)).body.code).toBe('photos_off');
    expect((await work(w.rani, v)).photos.state).toBe('feature_off');
    expect(ok(await w.rani.get(`${base()}/care/clients/${clientId}/photos`))).toMatchObject({ state: 'feature_off', photos: [] });
  });

  it('say clearly when there is no protected storage', async () => {
    const bindings = env as unknown as { PHOTOS?: R2Bucket };
    const kept = bindings.PHOTOS;
    ok(await w.owner.put(`${base()}/features`, { feature: 'photos', enabled: true }));
    try {
      delete bindings.PHOTOS;
      expect((await add(CLEAN)).body.code).toBe('storage_unavailable');
      expect((await work(w.rani, v)).photos.state).toBe('storage_unavailable');
    } finally {
      if (kept) bindings.PHOTOS = kept;
    }
    await finish(w.rani, v);
  });
});

describe('complaints', () => {
  it('TBL-060 a corrective visit takes real time and is not a new sale', async () => {
    await nextDay();
    const v = await booked(w, at(0, '10:00'), [pick(w.service.cut, w.staff.rani)]);
    expect((await w.desk.post(`${base()}/cases`, { visitCode: v.code, summary: 'x' })).status).toBe(404);
    await begin(w, w.rani, v);
    pass(60);
    await finish(w.rani, v);
    await sql("UPDATE resets SET state = 'done', done_at = 1");
    const k = ok(await w.desk.post(`${base()}/cases`, { visitCode: v.code, summary: 'Potongan tidak rata', dueOn: null }));
    const one = `${base()}/cases/${k.id}`;
    expect((await w.desk.get(one)).status).toBe(403);
    expect((await w.rani.get(one)).status).toBe(403);
    expect((await w.manager.get(`/v1/branches/${w.other}/cases/${k.id}`)).status).toBe(403);
    // Whoever settles it can call the client from here.
    expect(ok(await w.manager.get(one)).visit.phone).toMatch(/^\+62/);
    let c = ok(await w.manager.get(one));
    expect((await w.manager.patch(one, { assigneeId: w.desk.userId, dueOn: null, version: c.version })).body.code).toBe('cannot_resolve_cases');
    const mine = async () => ok(await w.manager.get(`${base()}/cases?state=mine`)).cases.map((x: any) => x.id);
    expect(await mine()).not.toContain(k.id);
    ok(await w.manager.patch(one, { assigneeId: w.manager.userId, dueOn: '2030-01-01', version: c.version }));
    expect((await w.manager.patch(one, { assigneeId: null, dueOn: null, version: c.version })).body.code).toBe('stale_version');
    expect(await mine()).toContain(k.id);
    ok(await w.manager.post(`${one}/notes`, { body: 'Sudah ditelepon' }));
    c = ok(await w.manager.get(one));
    expect(c).toMatchObject({ state: 'in_progress', notes: [{ body: 'Sudah ditelepon', author: 'manager' }], redo: null });

    const itemIds = c.items.map((i: any) => i.id);
    const date = new Date((at(1, '12:00') + 7 * 3600) * 1000).toISOString().slice(0, 10);
    const times = async () => ok(await w.manager.get(`${one}/times?date=${date}&staffId=${w.staff.rani}`)).slots.map((s: any) => s.start);
    const start = at(1, '14:00');
    expect(await times()).toContain(start);
    const redo = (version: number, at = start) => w.manager.post(`${one}/redo`, { start: at, itemIds, staffId: w.staff.rani, version });
    const made = ok(await redo(c.version));
    expect(await times()).not.toContain(start);
    expect((await redo(c.version)).body.code).toBe('redo_exists');
    // Nobody else can book the time it uses.
    expect(
      (
        await w.desk.post(`${base()}/visits`, {
          selections: [pick(w.service.cut, w.staff.rani)],
          start,
          contact: { name: 'A', phone: '+62 812 0000 0000', email: '', preference: 'whatsapp' },
          source: 'reception',
          termsExplained: true,
        })
      ).body.code,
    ).toBe('slot_unavailable');
    const [row] = await sql('SELECT corrective_of, source, quote_total, deposit_required, state, client_id FROM visits WHERE id = ?', made.visitId);
    expect(row).toMatchObject({ corrective_of: v.id, source: 'corrective', quote_total: 0, deposit_required: 0, state: 'confirmed' });
    expect((await sql('SELECT COUNT(*) AS n FROM claims WHERE visit_id = ?', made.visitId))[0].n).toBeGreaterThan(1);
    expect((await sql('SELECT quote_total, corrective_of FROM visits WHERE id = ?', v.id))[0]).toEqual({ quote_total: 180_000, corrective_of: null });

    c = ok(await w.manager.get(one));
    const credit = (version: number) => w.manager.post(`${one}/credit`, { amount: 50_000, version });
    const given = await credit(c.version);
    expect(given.status).toBe(201);
    c = ok(await w.manager.get(one));
    expect((await credit(c.version)).body.code).toBe('credit_given');
    ok(await w.manager.post(`${one}/resolve`, { outcome: 'Dirapikan ulang', version: c.version }));
    expect((await w.manager.post(`${one}/resolve`, { outcome: 'x', version: c.version + 1 })).status).toBe(409);
    expect(ok(await w.manager.get(`${base()}/cases?state=resolved`)).cases[0]).toMatchObject({ redo: true, overdue: false });
  });
});
