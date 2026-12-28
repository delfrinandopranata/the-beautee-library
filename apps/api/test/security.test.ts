import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import '../src/index.ts';
import { log } from '../src/core/log.ts';
import { type RouteDoc, routes } from '../src/core/router.ts';
import { account } from './desk-helpers.ts';
import { at, bookDesk, bookOnline, type Client, contact, day, guest, key, member, now, pick, type Reply, sql, type World, world } from './helpers.ts';
import { SECRET, valid } from './samples.ts';

/** The tests import the app beside the running Worker, so a route may be listed twice. */
const all = [...new Map(routes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r])).entries()].map(([name, r]) => ({ name, ...r }));
const writes = all.filter((r) => r.method !== 'get');
const forStaff = all.filter((r) => r.access === 'staff');

let w: World;
let visit: string;
let clientId: string;
/** People who are signed in properly and still have no business here. */
let elsewhere: Client[];
let nobody: Client;
let shopper: Client;
let ids: Record<string, string>;

beforeAll(async () => {
  w = await world();
  visit = (await bookDesk(w, at(3, '10:00'), [pick(w.service.cut, w.staff.rani)])).body.visitId;
  clientId = (await sql('SELECT client_id FROM visits WHERE id = ?', visit))[0].client_id;
  elsewhere = [];
  for (const role of ['manager', 'reception', 'practitioner', 'stock', 'finance'] as const) elsewhere.push(await member(`ubud-${role}`, [{ role, branchId: w.other }]));
  nobody = await member('unassigned', []);
  shopper = await account('Kenanga');
  await w.owner.put(`/v1/branches/${w.branch}/features`, { feature: 'photos', enabled: true });
  ids = { visits: visit, bookings: visit, clients: clientId, team: w.staff.rani, services: w.service.cut, units: w.unit.chair1, users: w.rani.userId };
});

/** Answers that any team member may have: a counter that stays at zero, the salon-wide points rules and the caller's own saved views. */
const OPEN = ['GET /v1/branches/:branchId/handoffs/count', 'GET /v1/loyalty', 'GET /v1/reports/saved'];

/** Real identifiers of the outlet under attack where there are some, so a refusal is never just a wrong id. */
function address(r: RouteDoc): string {
  const examples = valid(r.params) ?? {};
  let before = '';
  const path = r.path
    .split('/')
    .map((part) => {
      const known = before;
      if (!part.startsWith(':')) {
        before = part;
        return part;
      }
      if (part === ':branchId') return w.branch;
      if (part === ':date') return day(0);
      if (part === ':slug') return 'kemang';
      return ids[known] ?? examples[part.slice(1)] ?? 'unknown-1';
    })
    .join('/');
  const query = new URLSearchParams(Object.entries(valid(r.query)).map(([k, v]) => [k, k === 'branchId' ? w.branch : String(v)]));
  return query.size ? `${path}?${query}` : path;
}

const BEYOND: Record<string, Record<string, unknown>> = {
  'POST /v1/setup': { branch: { name: 'A', slug: 'abc', timeZone: 'Asia/Jakarta' } },
  'POST /v1/branches': { timeZone: 'Asia/Jakarta' },
  'PUT /v1/branches/:branchId/time-zone': { timeZone: 'Asia/Jakarta' },
  'PUT /v1/me/alerts': { endpoint: 'https://fcm.googleapis.com/fcm/send/a' },
  'POST /v1/branches/:branchId/journals': {
    entries: [
      { account: '1000', debit: 1, credit: 0 },
      { account: '4000', debit: 0, credit: 1 },
    ],
  },
  'POST /v1/branches/:branchId/expenses': { account: '6000' },
  'POST /v1/reports/custom': { dimensions: ['item'], measures: ['net'] },
  'POST /v1/reports/custom/export': { dimensions: ['item'], measures: ['net'] },
  'POST /v1/reports/saved': { definition: { dataset: 'sales', dimensions: ['item'], measures: ['net'], from: '2026-01-01', to: '2026-01-02', branchIds: ['unknown-1'] } },
};
function body(name: string, r: RouteDoc): Record<string, unknown> {
  const value = valid(r.body, BEYOND[name]);
  if (value === null) throw new Error(`${name} needs an example in BEYOND`);
  if ('branchId' in value) value.branchId = w.branch;
  if ('branchIds' in value) value.branchIds = [w.branch];
  if ('definition' in value) value.definition = { ...(value.definition as object), branchIds: [w.branch] };
  return value;
}
const call = (c: Client, r: (typeof all)[number], headers: Record<string, string> = {}): Promise<Reply> =>
  c.raw(r.method.toUpperCase(), address(r), r.method === 'get' ? undefined : body(r.name, r), { 'Idempotency-Key': key(), ...headers });

/** Send in small groups, and report every route that did not answer as it should. */
async function each(list: typeof all, wrong: (r: (typeof all)[number]) => Promise<string | null>): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < list.length; i += 12) {
    const part = list.slice(i, i + 12);
    const found = await Promise.all(part.map(wrong));
    out.push(...found.flatMap((f, n) => (f ? [`${part[n]?.name}: ${f}`] : [])));
  }
  return out;
}
const unless =
  (c: () => Client, allowed: number[], headers: Record<string, string> = {}) =>
  async (r: (typeof all)[number]) => {
    const a = await call(c(), r, headers);
    return allowed.includes(a.status) ? null : `${a.status} ${JSON.stringify(a.body).slice(0, 160)}`;
  };

/** Everything a refused request could have left behind. */
const traces = async () =>
  JSON.stringify([
    await sql('SELECT COUNT(*) AS n FROM audit'),
    await sql('SELECT COUNT(*) AS n FROM outbox'),
    await sql('SELECT COUNT(*) AS n FROM idempotency'),
    await sql('SELECT version, state FROM visits ORDER BY id'),
    await sql('SELECT COUNT(*) AS n FROM grants'),
    await sql('SELECT scheduling_rev FROM org'),
  ]);

describe('TBL-092 every registered route', () => {
  it('is covered here, and every example is one that the route would accept', () => {
    expect(all.length).toBeGreaterThan(380);
    expect(forStaff.length).toBeGreaterThan(300);
    for (const r of all) {
      expect(valid(r.query), `${r.name} query`).not.toBeNull();
      expect(body(r.name, r), r.name).toBeTruthy();
    }
  });

  it('for staff refuses a visitor and a signed-in client, and leaves nothing behind', async () => {
    const stranger = await guest();
    const before = await traces();
    expect(
      await each(
        forStaff,
        unless(() => stranger, [401]),
      ),
    ).toEqual([]);
    expect(
      await each(
        forStaff,
        unless(() => shopper, [401]),
      ),
    ).toEqual([]);
    expect(await traces()).toBe(before);
  });

  it('of an outlet refuses every role of another outlet, and leaves nothing behind', async () => {
    const own = forStaff.filter((r) => r.path.includes(':branchId') && !OPEN.includes(r.name));
    expect(own.length).toBeGreaterThan(250);
    const before = await traces();
    for (const c of elsewhere)
      expect(
        await each(
          own,
          unless(() => c, [403, 404]),
        ),
      ).toEqual([]);
    expect(await traces()).toBe(before);
  });

  it('that names an outlet in its body or query refuses staff of another outlet', async () => {
    const named = forStaff.filter((r) => !r.path.includes(':branchId') && ['branchId', 'branchIds', 'definition'].some((k) => k in body(r.name, r) || k in valid(r.query)));
    expect(named.length).toBeGreaterThan(3);
    for (const c of elsewhere)
      expect(
        await each(
          named,
          unless(() => c, [403, 404]),
        ),
      ).toEqual([]);
  });

  it('for staff refuses a team member without any role, except for their own session', async () => {
    const own = /^\w+ \/v1\/me\//;
    expect(
      await each(
        forStaff.filter((r) => !own.test(r.name) && !OPEN.includes(r.name)),
        unless(() => nobody, [403, 404]),
      ),
    ).toEqual([]);
  });

  it('that any team member may read shows nothing of an outlet or of another person', async () => {
    const seen = await Promise.all(OPEN.map(async (name) => (await nobody.get(address(all.find((r) => r.name === name) as RouteDoc))).body));
    expect(seen).toEqual([{ waiting: 0 }, { items: [] }, { items: [] }]);
  });

  it('for clients refuses visitors and staff', async () => {
    const stranger = await guest();
    const own = all.filter((r) => r.access === 'client');
    expect(own.length).toBeGreaterThan(15);
    for (const c of [stranger, w.owner])
      expect(
        await each(
          own,
          unless(() => c, [401]),
        ),
      ).toEqual([]);
    expect(
      await each(
        all.filter((r) => r.access === 'signed-in'),
        unless(() => stranger, [401]),
      ),
    ).toEqual([]);
  });

  it('about one visit refuses a visitor without its link, another client and a made-up link', async () => {
    const own = all.filter((r) => r.access === 'guest' && /\/v1\/(visits|bookings)\/:id/.test(r.path));
    expect(own.length).toBeGreaterThan(12);
    const stranger = await guest();
    const guessing = await guest();
    guessing.visitToken = 'A'.repeat(43);
    for (const c of [stranger, shopper, guessing])
      expect(
        await each(
          own,
          unless(() => c, [401, 403, 404]),
        ),
      ).toEqual([]);
  });

  it('that changes something refuses a foreign or missing origin, even for the owner', async () => {
    const before = await traces();
    const strange: Record<string, string>[] = [{ Origin: 'https://evil.test' }, { Origin: 'null' }, { Origin: '', 'Sec-Fetch-Site': 'cross-site' }, { Origin: '' }];
    for (const headers of strange) {
      const wrong = await each(writes, async (r) => {
        const a = await call(w.owner, r, headers);
        return a.status === 403 && a.body.code === 'bad_origin' ? null : `${a.status} ${a.body.code}`;
      });
      expect(wrong, JSON.stringify(headers)).toEqual([]);
    }
    expect(await traces()).toBe(before);
  });

  it('that changes something refuses a missing or foreign CSRF token, even for the owner', async () => {
    const before = await traces();
    for (const token of ['', 'csrf-manager']) {
      const wrong = await each(writes, async (r) => {
        const a = await call(w.owner, r, { 'X-CSRF-Token': token });
        return a.status === 403 && a.body.code === 'bad_csrf' ? null : `${a.status} ${a.body.code}`;
      });
      expect(wrong).toEqual([]);
    }
    expect(await traces()).toBe(before);
  });

  it('that records a change needs a key for repeating it', async () => {
    const open = writes.filter((r) => r.write && r.access === 'staff');
    const wrong = await each(open, async (r) => {
      const a = await call(w.owner, r, { 'Idempotency-Key': '' });
      return a.status === 400 && a.body.code === 'idempotency_key_required' ? null : `${a.status} ${a.body.code}`;
    });
    expect(wrong).toEqual([]);
  });
});

describe('TBL-092 sessions', () => {
  const useless = async (c: Client) => {
    const rest = forStaff.filter((_, i) => i % 7 === 0);
    // The session is gone, so its CSRF token is worthless too.
    return each(
      rest,
      unless(() => c, [401, 403]),
    );
  };

  it('a revoked, an expired and a switched-off account open nothing', async () => {
    const revoked = await member('revoked', [{ role: 'owner', branchId: null }]);
    const expired = await member('expired', [{ role: 'owner', branchId: null }]);
    const ended = await member('ended', [{ role: 'owner', branchId: null }]);
    for (const c of [revoked, expired, ended]) expect((await c.get('/v1/access')).status).toBe(200);
    await sql('UPDATE sessions SET revoked_at = ? WHERE user_id = ?', now(), revoked.userId);
    await sql('UPDATE sessions SET expires_at = ? WHERE user_id = ?', now() - 1, expired.userId);
    await sql("UPDATE users SET status = 'ended' WHERE id = ?", ended.userId);
    for (const c of [revoked, expired, ended]) {
      expect(await useless(c)).toEqual([]);
      expect((await c.get('/v1/session')).body.user).toBeNull();
    }
  });

  it('a locked session opens only the lock', async () => {
    const c = await member('locked', [{ role: 'owner', branchId: null }]);
    await sql('UPDATE sessions SET locked_at = ? WHERE user_id = ?', now(), c.userId);
    const free = ['POST /v1/me/lock', 'GET /v1/me/unlock', 'POST /v1/me/unlock'];
    expect(
      await each(
        forStaff.filter((r) => !free.includes(r.name)),
        unless(() => c, [423]),
      ),
    ).toEqual([]);
  });

  it('a role that was taken away stops working on the next request', async () => {
    const c = await member('demoted', [{ role: 'manager', branchId: w.branch }]);
    expect((await c.get(`/v1/branches/${w.branch}/settings`)).status).toBe(200);
    await sql('DELETE FROM grants WHERE user_id = ?', c.userId);
    expect((await c.get(`/v1/branches/${w.branch}/settings`)).status).toBe(403);
  });

  it('a session renewed by a download reaches the browser, and a public answer never renews one', async () => {
    const c = await member('ageing', [{ role: 'owner', branchId: null }]);
    const age = () => sql('UPDATE sessions SET rotated_at = rotated_at - 7200 WHERE user_id = ?', c.userId);
    const before = c.cookies.get('__Host-tbl');
    await age();
    for (const path of ['/v1/catalog', '/s/id/kemang', '/v1/health', '/v1/queue/kemang', '/robots.txt', '/sitemap.xml']) {
      const a = await c.get(path);
      expect(a.headers.getSetCookie(), path).toEqual([]);
    }
    const file = await c.get(`/v1/branches/${w.branch}/ledger.csv?from=${day(0)}&to=${day(0)}`);
    expect([file.status, file.headers.get('Content-Type')]).toEqual([200, 'text/csv; charset=utf-8']);
    expect(c.cookies.get('__Host-tbl')).not.toBe(before);
    expect((await c.get('/v1/access')).status).toBe(200);
  });

  it('cookies cannot be read by scripts or sent from other sites', async () => {
    const c = await guest();
    await sql("DELETE FROM rate_limits WHERE bucket LIKE 'register%'");
    const r = await c.raw('GET', '/v1/session', undefined, { Cookie: '' });
    for (const set of r.headers.getSetCookie()) expect(set).toMatch(/^__Host-\w+=.*; Path=\/; HttpOnly; SameSite=Lax; .*Secure$/);
    expect(r.headers.getSetCookie()).toHaveLength(1);
  });
});

describe('TBL-092 work shared by outlets', () => {
  it('a manager decides only for their own outlet where a service or package is sold', async () => {
    const [ubud, all] = [elsewhere[0] as Client, [w.branch, w.other]];
    const path = `/v1/services/${w.service.cut}`;
    const sold = async () => (await sql('SELECT branch_id FROM service_branches WHERE service_id = ?', w.service.cut)).map((r) => r.branch_id).sort();
    expect(await sold()).toEqual([...all].sort());
    expect((await ubud.patch(path, { branchIds: [w.other] })).status).toBe(403);
    expect((await ubud.patch(path, { branchIds: [] })).status).toBe(403);
    expect(await sold()).toEqual([...all].sort());
    // Their own outlet is theirs to change, and the other one stays as it was.
    expect((await ubud.patch(path, { branchIds: [w.branch] })).status).toBe(200);
    expect(await sold()).toEqual([w.branch]);
    expect((await ubud.patch(path, { branchIds: all })).status).toBe(200);
    expect(await sold()).toEqual([...all].sort());

    const plan = await w.owner.post('/v1/plans', {
      kind: 'package',
      nameId: 'Paket',
      nameEn: 'Package',
      serviceIds: [w.service.cut],
      branchIds: [w.branch],
      visits: 5,
      price: 500_000,
      validDays: 90,
    });
    expect(plan.status).toBe(201);
    expect((await ubud.post(`/v1/plans/${plan.body.id}/state`, { kind: 'package', state: 'active' })).status).toBe(403);
    expect((await w.manager.post(`/v1/plans/${plan.body.id}/state`, { kind: 'package', state: 'active' })).status).toBe(200);
  });
});

describe('TBL-092 repeated and changed requests', () => {
  it('the same key with another body, address or person never returns or repeats the first result', async () => {
    const k = key();
    const path = `/v1/branches/${w.branch}/visits`;
    const order = (clock: string) => ({
      selections: [pick(w.service.cut, w.staff.mira)],
      start: at(4, clock),
      contact: contact('Dewi'),
      source: 'reception',
      termsExplained: true,
    });
    const first = await w.desk.post(path, order('10:00'), k);
    expect(first.status).toBe(201);
    const again = await w.desk.post(path, order('10:00'), k);
    expect([again.status, again.body.visitId, again.headers.get('Idempotent-Replay')]).toEqual([200, first.body.visitId, 'true']);
    expect((await w.desk.post(path, order('14:00'), k)).body.code).toBe('key_reused');
    expect((await w.desk.post(`${path}/${first.body.visitId}/arrive`, { verified: 'known' }, k)).body.code).toBe('key_reused');
    // Another person with the same key is simply another request, and here the time is gone.
    expect((await w.manager.post(path, order('10:00'), k)).body.code).toBe('slot_unavailable');
    expect(await sql('SELECT COUNT(*) AS n FROM visits WHERE starts = ?', at(4, '10:00'))).toEqual([{ n: 1 }]);
  });
});

describe('TBL-092 private links', () => {
  it('stop working when changed by one character, expired, replaced or revoked, with one and the same answer', async () => {
    const c = await guest();
    const b = (await bookOnline(w, c, at(5, '10:00'), [pick(w.service.cut, w.staff.rani)])).body;
    const open = async (token: string) => {
      const g = await guest();
      g.visitToken = token;
      const r = await g.get(`/v1/visits/${b.visitId}`);
      return r.status === 200 ? [200, 'open'] : [r.status, r.body.code];
    };
    const token = b.token as string;
    expect(await open(token)).toEqual([200, 'open']);
    const refused = [404, 'link_invalid'];
    expect(await open(`${token.slice(0, -2)}${token.at(-2) === 'A' ? 'B' : 'A'}${token.at(-1)}`)).toEqual(refused);
    expect(await open(token.toLowerCase())).toEqual(refused);
    // A link of one visit opens no other visit.
    const g = await guest();
    g.visitToken = token;
    expect((await g.get(`/v1/visits/${visit}`)).body.code).toBe('link_invalid');
    await sql('UPDATE guest_links SET expires_at = ? WHERE visit_id = ?', now() - 1, b.visitId);
    expect(await open(token)).toEqual(refused);
    await sql('UPDATE guest_links SET expires_at = ?, revoked_at = ? WHERE visit_id = ?', now() + 9000, now(), b.visitId);
    expect(await open(token)).toEqual(refused);
    // The database keeps a hash only.
    expect(JSON.stringify(await sql('SELECT * FROM guest_links'))).not.toContain(token);
  });

  it('guessing links from one address is slowed down', async () => {
    const g = await guest();
    g.visitToken = 'B'.repeat(43);
    const codes = new Set<number>();
    for (let i = 0; i < 125; i++) codes.add((await g.get('/v1/visit-link')).status);
    expect([...codes].sort()).toEqual([404, 429]);
  });
});

describe('TBL-092 fake holds', () => {
  it('one address cannot fill the calendar, however many visitors it pretends to be', async () => {
    const ip = '10.99.0.1';
    const offer = async (c: Client, i: number) => {
      const start = at(10 + Math.floor(i / 16), '09:00') + (i % 16) * 1800;
      const q = await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(10 + Math.floor(i / 16)) });
      return c.post('/v1/holds', { branchId: w.branch, quoteId: q.body.quote.id, offerId: `at_${start}` });
    };
    const answers: string[] = [];
    for (let i = 0; i < 34; i++) {
      const c = await guest();
      c.ip = ip;
      const r = await offer(c, i);
      answers.push(r.status === 201 ? 'held' : r.body.code);
    }
    expect(answers.slice(30)).toEqual(Array(4).fill('too_many_attempts'));
    expect(answers.filter((a) => a === 'held').length).toBeLessThanOrEqual(30);
    // Nobody else is affected.
    expect((await bookOnline(w, await guest(), at(20, '10:00'), [pick(w.service.cut)])).status).toBe(201);
  });

  it('one visitor holds two times at most', async () => {
    const c = await guest();
    const codes: string[] = [];
    for (const clock of ['09:00', '11:00', '13:00']) {
      const q = await c.ask('/v1/availability', { branchId: w.branch, selections: [pick(w.service.cut)], date: day(22) });
      const r = await c.post('/v1/holds', { branchId: w.branch, quoteId: q.body.quote.id, offerId: `at_${at(22, clock)}` });
      codes.push(r.status === 201 ? 'held' : r.body.code);
    }
    expect(codes).toEqual(['held', 'held', 'too_many_holds']);
  });
});

describe('TBL-092 uploads and bodies', () => {
  const photos = () => `/v1/branches/${w.branch}/care/visits/${visit}/photos`;
  const b64 = (bytes: number[], length = 200) => btoa(String.fromCharCode(...bytes, ...Array(length).fill(0)));

  beforeAll(async () => {
    await sql("UPDATE visits SET state = 'arrived', arrived_at = ? WHERE id = ?", now(), visit);
    await sql(
      "INSERT INTO consents (id, client_id, purpose, granted, document, at, actor, origin_client_id) SELECT 'cns_sec', ?, 'private_photo', 1, 'x', ?, 'x', ? WHERE NOT EXISTS (SELECT 1 FROM consents WHERE id = 'cns_sec')",
      clientId,
      now(),
      clientId,
    );
  });

  it('only real pictures of an allowed type are kept, whatever they claim to be', async () => {
    const files = {
      html: btoa(`<html><script>alert(1)</script>${' '.repeat(200)}`),
      svg: btoa(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">${' '.repeat(200)}</svg>`),
      gif: b64([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
      pdf: b64([0x25, 0x50, 0x44, 0x46]),
      cutPng: b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      notBase64: '%'.repeat(200),
    };
    for (const [name, data] of Object.entries(files)) {
      const r = await w.rani.post(photos(), { kind: 'before', data });
      expect([422, 415], `${name} answered ${r.status} ${r.body.code}`).toContain(r.status);
    }
    expect(await sql('SELECT COUNT(*) AS n FROM photos')).toEqual([{ n: 0 }]);
    expect((await env.PHOTOS?.list())?.objects).toEqual([]);
  });

  it('a body over the limit is refused before it is read in full, also without a stated length', async () => {
    const big = 'x'.repeat(1_100_000);
    expect((await w.rani.post(photos(), { kind: 'before', data: big })).status).toBe(413);
    expect((await w.desk.post(`/v1/branches/${w.branch}/queue`, { name: 'x'.repeat(300_000), phone: '', selections: [] })).status).toBe(413);
    let sent = 0;
    const endless = new ReadableStream({
      pull(c) {
        sent += 65_536;
        c.enqueue(new Uint8Array(65_536).fill(120));
      },
    });
    const { exports } = await import('cloudflare:workers');
    const res = await exports.default.fetch(
      new Request(`https://salon.test/v1/branches/${w.branch}/queue`, {
        method: 'POST',
        headers: {
          Origin: 'https://salon.test',
          'Content-Type': 'application/json',
          Cookie: [...w.desk.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
          'X-CSRF-Token': w.desk.csrf,
          'Idempotency-Key': key(),
        },
        body: endless,
      }),
    );
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(2_000_000);
  });

  it('forms and plain text are not accepted, because a foreign page can send them without asking', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const r = await w.desk.raw('POST', `/v1/branches/${w.branch}/queue`, { name: 'x' }, { 'Content-Type': type, 'Idempotency-Key': key() });
      expect(r.status, type).toBe(415);
    }
  });
});

describe('TBL-092 what a refusal leaves behind', () => {
  it('logs and the audit trail hold codes and ids, never names, contact details, links or what was typed', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' '))));
    try {
      const g = await guest();
      g.visitToken = `${SECRET.replace(' ', '')}${'z'.repeat(29)}`;
      await g.get(`/v1/visits/${visit}`);
      await g.post('/v1/auth/login', { kind: 'staff', handle: 'kenanga.rahasia@example.test', proof: 'p'.repeat(43), second: '123456' });
      await each(
        forStaff.filter((_, i) => i % 5 === 0),
        unless(() => elsewhere[0] as Client, []),
      );
      await w.desk.post(`/v1/branches/${w.branch}/visits`, {
        selections: [pick(w.service.cut)],
        start: at(3, '03:00'),
        contact: { name: SECRET, phone: '+62 812 9999 8888', email: 'kenanga.rahasia@example.test', preference: 'whatsapp' },
        source: 'reception',
        termsExplained: true,
      });
      // The log works, so silence above means something.
      log('warn', 'probe');
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(lines.some((l) => l.includes('probe'))).toBe(true);
    const audit = JSON.stringify(await sql('SELECT * FROM audit'));
    for (const text of [lines.join('\n'), audit])
      for (const secret of [SECRET, SECRET.replace(' ', ''), 'kenanga.rahasia', '9999 8888', 'p'.repeat(43)]) expect(text).not.toContain(secret);
  });

  it('the audit trail of successful work holds no contact details either', async () => {
    const audit = JSON.stringify(await sql('SELECT action, target, detail FROM audit'));
    expect(audit).not.toMatch(/\+62|@(client|salon|example)\.test|Dewi|Sari|Kenanga/);
    const events = JSON.stringify(await sql('SELECT payload FROM outbox'));
    expect(events).not.toMatch(/\+62|@(client|salon|example)\.test|Dewi|Sari|Kenanga/);
  });
});

describe('TBL-092 headers', () => {
  it('every kind of answer from the Worker is safe to open and tells other sites nothing', async () => {
    const stranger = await guest();
    const answers: Record<string, Reply> = {
      data: await stranger.get('/v1/catalog'),
      refusal: await stranger.get('/v1/access'),
      missing: await stranger.get('/v1/nothing-here'),
      file: await w.owner.get(`/v1/branches/${w.branch}/ledger.csv?from=${day(0)}&to=${day(0)}`),
      page: await stranger.get('/s/id/kemang'),
      missingPage: await stranger.get('/s/id/tidak-ada'),
      sitemap: await stranger.get('/sitemap.xml'),
      robots: await stranger.get('/robots.txt'),
    };
    for (const [name, { headers }] of Object.entries(answers)) {
      expect(headers.get('X-Content-Type-Options'), name).toBe('nosniff');
      expect(headers.get('Referrer-Policy'), name).toBe('no-referrer');
      expect(headers.get('Strict-Transport-Security'), name).toMatch(/^max-age=31536000/);
      const csp = headers.get('Content-Security-Policy') ?? '';
      expect(csp, name).toContain("default-src 'none'");
      expect(csp, name).toContain("frame-ancestors 'none'");
      expect(csp, name).not.toMatch(/unsafe|script-src|\*/);
      expect(headers.get('Access-Control-Allow-Origin'), name).toBeNull();
    }
    for (const name of ['refusal', 'missing', 'file']) expect(answers[name]?.headers.get('Cache-Control'), name).toBe('no-store');
  });

  it('a page from the catalog cannot carry a script', async () => {
    await sql("UPDATE branches SET address = '<script>alert(1)</script>', directions_id = '</script><script>alert(2)</script>' WHERE id = ?", w.branch);
    const page = (await (await guest()).get('/s/id/kemang')).body as unknown as string;
    expect(page.match(/<script/g)).toEqual(['<script']);
    expect(page).not.toMatch(/<script>alert/);
  });
});
