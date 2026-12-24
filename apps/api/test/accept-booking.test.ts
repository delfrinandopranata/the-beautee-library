import { dayBounds } from '@tbl/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { begin, booked, finish, ok, openDay, pass, publishForm, question, requireForms, work } from './care-helpers.ts';
import { draft, issue, openDrawer, payCash, sale, url } from './finance-helpers.ts';
import { at, bookDesk, bookOnline, CUT, contact, day, guest, key, now, pick, sql, type World, world, ZONE } from './helpers.ts';

let w: World;
let extra: { nails: string; fringe: string; facial: string; balayage: string };
let option: Record<string, string>;
const person = { kind: 'person' };
const stage = (kind: string, minutes: number, needs: object[]) => ({ kind, nameId: kind, nameEn: kind, minutes, needs });
const content = (name: string, price: number, stages: object[], more: object = {}) => ({
  nameId: name,
  nameEn: name,
  priceType: 'fixed',
  priceMin: price,
  priceMax: price,
  stages,
  ...more,
});

beforeAll(async () => {
  openDay();
  w = await world();
  const category = (await sql('SELECT id FROM categories LIMIT 1'))[0].id;
  const service = async (slug: string, body: object) => {
    const s = ok(await w.owner.post('/v1/services', { slug, categoryId: category, branchIds: [w.branch], content: body }));
    ok(await w.owner.post(`/v1/services/${s.id}/publish`, { versionId: s.versionId }));
    return s.id as string;
  };
  extra = {
    nails: await service(
      'kuku-gel',
      content('Gel nails', 200_000, [stage('prep', 5, [person]), stage('hands_on', 55, [person])], {
        options: [
          { key: 'removal', nameId: 'Lepas gel', nameEn: 'Gel removal', priceDelta: 60_000, minutesDelta: 30, stageKind: 'prep', excludes: ['refill'] },
          { key: 'refill', nameId: 'Isi ulang', nameEn: 'Refill', priceDelta: 40_000, minutesDelta: 0 },
        ],
      }),
    ),
    fringe: await service('poni', content('Fringe trim', 50_000, [stage('hands_on', 20, [person, { kind: 'chair' }])])),
    facial: await service('facial', content('Facial', 250_000, [stage('hands_on', 60, [person, { kind: 'room' }])])),
    balayage: await service('balayage', content('Balayage', 1_500_000, [stage('hands_on', 60, [person, { kind: 'chair' }])], { priceType: 'range', priceMax: 2_000_000 })),
  };
  option = Object.fromEntries((await sql('SELECT o.id, o.name_en FROM service_options o')).map((o) => [o.name_en, o.id]));
  ok(await w.owner.post(url(w, 'units'), { kind: 'room', name: 'Ruang 1' }));
  for (const s of [w.staff.rani, w.staff.mira])
    ok(
      await w.owner.put(url(w, `team/${s}/skills`), {
        skills: [...Object.values(w.service), ...Object.values(extra)].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })),
      }),
    );
  await openDrawer(w);
});

const quote = (selections: object[], n: number) => w.desk.ask('/v1/availability', { branchId: w.branch, selections, date: day(n) });
const starts = async (selections: object[], n: number): Promise<number[]> => ok(await quote(selections, n)).slots.map((s: any) => s.start);
const closeChair = async (n: number) =>
  ok(await w.manager.post(url(w, 'blocks'), { resourceId: w.unit.chair2, kind: 'maintenance', starts: at(n, '09:00'), ends: at(n, '18:00'), reason: 'Rusak' }));
const rows = async () => (await sql('SELECT (SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM visit_items) AS items, (SELECT COUNT(*) FROM claims) AS claims'))[0];
const termsOf = async (visitId: string) => (await sql("SELECT document FROM consents WHERE visit_id = ? AND purpose = 'terms'", visitId)).map((c) => c.document);

describe('variations', () => {
  it('nail removal adds its time and price, and the server refuses it together with a refill (TBL-023)', async () => {
    const plain = [pick(extra.nails, w.staff.rani)];
    const removal = [pick(extra.nails, w.staff.rani, [option['Gel removal'] as string])];
    const both = [pick(extra.nails, w.staff.rani, [option['Gel removal'] as string, option.Refill as string])];
    const [a, b] = [ok(await quote(plain, 2)).quote, ok(await quote(removal, 2)).quote];
    expect([a.total, a.minutes, b.total, b.minutes]).toEqual([200_000, 60, 260_000, 90]);
    const made = ok(await bookOnline(w, await guest(), at(2, '09:00'), removal));
    expect((await sql('SELECT quote_total, ends - starts AS seconds FROM visits WHERE id = ?', made.visitId))[0]).toEqual({ quote_total: 260_000, seconds: 90 * 60 });
    // The person is really reserved for the extra half hour.
    const free = await starts(plain, 2);
    expect(free).not.toContain(at(2, '10:00'));
    expect(free).toContain(at(2, '10:30'));
    const before = await rows();
    for (const r of [await quote(both, 3), await bookDesk(w, at(3, '09:00'), both)]) expect([r.status, r.body.code]).toEqual([422, 'options_incompatible']);
    expect(await rows()).toEqual(before);
  });
});

describe('stages', () => {
  it('clean-up of a chair blocks the next start, which is allowed as soon as it ends (TBL-027)', async () => {
    await closeChair(4);
    ok(await bookDesk(w, at(4, '09:00'), [pick(w.service.cut, w.staff.rani)]));
    // The haircut ends at 10:00 and the chair is clean at 10:10. Mira is free all day.
    const next = [pick(extra.fringe, w.staff.mira)];
    expect(await starts([pick(extra.nails, w.staff.mira)], 4)).toContain(at(4, '10:00'));
    const free = await starts(next, 4);
    expect(free).not.toContain(at(4, '10:00'));
    expect(free).toContain(at(4, '10:15'));
    expect((await bookDesk(w, at(4, '10:05'), next)).status).toBe(409);
    expect((await bookDesk(w, at(4, '10:10'), next)).status).toBe(201);
  });

  it('during processing the stylist can serve someone else while the chair stays taken (TBL-027)', async () => {
    const fringe = [pick(extra.fringe, w.staff.rani)];
    for (const n of [5, 6]) ok(await bookDesk(w, at(n, '09:00'), [pick(w.service.colour, w.staff.rani)], { pins: [w.unit.chair1] }));
    // Colour is applied until 09:30, develops until 10:00 and is then rinsed.
    const free = await starts(fringe, 5);
    expect(free).toContain(at(5, '09:30'));
    expect(free).not.toContain(at(5, '09:15'));
    expect(free).not.toContain(at(5, '09:45'));
    const inside = ok(await bookDesk(w, at(5, '09:30'), fringe));
    const claims = await sql('SELECT resource_id FROM claims WHERE visit_id = ?', inside.visitId);
    expect(claims.map((c) => c.resource_id).sort()).toEqual([w.staff.rani, w.unit.chair2].sort());
    // With no other chair the same free stylist cannot take anyone.
    await closeChair(6);
    expect((await bookDesk(w, at(6, '09:30'), fringe)).status).toBe(409);
    expect(await starts(fringe, 6)).toContain(at(6, '10:45'));
  });
});

describe('itineraries', () => {
  it('writes no visit, item or claim when the room of the second service is taken (TBL-035)', async () => {
    const both = (a: string, b: string) => [pick(w.service.cut, a), pick(extra.facial, b)];
    ok(await bookDesk(w, at(7, '10:30'), [pick(extra.facial, w.staff.mira)]));
    const before = await rows();
    // The haircut alone fits at 09:00. Only the room, wanted from 10:05, is missing.
    expect(await starts([pick(w.service.cut, w.staff.rani)], 7)).toContain(at(7, '09:00'));
    const desk = await bookDesk(w, at(7, '09:00'), both(w.staff.rani, w.staff.rani));
    expect([desk.status, desk.body.code]).toEqual([409, 'slot_unavailable']);
    expect((await bookOnline(w, await guest(), at(7, '09:00'), both(w.staff.rani, w.staff.rani))).status).toBe(409);
    expect(await rows()).toEqual(before);
    expect((await bookDesk(w, at(7, '12:00'), both(w.staff.rani, w.staff.rani))).status).toBe(201);
  });

  it('two itineraries that race for one room leave exactly one whole visit (TBL-035)', async () => {
    const before = await rows();
    const race = await Promise.all(
      [w.staff.rani, w.staff.mira].map((s) => bookDesk(w, at(8, '09:00'), [pick(w.service.cut, s), pick(extra.facial, s)], { contact: contact(`Tamu ${s}`) })),
    );
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = race.find((r) => r.status === 201)?.body.visitId;
    const own = (await sql('SELECT COUNT(*) AS n FROM claims WHERE visit_id = ?', winner))[0].n;
    expect(own).toBeGreaterThanOrEqual(4);
    expect(await rows()).toEqual({ visits: before.visits + 1, items: before.items + 2, claims: before.claims + own });
  });
});

describe('prices', () => {
  it('a starting price is never the final charge, and a revised amount replaces what was approved before (TBL-028)', async () => {
    const v = await booked(w, at(0, '10:00'), [pick(extra.balayage, w.staff.rani)]);
    const s = await begin(w, w.rani, v);
    expect(s.price).toEqual({ total: 1_500_000, max: 2_000_000, state: 'estimate' });
    // All the work is done, and still nobody can finish the visit or bill the starting price.
    await expect(finish(w.rani, v)).rejects.toThrow('price_not_agreed');
    const bill = ok(await w.desk.post(url(w, 'sales'), { visitId: v.id }));
    const tryIssue = async () => {
      const d = await sale(w, bill.id);
      const r = await w.desk.post(url(w, `sales/${bill.id}/issue`), { version: d.version, total: d.totals.total });
      expect(r.status).toBe(409);
      return d.blockers;
    };
    expect(await tryIssue()).toContain('price_not_agreed');

    const offer = async (price: number) =>
      ok(await w.rani.post(`${v.care}/changes`, { type: 'price', itemId: s.items[0].id, price, minutes: 0, note: 'Rambut lebih tebal', version: (await work(w.rani, v)).version }))
        .id;
    const answer = (changeId: string, decision: string) => v.client.post(`${v.own}/changes/${changeId}`, { decision }, key());
    const total = async () => (await sql('SELECT quote_total, quote_max, price_state FROM visits WHERE id = ?', v.id))[0];
    const [first, rival] = [await offer(1_600_000), await offer(1_700_000)];
    expect(await total()).toEqual({ quote_total: 1_500_000, quote_max: 2_000_000, price_state: 'estimate' });
    ok(await answer(first, 'accept'));
    expect(await total()).toEqual({ quote_total: 1_600_000, quote_max: 1_600_000, price_state: 'agreed' });
    // The other amount was worked out from the old price and can no longer be approved.
    expect((await answer(rival, 'accept')).body.code).toBe('already_decided');
    expect(await total()).toMatchObject({ quote_total: 1_600_000 });

    // A new amount reopens the question: the earlier approval no longer lets the visit finish or be billed.
    const revised = await offer(1_900_000);
    expect((await w.rani.post(`${v.care}/complete`, { version: (await work(w.rani, v)).version })).body.code).toBe('extra_open');
    expect(await tryIssue()).toContain('change_undecided');
    ok(await answer(revised, 'accept'));
    expect((await answer(first, 'accept')).body.code).toBe('already_decided');
    ok(await w.rani.post(`${v.care}/complete`, { version: (await work(w.rani, v)).version }));
    const ready = await sale(w, bill.id);
    expect([ready.blockers, ready.lines.map((l: any) => l.amount)]).toEqual([[], [1_900_000]]);
    expect((await issue(w, ready)).due).toBe(1_900_000);
  });
});

describe('groups', () => {
  it('the coordinator sees times and charges, but no guest’s photo or consultation answers (TBL-040)', async () => {
    ok(await w.owner.put(url(w, 'features'), { feature: 'photos', enabled: true }));
    const template = await publishForm(w, 'group-check', [question('allergy', { flag: ['yes'] }), { ...question('which'), type: 'text' }]);
    await requireForms(w, extra.fringe, [{ formKey: 'group-check', validDays: 0 }]);
    const start = now() + 3 * 3600;
    const members = [w.staff.mira, w.staff.rani].map((s, i) => ({ selections: [pick(extra.fringe, s)], start, contact: contact(`Tamu ${i + 1}`) }));
    const made = ok(await w.desk.post(url(w, 'parties'), { name: 'Pernikahan', members, payer: 0, allowPartial: false, termsExplained: true }));
    const { id, token } = made.visits[1];
    const client = await guest();
    client.visitToken = token;
    const v = { id, code: '', client, care: url(w, `care/visits/${id}`), own: `/v1/visits/${id}/care` };
    ok(await client.post(`${v.own}/forms`, { templateId: template, answers: { allergy: 'yes', which: 'Lateks rahasia' } }));
    ok(await client.post(`${v.own}/consents`, { purpose: 'private_photo', granted: true, document: 'private_photo:1' }));
    const intakes = ok(await w.rani.get(`${v.care}/intakes`)).intakes;
    expect(JSON.stringify(intakes)).toContain('Lateks rahasia');
    ok(await w.desk.post(url(w, `visits/${id}/arrive`), { verified: 'code' }));
    const photo = ok(await w.rani.post(`${v.care}/photos`, { kind: 'before', data: JPEG })).id;
    const [stored] = await sql('SELECT id, storage_key FROM photos WHERE visit_id = ?', id);
    expect(stored.id).toBe(photo);

    const coordinator = await guest();
    coordinator.visitToken = made.token;
    const seen = ok(await coordinator.get('/v1/party-link'));
    expect(seen.visits.map((x: any) => [x.guest, x.starts, x.total])).toEqual([
      ['Tamu 1', start, 50_000],
      ['Tamu 2', start, 50_000],
    ]);
    expect(seen.total).toBe(100_000);
    for (const secret of ['Lateks', 'allergy', 'photo', photo, stored.storage_key]) expect(JSON.stringify(seen)).not.toContain(secret);
    // The group link opens neither the guest's own page nor the picture.
    expect(ok(await client.get(v.own)).forms).toHaveLength(1);
    expect((await coordinator.get(v.own)).status).toBe(404);
    expect((await w.rani.get(url(w, `care/photos/${photo}/file`))).status).toBe(200);
    expect((await coordinator.get(url(w, `care/photos/${photo}/file`))).status).toBe(401);
  });
});

describe('versions', () => {
  it('terms and prices from tomorrow leave earlier visits, their invoice and the accepted words as they were (TBL-030)', async () => {
    const me = await guest();
    const later = ok(await bookOnline(w, me, at(2, '16:00'), [pick(w.service.cut, w.staff.mira)]));
    const done = await booked(w, now(), [pick(w.service.cut, w.staff.mira)]);
    await begin(w, w.mira, done);
    await finish(w.mira, done);
    const invoice = (await draft(w, {}, done.id)).id;
    await issue(w, await sale(w, invoice));
    await payCash(w, invoice);
    const facts = async () => ({
      invoice: await sql('SELECT * FROM invoices WHERE id = ?', invoice),
      lines: await sql('SELECT * FROM invoice_lines WHERE invoice_id = ?', invoice),
      visits: await sql('SELECT id, starts, ends, quote_total, policy_id FROM visits WHERE id IN (?, ?) ORDER BY id', done.id, later.visitId),
      items: await sql('SELECT * FROM visit_items WHERE visit_id IN (?, ?) ORDER BY id', done.id, later.visitId),
      consents: [await termsOf(done.id), await termsOf(later.visitId)],
      pages: (await Promise.all([done.client, me].map((c) => c.get('/v1/visit-link')))).map((r) => ok(r)).map((x: any) => [x.items, x.total, x.policy]),
    });
    const before = await facts();
    expect(before.lines).toMatchObject([{ title_en: 'Haircut', amount: 180_000 }]);
    expect(before.consents[1]).toEqual([expect.stringMatching(/^policy:pol_\w+\nKetentuan pemesanan\.$/)]);
    expect(before.pages[1]).toMatchObject([[{ title: { en: 'Haircut' } }], 180_000, { rules: { lateCancelFeeBps: 5000 }, terms: { en: 'Booking terms.' } }]);

    const tomorrow = dayBounds(day(1), ZONE).start;
    const rules = { freeCancelMinutes: 2880, lateCancelFeeBps: 10_000, noShowFeeBps: 10_000, graceMinutes: 0, depositBps: 0, depositThreshold: 0 };
    ok(await w.owner.post(url(w, 'policies'), { rules, termsId: 'Ketentuan baru.', termsEn: 'New terms.', effectiveAt: tomorrow }));
    const version = ok(
      await w.owner.post(`/v1/services/${w.service.cut}/versions`, { content: { ...CUT, nameId: 'Potong baru', nameEn: 'New cut', priceMin: 220_000, priceMax: 220_000 } }),
    );
    ok(await w.owner.post(`/v1/services/${w.service.cut}/publish`, { versionId: version.versionId ?? version.id, effectiveAt: tomorrow }));
    const offered = async () => {
      const c = ok(await (await guest()).get('/v1/catalog?branch=kemang'));
      const s = c.services.find((x: any) => x.id === w.service.cut);
      return [s.name.en, s.priceMin, c.policy.terms.en];
    };
    expect(await offered()).toEqual(['Haircut', 180_000, 'Booking terms.']);
    expect(await facts()).toEqual(before);

    pass(24 * 60);
    expect(await offered()).toEqual(['New cut', 220_000, 'New terms.']);
    expect(await facts()).toEqual(before);
    // Thirty hours ahead is free under the accepted terms and late under the new ones.
    expect(ok(await me.get('/v1/visit-link')).cancellation).toMatchObject({ late: false, fee: 0 });
  });
});

describe('retirement', () => {
  it('a retired service cannot be sold online or at the desk, and old visits keep title, price and terms (TBL-022)', async () => {
    await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
    const colour = [pick(w.service.colour, w.staff.rani)];
    const me = await guest();
    const old = ok(await bookOnline(w, me, at(9, '09:00'), colour));
    const shopper = await guest();
    const open = ok(await shopper.ask('/v1/availability', { branchId: w.branch, selections: colour, date: day(9) }));
    const page = async () => {
      const { items, total, policy } = ok(await me.get('/v1/visit-link'));
      return { items, total, policy, accepted: await termsOf(old.visitId) };
    };
    const before = await page();
    expect(before).toMatchObject({ items: [{ title: { id: 'Warna rambut', en: 'Hair colour' }, price: 300_000 }], total: 300_000, policy: { terms: { en: 'New terms.' } } });
    expect(before.accepted).toEqual([expect.stringContaining('Ketentuan baru.')]);
    const sold = async () => (await sql('SELECT COUNT(*) AS n FROM visit_items WHERE service_id = ?', w.service.colour))[0].n;
    const count = await sold();

    ok(await w.manager.patch(`/v1/services/${w.service.colour}`, { status: 'retired' }));
    const listed = ok(await shopper.get('/v1/catalog?branch=kemang')).services.map((s: any) => s.id);
    expect(listed).toContain(w.service.cut);
    expect(listed).not.toContain(w.service.colour);
    const refused = [
      await shopper.ask('/v1/availability', { branchId: w.branch, selections: colour, date: day(9) }),
      // A price that was quoted just before does not get around it.
      await shopper.post('/v1/holds', { branchId: w.branch, quoteId: open.quote.id, offerId: open.slots.at(-1).offerId }),
      await bookDesk(w, at(9, '14:00'), colour),
    ];
    expect(refused.map((r) => r.body.code)).toEqual(['service_unavailable', 'service_unavailable', 'service_unavailable']);
    expect(await sold()).toBe(count);
    expect(await page()).toEqual(before);
    expect(ok(await w.desk.get(url(w, `visits/${old.visitId}`))).items[0].title.en).toBe('Hair colour');
  });
});

// A complete 1×1 JPEG without metadata.
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const JPEG = btoa(
  String.fromCharCode(
    ...[0xff, 0xd8, ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), ...segment(0xdb, Array(65).fill(1))],
    ...[...segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]), ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9],
  ),
);
