import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { cart, prepaid, storedValue } from './finance-helpers.ts';
import { at, bookDesk, type Client, COLOUR, contact, member, pick, sql, type World, world } from './helpers.ts';
import { feature, ok, url } from './insight-helpers.ts';

let w: World;
let ubudDesk: Client;
let ubudManager: Client;
beforeAll(async () => {
  openDay();
  w = await world();
  ubudDesk = await member('ubuddesk', [{ role: 'reception', branchId: w.other }]);
  ubudManager = await member('ubudmanager', [{ role: 'manager', branchId: w.other }]);
});

describe('ending the account of someone who also works in another outlet', () => {
  it('needs permission in every outlet they work in, whatever roles their account has', async () => {
    const id = ok(await w.owner.post(url(w, 'team'), { name: 'Tari', slug: 'tari' })).id;
    // Rostered in both outlets, while the account only has a role in the first.
    await member('tari', [{ role: 'practitioner', branchId: w.branch }], id);
    ok(await w.owner.post(url(w, `team/${id}/assign`, w.other), { active: true }));
    const leave = (c: Client) => c.post(url(w, `team/${id}/leaving`), { lastDay: '2024-01-01', now: true });
    expect((await leave(w.manager)).status).toBe(403);
    expect(await sql('SELECT s.status, u.status AS account FROM staff s JOIN users u ON u.id = s.user_id WHERE s.id = ?', id)).toEqual([{ status: 'active', account: 'active' }]);
    // Pausing them in one's own outlet stays possible.
    ok(await w.manager.post(url(w, `team/${id}/assign`), { active: false }));
    ok(await w.manager.post(url(w, `team/${id}/assign`), { active: true }));
    ok(await leave(w.owner));
  });

  it('is up to one manager when both outlets are theirs, or the other one no longer uses the person', async () => {
    const both = await member('both', [
      { role: 'manager', branchId: w.branch },
      { role: 'manager', branchId: w.other },
    ]);
    const hire = async (name: string) => {
      const id = ok(await w.owner.post(url(w, 'team'), { name, slug: name.toLowerCase() })).id;
      ok(await w.owner.post(url(w, `team/${id}/assign`, w.other), { active: true }));
      return id;
    };
    const [a, b] = [await hire('Wulan'), await hire('Yanti')];
    ok(await both.post(url(w, `team/${a}/leaving`), { lastDay: '2024-01-01', now: true }));
    ok(await w.owner.post(url(w, `team/${b}/assign`, w.other), { active: false }));
    ok(await w.manager.post(url(w, `team/${b}/leaving`), { lastDay: '2024-01-01', now: true }));
  });
});

describe('a client id from another outlet', () => {
  let stranger: string;
  const PHONE = '+62 813 7777 0001';
  const person = () => ({ clientId: stranger, contact: null });
  const cut = () => [pick(w.service.cut)];
  const ubud = (path: string) => url(w, path, w.other);
  /** Every way the desk can attach a client. */
  const ways = (): [string, () => Promise<{ status: number; body: any }>][] => [
    ['booking', () => ubudDesk.post(ubud('visits'), { selections: cut(), start: at(5, '10:00'), ...person(), source: 'reception', termsExplained: true })],
    [
      'group',
      () =>
        ubudDesk.post(ubud('parties'), {
          name: 'Keluarga',
          members: [person(), { clientId: null, contact: contact('Tamu') }].map((m, i) => ({ ...m, selections: cut(), start: at(5, `1${1 + i * 2}:00`) })),
          payer: null,
          allowPartial: false,
          termsExplained: true,
        }),
    ],
    [
      'repeat',
      () =>
        ubudDesk.post(ubud('series'), {
          selections: cut(),
          everyDays: 7,
          occurrences: [
            { index: 0, start: at(6, '10:00') },
            { index: 1, start: at(13, '10:00') },
          ],
          ...person(),
          termsExplained: true,
        }),
    ],
    [
      'waiting list',
      () =>
        ubudDesk.post(ubud('waitlist'), {
          selections: cut(),
          dateFrom: new Date((at(8, '12:00') as number) * 1000).toISOString().slice(0, 10),
          dateTo: new Date((at(9, '12:00') as number) * 1000).toISOString().slice(0, 10),
          ...person(),
          contactOk: true,
        }),
    ],
    [
      'sale',
      async () => {
        const id = ok(await ubudDesk.post(ubud('sales'), { visitId: null })).id;
        return ubudDesk.put(ubud(`sales/${id}/cart`), { ...cart({ clientId: stranger }), version: 1 });
      },
    ],
    ['credit', () => ubudManager.post(ubud('credits'), { clientId: stranger, amount: 1000, reason: 'Maaf' })],
    ['prepaid value', () => ubudDesk.get(ubud(`prepaid/${stranger}`))],
  ];

  beforeAll(async () => {
    const v = ok(await bookDesk(w, at(4, '09:00'), [pick(w.service.cut)], { contact: { ...contact('Kemuning'), phone: PHONE } }));
    stranger = (await sql('SELECT client_id FROM visits WHERE id = ?', v.visitId))[0].client_id;
    for (const [kind, name] of [
      ['chair', 'Kursi U'],
      ['chair', 'Kursi V'],
    ])
      ok(await w.owner.post(ubud('units'), { kind, name }));
    const s = ok(await w.owner.post(ubud('team'), { name: 'Komang', slug: 'komang' })).id;
    ok(await w.owner.put(ubud(`team/${s}/skills`), { skills: [{ serviceId: w.service.cut, validFrom: '2024-01-01' }] }));
    ok(await w.owner.put(ubud(`team/${s}/roster`), { from: '2024-01-01', rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts: 540, ends: 1080 })) }));
    await feature(w, 'stored_value', true, w.other);
  });

  it('is refused everywhere the desk can name a client', async () => {
    const before = await sql('SELECT (SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM waitlist) AS waiting, (SELECT COUNT(*) FROM credit_accounts) AS credit');
    for (const [name, run] of ways()) expect([name, (await run()).status]).toEqual([name, 404]);
    expect(await sql('SELECT (SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM waitlist) AS waiting, (SELECT COUNT(*) FROM credit_accounts) AS credit')).toEqual(
      before,
    );
  });

  it('works once the desk has found them by their full phone number, and that is recorded', async () => {
    const found = ok(await ubudDesk.ask(ubud('desk/find'), { q: '0813 7777 0001' })).clients;
    expect(found).toMatchObject([{ id: stranger, here: false }]);
    const welcome = (phone: string, c = ubudDesk) => c.post(ubud(`desk/clients/${stranger}/welcome`), { phone });
    // Another number, a part of it, or no right to work at this desk opens nothing.
    for (const phone of ['+62 813 7777 0002', '7777 0001', '']) expect((await welcome(phone)).status).not.toBe(200);
    expect((await welcome(PHONE, w.desk)).status).toBe(403);
    expect((await welcome(PHONE, w.finance)).status).toBe(403);
    ok(await welcome('0813 7777 0001'));
    ok(await welcome('0813 7777 0001'));
    expect(await sql('SELECT branch_id, how FROM client_outlets WHERE client_id = ?', stranger)).toEqual([{ branch_id: w.other, how: 'phone' }]);
    const audit = await sql("SELECT actor, branch_id, detail FROM audit WHERE action = 'client.welcome' AND target = ?", stranger);
    expect(audit[0]).toEqual({ actor: 'staff:usr_ubuddesk', branch_id: w.other, detail: '{"how":"phone"}' });
    expect(ok(await ubudDesk.ask(ubud('desk/find'), { q: '0813 7777 0001' })).clients).toMatchObject([{ id: stranger, here: true }]);
    for (const [name, run] of ways()) expect([name, (await run()).status < 300]).toEqual([name, true]);
  });

  it('is not needed for someone who registered and has not visited yet', async () => {
    const c = await account('Pendaftar');
    ok(
      await ubudDesk.post(ubud('waitlist'), {
        selections: cut(),
        dateFrom: new Date((at(8, '12:00') as number) * 1000).toISOString().slice(0, 10),
        dateTo: new Date((at(9, '12:00') as number) * 1000).toISOString().slice(0, 10),
        clientId: c.clientId,
        contact: null,
        contactOk: true,
      }),
    );
  });
});

describe('what applies in every outlet', () => {
  const member365 = { kind: 'membership', nameId: 'Anggota', nameEn: 'Member', price: 500_000, periodDays: 365, serviceDiscountBps: 1000, termsId: 'Syarat', termsEn: 'Terms' };
  it('a draft of a package is only changed by someone who manages it wherever it is meant for', async () => {
    const pack = { kind: 'package', nameId: 'Paket', nameEn: 'Package', price: 300_000, serviceIds: [w.service.cut], visits: 3, validDays: 90 };
    const id = ok(await w.owner.post('/v1/plans', { ...pack, branchIds: [w.branch, w.other] })).id;
    const change = (c: Client, extra: object) => c.put(`/v1/plans/${id}`, { ...pack, branchIds: [w.branch], ...extra });
    expect((await change(w.manager, {})).status).toBe(403);
    expect((await change(w.owner, { serviceIds: ['svc_none'] })).status).toBe(422);
    ok(await change(w.owner, { visits: 5 }));
    ok(await change(w.manager, { visits: 6 }));
    expect(ok(await w.manager.get('/v1/plans')).packages.find((p: any) => p.id === id)).toMatchObject({ visits: 6, branchIds: [w.branch], state: 'draft' });
    expect((await w.owner.put(`/v1/plans/${id}`, member365)).status).toBe(404);
  });

  it('a membership plan is created and changed only by someone who manages plans in all of them', async () => {
    expect((await w.manager.post('/v1/plans', member365)).status).toBe(403);
    const id = ok(await w.owner.post('/v1/plans', member365)).id;
    const state = (c: Client, s: string) => c.post(`/v1/plans/${id}/state`, { kind: 'membership', state: s });
    expect((await state(w.manager, 'active')).status).toBe(403);
    // A draft is corrected in place, and what has been on sale is not.
    expect((await w.manager.put(`/v1/plans/${id}`, { ...member365, price: 1 })).status).toBe(403);
    ok(await w.owner.put(`/v1/plans/${id}`, { ...member365, price: 450_000 }));
    expect(ok(await w.owner.get('/v1/plans')).memberships.find((m: any) => m.id === id).price).toBe(450_000);
    ok(await state(w.owner, 'active'));
    expect((await w.owner.put(`/v1/plans/${id}`, member365)).body.code).toBe('plan_on_sale');
    expect((await state(w.manager, 'retired')).status).toBe(403);
    expect(ok(await w.manager.get('/v1/plans')).everywhere).toBe(false);
    const all = await member('allplans', [
      { role: 'manager', branchId: w.branch },
      { role: 'manager', branchId: w.other },
    ]);
    expect(ok(await all.get('/v1/plans')).everywhere).toBe(true);
    ok(await state(all, 'retired'));
  });

  it('a manager of one outlet still sells the membership there', async () => {
    await storedValue(w, true);
    const id = ok(await w.owner.post('/v1/plans', member365)).id;
    ok(await w.owner.post(`/v1/plans/${id}/state`, { kind: 'membership', state: 'active' }));
    const s = ok(await w.manager.post(url(w, 'sales'), { visitId: null })).id;
    expect(ok(await w.manager.put(url(w, `sales/${s}/cart`), { ...cart({ lines: [prepaid('membership', id)] }), version: 1 })).lines).toHaveLength(1);
  });

  it('a service sold in several outlets is edited only by someone who manages the menu in all of them', async () => {
    const path = `/v1/services/${w.service.colour}`;
    const before = await sql('SELECT status, version, category_id FROM services WHERE id = ?', w.service.colour);
    for (const r of [
      await w.manager.post(`${path}/versions`, { content: { ...COLOUR, priceMin: 1000, priceMax: 1000 }, publishAt: 0 }),
      await w.manager.post(`${path}/publish`, { versionId: 'sv_x' }),
      await w.manager.post(`${path}/drafts/sv_x/discard`),
      await w.manager.patch(path, { status: 'retired' }),
      await w.manager.patch(path, { categoryId: 'cat_x' }),
    ])
      expect(r.status).toBe(403);
    expect(await sql('SELECT status, version, category_id FROM services WHERE id = ?', w.service.colour)).toEqual(before);
    // Their own outlet can still stop selling it. Then it is the other outlet's service alone.
    ok(await w.manager.patch(path, { branchIds: [w.other] }));
    ok(await ubudManager.post(`${path}/versions`, { content: COLOUR, publishAt: 0 }));
    ok(await w.owner.patch(path, { branchIds: [w.branch, w.other] }));
  });
});

describe('the team list', () => {
  it('shows sign-in addresses only to people who manage the team', async () => {
    const people = async (c: Client) => ok(await c.get(url(w, 'team'))).people as { name: string; linked: boolean; handle?: string }[];
    const seen = await people(w.desk);
    expect(seen.find((p) => p.name === 'Rani')).toMatchObject({ linked: true, handle: null });
    expect(JSON.stringify(seen)).not.toContain('@salon.test');
    expect((await people(w.manager)).find((p) => p.name === 'Rani')?.handle).toBe('rani@salon.test');
  });
});
