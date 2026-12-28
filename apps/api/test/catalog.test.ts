import { beforeAll, describe, expect, it, vi } from 'vitest';
import { at, bookDesk, bookOnline, COLOUR, CUT, day, guest, key, now, pick, sql, type World, world } from './helpers.ts';

let w: World;
let category: string;
beforeAll(async () => {
  w = await world();
  category = (await sql('SELECT id FROM categories'))[0].id;
});
const menu = async (c = w.manager) => (await c.get('/v1/catalog/manage')).body;
const inMenu = async (id: string) => (await menu()).services.find((s: any) => s.id === id);
const onSite = async (id: string) => (await (await guest()).get('/v1/catalog?branch=kemang')).body.services.find((s: any) => s.id === id);
const add = (slug: string, content: object, extra: object = {}, c = w.manager) => c.post('/v1/services', { slug, categoryId: category, branchIds: [w.branch], content, ...extra });
const priced = async (serviceId: string, optionIds: string[] = [], n = 3) =>
  (await guest()).ask('/v1/availability', { branchId: w.branch, selections: [pick(serviceId, null, optionIds)], date: day(n) });

describe('TBL-022 service library', () => {
  it('retiring stops new sales while history keeps its title and terms', async () => {
    const id = (await add('pijat-kepala', { ...CUT, nameId: 'Pijat kepala', nameEn: 'Head massage', aftercareEn: 'Rest.' }, { publishAt: 0 })).body.id;
    await w.owner.put(`/v1/branches/${w.branch}/team/${w.staff.rani}/skills`, {
      skills: [id, w.service.cut, w.service.colour].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })),
    });
    const past = await bookDesk(w, at(4, '10:00'), [pick(id)]);
    expect(past.status).toBe(201);
    // A client has the service in hand while it is being retired.
    const c = await guest();
    const quote = (await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(id)], date: day(4) })).body.quote;
    expect((await w.manager.patch(`/v1/services/${id}`, { status: 'retired' })).status).toBe(200);

    expect(await onSite(id)).toBeUndefined();
    expect((await priced(id)).body.code).toBe('service_unavailable');
    expect((await bookDesk(w, at(4, '14:00'), [pick(id)])).body.code).toBe('service_unavailable');
    expect((await c.post('/v1/holds', { branchId: w.branch, quoteId: quote.id, offerId: `at_${at(4, '15:00')}` })).status).toBeGreaterThanOrEqual(400);
    expect((await w.manager.post(`/v1/services/${id}/versions`, { content: CUT, publishAt: 0 })).status).toBe(409);

    const visit = (await w.desk.get(`/v1/branches/${w.branch}/visits/${past.body.visitId}`)).body;
    expect(visit.items[0].title).toEqual({ id: 'Pijat kepala', en: 'Head massage' });
    const kept = await sql(
      'SELECT v.name_en, v.aftercare_en, v.price_min FROM visit_items i JOIN service_versions v ON v.id = i.service_version_id WHERE i.visit_id = ?',
      past.body.visitId,
    );
    expect(kept).toEqual([{ name_en: 'Head massage', aftercare_en: 'Rest.', price_min: 180_000 }]);

    expect((await w.manager.patch(`/v1/services/${id}`, { status: 'published' })).status).toBe(200);
    expect((await onSite(id)).name.en).toBe('Head massage');
  });

  it('a new service stays hidden as a draft, or is on the menu at once', async () => {
    const draft = (await add('draf', CUT)).body;
    expect(await onSite(draft.id)).toBeUndefined();
    expect((await w.manager.patch(`/v1/services/${draft.id}`, { status: 'published' })).body.code).toBe('no_published_version');
    const k = key();
    const body = { slug: 'langsung', categoryId: category, branchIds: [w.branch], content: CUT, publishAt: 0 };
    const first = await w.manager.post('/v1/services', body, k);
    const again = await w.manager.post('/v1/services', body, k);
    expect([first.status, again.status, again.body.id]).toEqual([201, 200, first.body.id]);
    expect(await onSite(first.body.id)).toBeTruthy();
    expect((await add('langsung', CUT)).body.code).toBe('slug_taken');
    const later = (await add('nanti', CUT, { publishAt: at(2, '00:00') })).body;
    expect(await onSite(later.id)).toBeUndefined();
  });

  it('categories are added, renamed and put in order', async () => {
    const a = (await w.manager.post('/v1/categories', { slug: 'kuku', nameId: 'Kuku', nameEn: 'Nails', sort: 5 })).body.id;
    expect((await w.manager.post('/v1/categories', { slug: 'kuku', nameId: 'Kuku', nameEn: 'Nails' })).body.code).toBe('slug_taken');
    expect((await w.manager.put(`/v1/categories/${a}`, { nameId: 'Kuku', nameEn: 'Nail care', sort: 0 })).status).toBe(200);
    expect((await w.manager.put(`/v1/categories/${category}`, { nameId: 'Rambut', nameEn: 'Hair', sort: 1 })).status).toBe(200);
    const names = async () => (await menu()).categories.map((c: any) => c.nameEn);
    expect(await names()).toEqual(['Nail care', 'Hair']);
    expect((await w.manager.post('/v1/categories/order', { ids: [category] })).body.code).toBe('stale_version');
    expect((await w.manager.post('/v1/categories/order', { ids: [category, a] })).status).toBe(200);
    expect(await names()).toEqual(['Hair', 'Nail care']);
  });

  it('gives many services new prices in one step, and booked visits keep theirs', async () => {
    const wash = { key: 'wash', nameId: 'Keramas', nameEn: 'Wash', priceDelta: 20_000, minutesDelta: 0 };
    const long = { key: 'long', nameId: 'Panjang', nameEn: 'Long', priceDelta: 50_000, minutesDelta: 0, excludes: ['wash'] };
    const a = (await add('harga-a', { ...CUT, nameEn: 'Price A', priceMin: 100_000, priceMax: 100_000, options: [wash, long] }, { publishAt: 0 })).body.id;
    const b = (await add('harga-b', { ...COLOUR, nameEn: 'Price B', priceType: 'range', priceMin: 200_000, priceMax: 300_000, options: [] }, { publishAt: 0 })).body.id;
    const [one, two] = [await inMenu(a), await inMenu(b)];
    const extra = (s: any, name: string) => s.versions[0].optionRules.find((o: any) => o.nameEn === name);
    const change = (services: object[], more: object = {}, c = w.manager) => c.post('/v1/services/prices', { services, ...more });
    const up = [
      { id: a, version: one.version, priceMin: 110_000, priceMax: 110_000, options: [{ id: extra(one, 'Wash').id, priceDelta: 25_000 }] },
      { id: b, version: two.version, priceMin: 220_000, priceMax: 330_000 },
    ];
    for (const c of [w.desk, w.rani, w.finance]) expect((await change(up, {}, c)).status).toBe(403);
    expect((await change([up[0] as object, { ...up[1], priceMin: 400_000 }])).body.code).toBe('price_order');
    expect((await change([{ ...up[0], priceMax: 120_000 }])).body.code).toBe('price_order');
    expect((await change([{ ...up[0], options: [{ id: extra(one, 'Wash').id, priceDelta: -200_000 }] }])).body.code).toBe('option_price_below_zero');
    // One service that changed meanwhile stops the whole step.
    expect((await change([up[0] as object, { ...up[1], version: two.version + 1 }])).body.code).toBe('stale_version');
    expect((await onSite(a)).priceMin).toBe(100_000);

    expect((await change(up)).body).toMatchObject({ changed: 2 });
    expect(await onSite(a)).toMatchObject({ priceMin: 110_000, priceMax: 110_000, name: { en: 'Price A' } });
    expect(await onSite(b)).toMatchObject({ priceMin: 220_000, priceMax: 330_000 });
    const after = await inMenu(a);
    expect(after.versions).toHaveLength(2);
    expect(after.versions[0].stages).toEqual(one.versions[0].stages);
    expect([extra(after, 'Wash').priceDelta, extra(after, 'Long').priceDelta]).toEqual([25_000, 50_000]);
    // What cannot go together still cannot, under the new names of the options.
    expect(extra(after, 'Long').excludes).toEqual([extra(after, 'Wash').id]);
    expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'service.reprice' AND target IN (?, ?)", a, b))[0].n).toBe(2);

    // From a later day on. Until then the old price holds, and the service takes no second change.
    const later = now() + 86_400;
    const next = { id: a, version: after.version, priceMin: 120_000, priceMax: 120_000 };
    expect((await change([next], { publishAt: later })).body.effectiveAt).toBe(later);
    expect((await onSite(a)).priceMin).toBe(110_000);
    expect((await change([{ ...next, version: after.version + 1 }])).body.code).toBe('changes_waiting');
    // Someone who manages one outlet cannot change what another one sells too.
    await w.owner.patch(`/v1/services/${b}`, { branchIds: [w.branch, w.other] });
    expect((await change([{ ...up[1], version: (await inMenu(b)).version }])).status).toBe(403);
    for (const id of [a, b]) await w.owner.patch(`/v1/services/${id}`, { status: 'retired' });
  });

  it('is only for managers and owners', async () => {
    for (const c of [w.desk, w.rani, w.finance, w.stock]) {
      expect((await c.get('/v1/catalog/manage')).status).toBe(403);
      expect((await add('x-1', CUT, {}, c)).status).toBe(403);
      expect((await c.patch(`/v1/services/${w.service.cut}`, { status: 'retired' })).status).toBe(403);
      expect((await c.post(`/v1/services/${w.service.cut}/versions`, { content: CUT, publishAt: 0 })).status).toBe(403);
      expect((await c.post('/v1/categories/order', { ids: [category] })).status).toBe(403);
      expect((await c.post('/v1/categories', { slug: 'x', nameId: 'x', nameEn: 'x' })).status).toBe(403);
    }
    expect((await (await guest()).get('/v1/catalog/manage')).status).toBe(401);
  });

  it('one draft is continued, and a change by someone else is never overwritten', async () => {
    const { id, versionId } = (await add('bersama', CUT)).body;
    const seen = (await inMenu(id)).version;
    const save = (nameEn: string) => w.manager.post(`/v1/services/${id}/versions`, { content: { ...CUT, nameEn }, replaces: versionId, version: seen });
    const both = await Promise.all([save('One'), save('Two')]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(both.find((r) => r.status === 409)?.body.code).toBe('stale_version');
    const s = await inMenu(id);
    expect(s.versions).toHaveLength(1);
    expect((await sql('SELECT COUNT(*) AS n FROM service_stages WHERE service_version_id = ?', versionId))[0].n).toBe(0);
    expect((await w.manager.patch(`/v1/services/${id}`, { branchIds: [], version: seen })).body.code).toBe('stale_version');
    const discard = (v: string) => w.manager.post(`/v1/services/${id}/drafts/${v}/discard`);
    expect((await discard(s.versions[0].versionId)).body.code).toBe('no_published_version');
    // A published version is history and cannot be taken over as if it were a draft.
    await w.manager.post(`/v1/services/${id}/publish`, { versionId: s.versions[0].versionId });
    expect((await w.manager.post(`/v1/services/${id}/versions`, { content: CUT, replaces: s.versions[0].versionId })).body.code).toBe('stale_version');
    expect((await w.manager.post(`/v1/services/${id}/publish`, { versionId: s.versions[0].versionId })).body.code).toBe('version_immutable');
    expect((await discard(s.versions[0].versionId)).body.code).toBe('stale_version');
    const next = (await w.manager.post(`/v1/services/${id}/versions`, { content: CUT })).body.versionId;
    expect((await discard(next)).status).toBe(200);
    expect((await inMenu(id)).versions).toHaveLength(1);
  });
});

describe('TBL-023 variations and add-ons', () => {
  let id: string;
  const option: Record<string, string> = {};
  beforeAll(async () => {
    const content = {
      ...CUT,
      nameId: 'Gel kuku',
      nameEn: 'Gel nails',
      options: [
        { key: 'removal', nameId: 'Lepas gel lama', nameEn: 'Remove old gel', priceDelta: 50_000, minutesDelta: 20 },
        { key: 'short', groupKey: 'g1', required: true, nameId: 'Pendek', nameEn: 'Short nails', priceDelta: 0, minutesDelta: 0 },
        { key: 'long', groupKey: 'g1', required: true, nameId: 'Panjang', nameEn: 'Long nails', priceDelta: 30_000, minutesDelta: 10 },
        { key: 'matte', nameId: 'Doff', nameEn: 'Matte', priceDelta: 10_000, minutesDelta: 0, excludes: ['chrome'] },
        { key: 'chrome', nameId: 'Krom', nameEn: 'Chrome', priceDelta: 40_000, minutesDelta: 0 },
      ],
    };
    id = (await add('gel-kuku', content, { publishAt: 0 })).body.id;
    for (const o of (await onSite(id)).options) option[o.name.en] = o.id;
    await w.owner.put(`/v1/branches/${w.branch}/team/${w.staff.mira}/skills`, {
      skills: [id, w.service.cut, w.service.colour].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })),
    });
  });
  const o = (...names: string[]) => names.map((n) => option[n] ?? n);

  it('choosing removal adds its time and price', async () => {
    const plain = (await priced(id, o('Short nails'))).body.quote;
    const removal = (await priced(id, o('Short nails', 'Remove old gel'))).body.quote;
    expect([removal.total - plain.total, removal.minutes - plain.minutes]).toEqual([50_000, 20]);
    const b = await bookDesk(w, at(5, '09:00'), [pick(id, null, o('Short nails', 'Remove old gel'))]);
    const [v] = await sql('SELECT i.price, v.ends - v.starts AS seconds FROM visits v JOIN visit_items i ON i.visit_id = v.id WHERE v.id = ?', b.body.visitId);
    expect(v.price).toBe(230_000);
    // Another client cannot start on this chair and person until the longer visit is over.
    expect(v.seconds).toBeGreaterThanOrEqual(80 * 60);
  });

  it('an incompatible combination is rejected by the server, whichever side names the other', async () => {
    for (const pair of [o('Short nails', 'Matte', 'Chrome'), o('Short nails', 'Chrome', 'Matte'), o('Short nails', 'Long nails')]) {
      expect((await priced(id, pair)).body.code).toBe('options_incompatible');
      expect((await bookDesk(w, at(6, '09:00'), [pick(id, null, pair)])).body.code).toBe('options_incompatible');
    }
    expect((await priced(id, [])).body.code).toBe('option_required');
    expect((await priced(id, o('Short nails', 'opt_unknown'))).body.code).toBe('option_unavailable');
  });

  it('refuses menus that could not be sold', async () => {
    const extra = (x: object) => ({ ...CUT, options: [{ key: 'a', nameId: 'A', nameEn: 'A', priceDelta: 0, minutesDelta: 0, ...x }] });
    const bad: [object, string][] = [
      [{ ...CUT, priceMin: 200_000 }, 'price_order'],
      [{ ...CUT, stages: [{ kind: 'hands_on', nameId: 'a', nameEn: 'a', minutes: 30, needs: [{ kind: 'chair' }] }] }, 'stage_needs_person'],
      [{ ...CUT, stages: [...CUT.stages].reverse() }, 'cleanup_last'],
      [{ ...CUT, stages: [{ ...CUT.stages[0], minutes: 4 }] }, 'duration_range'],
      [extra({ minutesDelta: 5, stageKind: 'rinse' }), 'option_stage_missing'],
      [extra({ priceDelta: -200_000 }), 'option_price_below_zero'],
    ];
    for (const [content, code] of bad) {
      const r = await add('tidak-jadi', content);
      expect([r.status, r.body.code]).toEqual([422, code]);
    }
  });
});

describe('TBL-027 steps', () => {
  it('during processing the stylist is free while the chair stays occupied, and cleaning blocks the next start', async () => {
    const start = at(8, '10:00');
    expect((await bookDesk(w, start, [pick(w.service.colour, w.staff.rani)])).status).toBe(201);
    const claims = await sql(
      'SELECT r.kind, c.starts, c.ends FROM claims c JOIN resources r ON r.id = c.resource_id WHERE c.starts >= ? AND c.starts < ? ORDER BY r.kind, c.starts',
      start,
      start + 7200,
    );
    const min = (kind: string) => claims.filter((c) => c.kind === kind).map((c) => [(c.starts - start) / 60, (c.ends - start) / 60]);
    const covers = (kind: string, minute: number) => min(kind).some(([a = 0, b = 0]) => a <= minute && minute < b);
    expect([covers('person', 15), covers('person', 45), covers('person', 65)]).toEqual([true, false, true]);
    expect([covers('chair', 45), covers('chair', 95), covers('chair', 100)]).toEqual([true, true, false]);
    // With the other chair taken all day, the first free start is after cleaning, not after the client leaves.
    await w.owner.post(`/v1/branches/${w.branch}/blocks`, { resourceId: w.unit.chair2, kind: 'manual', starts: at(8, '09:00'), ends: at(8, '18:00'), reason: 'Rusak' });
    expect((await bookDesk(w, start + 90 * 60, [pick(w.service.cut, w.staff.mira)])).status).toBe(409);
    expect((await bookDesk(w, start + 105 * 60, [pick(w.service.cut, w.staff.mira)])).status).toBe(201);
  });
});

describe('TBL-028 prices', () => {
  it('a range or a consultation is shown as such and booked with its full extent', async () => {
    const range = (await add('rentang', { ...CUT, nameEn: 'Range', priceType: 'range', priceMin: 100_000, priceMax: 250_000 }, { publishAt: 0 })).body.id;
    const talk = (await add('konsultasi', { ...CUT, nameEn: 'Talk', priceType: 'consultation', priceMin: 0, priceMax: 0 }, { publishAt: 0 })).body.id;
    expect(await onSite(range)).toMatchObject({ priceType: 'range', priceMin: 100_000, priceMax: 250_000 });
    expect(await onSite(talk)).toMatchObject({ priceType: 'consultation' });
    await w.owner.put(`/v1/branches/${w.branch}/team/${w.staff.rani}/skills`, {
      skills: [range, w.service.cut, w.service.colour].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })),
    });
    const b = await bookDesk(w, at(9, '10:00'), [pick(range)]);
    const [v] = await sql('SELECT price, price_max FROM visit_items WHERE visit_id = ?', b.body.visitId);
    expect(v).toEqual({ price: 100_000, price_max: 250_000 });
  });
});

describe('TBL-030 menu versions', () => {
  it('the database refuses to edit a published version', async () => {
    const [v] = await sql("SELECT id FROM service_versions WHERE state = 'published' AND service_id = ?", w.service.colour);
    await expect(sql('UPDATE service_stages SET minutes = 1 WHERE service_version_id = ?', v.id)).rejects.toThrow(/version_immutable/);
    await expect(sql('DELETE FROM service_options WHERE service_version_id = ?', v.id)).rejects.toThrow(/version_immutable/);
    expect(COLOUR.priceMin).toBe((await onSite(w.service.colour)).priceMin);
  });

  it('a change effective tomorrow does not rewrite an earlier appointment or today’s menu', async () => {
    const before = await bookOnline(w, await guest(), at(10, '10:00'), [pick(w.service.cut)]);
    expect(before.status).toBe(201);
    const frozen = () => sql('SELECT service_version_id, price, price_max, title_en FROM visit_items WHERE visit_id = ?', before.body.visitId);
    const was = await frozen();
    const next = { ...CUT, nameEn: 'Signature haircut', priceMin: 220_000, priceMax: 220_000 };
    const tomorrow = at(1, '00:00');
    expect((await w.owner.post(`/v1/services/${w.service.cut}/versions`, { content: next, publishAt: tomorrow })).body.effectiveAt).toBe(tomorrow);
    expect(await onSite(w.service.cut)).toMatchObject({ name: { en: 'Haircut' }, priceMin: 180_000 });
    expect((await inMenu(w.service.cut)).versions.map((v: any) => [v.number, v.state, v.effectiveAt! > now()])).toEqual([
      [2, 'published', true],
      [1, 'published', false],
    ]);

    // The day arrives.
    const slot = at(10, '13:00');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((tomorrow + 9 * 3600) * 1000);
    await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
    expect(await onSite(w.service.cut)).toMatchObject({ name: { en: 'Signature haircut' }, priceMin: 220_000 });
    expect(await frozen()).toEqual(was);
    expect(was[0]).toMatchObject({ price: 180_000, title_en: 'Haircut' });
    const after = await bookDesk(w, slot, [pick(w.service.cut)]);
    vi.useRealTimers();
    expect((await sql('SELECT price FROM visit_items WHERE visit_id = ?', after.body.visitId))[0].price).toBe(220_000);
  });
});
