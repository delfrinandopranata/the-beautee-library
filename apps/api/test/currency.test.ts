import { beforeAll, describe, expect, it } from 'vitest';
import { at, bookDesk, CUT, contact, guest, pick, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world({ depositThreshold: 100_000 });
});
const ok = (r: { status: number; body: any }) => {
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body;
};
const live = (serviceId: string) =>
  sql(
    "SELECT id, number, price_min, price_max FROM service_versions WHERE service_id = ? AND state = 'published' AND effective_at <= unixepoch() + 5 ORDER BY effective_at DESC, number DESC LIMIT 1",
    serviceId,
  ).then((r) => r[0]);

describe('TBL-005 the currency of the salon', () => {
  it('is the owner’s choice, from the currencies the app can count in', async () => {
    expect((await w.manager.put('/v1/currency', { currency: 'MYR' })).status).toBe(403);
    expect((await w.owner.put('/v1/currency', { currency: 'USD' })).status).toBe(422);
    expect((await w.owner.get('/v1/session')).body.currency).toBe('IDR');
  });

  it('keeps the number of every price, publishes it again and leaves the earlier version alone', async () => {
    const before = await live(w.service.cut);
    const options = await sql('SELECT name_en, price_delta FROM service_options WHERE service_version_id = ? ORDER BY sort', before.id);
    const stages = await sql('SELECT seq, kind, minutes, needs FROM service_stages WHERE service_version_id = ? ORDER BY seq', before.id);
    ok(await w.owner.put('/v1/currency', { currency: 'MYR' }));
    const after = await live(w.service.cut);
    expect(after).toMatchObject({ number: before.number + 1, price_min: before.price_min * 100, price_max: before.price_max * 100 });
    expect(await sql('SELECT price_min FROM service_versions WHERE id = ?', before.id)).toEqual([{ price_min: before.price_min }]);
    expect(await sql('SELECT name_en, price_delta FROM service_options WHERE service_version_id = ? ORDER BY sort', after.id)).toEqual(
      options.map((o: any) => ({ ...o, price_delta: o.price_delta * 100 })),
    );
    expect(await sql('SELECT seq, kind, minutes, needs FROM service_stages WHERE service_version_id = ? ORDER BY seq', after.id)).toEqual(stages);
    // Options that cannot go together still point at each other, not at those of the old version.
    const refs = await sql(
      `SELECT COUNT(*) AS n FROM service_options o JOIN service_versions v ON v.id = o.service_version_id, json_each(o.excludes) x
       WHERE v.number > 1 AND x.value NOT IN (SELECT id FROM service_options y WHERE y.service_version_id = o.service_version_id)`,
    );
    expect(refs[0].n).toBe(0);
    const terms = ok(await w.owner.get(`/v1/branches/${w.branch}/settings`)).policies;
    expect(terms[0].rules.depositThreshold).toBe(10_000_000);
  });

  it('never leaves a price in the old unit when drafts are published at the same moment', async () => {
    const [{ id: categoryId }] = await sql('SELECT id FROM categories');
    const from = ok(await w.owner.get('/v1/session')).currency;
    const drafts: any[] = [];
    for (let i = 0; i < 6; i++) drafts.push(ok(await w.manager.post('/v1/services', { slug: `bersamaan-${i}`, categoryId, branchIds: [w.branch], content: CUT })));
    const state = "SELECT s.slug, v.price_min FROM service_versions v JOIN services s ON s.id = v.service_id WHERE s.slug LIKE 'bersamaan-%'";
    const before = (await sql(state))[0].price_min;
    const to = from === 'MYR' ? 'IDR' : 'MYR';
    const [change] = await Promise.all([
      w.owner.put('/v1/currency', { currency: to }),
      ...drafts.map((d) => w.manager.post(`/v1/services/${d.id}/publish`, { versionId: d.versionId })),
    ]);
    // Either nothing changed and the owner is asked to try again, or every price on sale has the new unit.
    const wanted = change.status === 200 ? (to === 'MYR' ? before * 100 : before / 100) : before;
    if (change.status !== 200) expect(change.body.code).toBe('stale_version');
    for (const d of drafts) expect((await live(d.id)).price_min).toBe(wanted);
    if (change.status === 200) ok(await w.owner.put('/v1/currency', { currency: from }));
  });

  it('is told to guests with the menu, search engines and every outlet', async () => {
    const g = await guest();
    const menu = ok(await g.get('/v1/catalog?branch=kemang'));
    expect(menu.branch.currency).toBe('MYR');
    expect(ok(await g.get('/v1/session')).currency).toBe('MYR');
    expect((await sql('SELECT DISTINCT currency FROM branches')).map((x: any) => x.currency)).toEqual(['MYR']);
    ok(await w.owner.post('/v1/branches', { slug: 'baru', name: 'Baru', timeZone: 'Asia/Kuala_Lumpur' }));
    expect((await sql("SELECT currency FROM branches WHERE slug = 'baru'"))[0].currency).toBe('MYR');
  });

  it('counts in sen through a booking, and is fixed from then on', async () => {
    const s = (await live(w.service.cut)).price_min;
    const v = ok(await bookDesk(w, at(3, '10:00'), [pick(w.service.cut, w.staff.rani)]));
    expect((await sql('SELECT quote_total FROM visits WHERE id = ?', v.visitId))[0].quote_total).toBe(s);
    const refused = await w.owner.put('/v1/currency', { currency: 'IDR' });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('currency_in_use');
    expect((await live(w.service.cut)).price_min).toBe(s);
  });

  it('exports plain numbers with the currency beside them', async () => {
    const day = new Date().toISOString().slice(0, 10);
    ok(
      await w.owner.post(`/v1/branches/${w.branch}/journals`, {
        date: day,
        memo: 'Opening balance',
        entries: [
          { account: '1000', debit: 12_050, credit: 0 },
          { account: '3000', debit: 0, credit: 12_050 },
        ],
      }),
    );
    const file = await w.owner.get(`/v1/branches/${w.branch}/ledger.csv?from=${day}&to=${day}`);
    const text = typeof file.body === 'string' ? file.body : String((file as any).text ?? '');
    expect(text).toContain(',120.5,0,MYR,Opening balance');
  });

  it('finds a Malaysian number however it was written', async () => {
    const name = 'Aisyah Rahman';
    ok(await bookDesk(w, at(3, '13:00'), [pick(w.service.cut, w.staff.rani)], { contact: { ...contact(name), phone: '012-345 6789' } }));
    for (const q of ['+60 12-345 6789', '60123456789', '0123456789']) {
      const found = ok(await w.desk.post(`/v1/branches/${w.branch}/desk/find`, { q }));
      expect(
        found.clients.map((c: any) => c.name),
        q,
      ).toContain(name);
    }
  });
});
