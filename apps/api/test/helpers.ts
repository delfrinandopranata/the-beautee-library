import { env, exports } from 'cloudflare:workers';
import { addDays, toInstant, toLocal } from '@tbl/domain';
import { sha256 } from '../src/core/crypto.ts';
import type { Role } from '../src/core/permissions.ts';

export const ORIGIN = 'https://salon.test';
export const ZONE = 'Asia/Jakarta';
export const now = () => Math.floor(Date.now() / 1000);
/** Local date `n` days from today in the outlet zone. */
export const day = (n: number) => addDays(toLocal(now(), ZONE).date, n);
/** Instant of a local clock time such as at(3, '09:00'). */
export const at = (n: number, clock: string) => {
  const [h, m] = clock.split(':').map(Number);
  return toInstant(day(n), (h ?? 0) * 60 + (m ?? 0), ZONE);
};
let counter = 0;
export const key = () => `test-key-${Date.now()}-${++counter}`;

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** A browser stand-in: keeps cookies and sends the CSRF token and an idempotency key. */
export class Client {
  cookies = new Map<string, string>();
  csrf = '';
  visitToken = '';
  ip = `10.0.${Math.floor(++counter / 250)}.${counter % 250}`;

  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const h: Record<string, string> = {
      Origin: ORIGIN,
      Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      'X-CSRF-Token': this.csrf,
      'CF-Connecting-IP': this.ip,
      ...(this.visitToken ? { 'X-Visit-Token': this.visitToken } : {}),
      ...(body === undefined && method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    };
    const res = await exports.default.fetch(new Request(`${ORIGIN}${path}`, { method, headers: h, ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair = ''] = c.split(';');
      const i = pair.indexOf('=');
      if (/Max-Age=0/.test(c)) this.cookies.delete(pair.slice(0, i));
      else this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Exports answer with plain text.
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  get = (path: string) => this.raw('GET', path);
  /** A read that takes a body. */
  ask = (path: string, body: unknown) => this.raw('POST', path, body);
  post = (path: string, body: unknown = {}, k = key()) => this.raw('POST', path, body, { 'Idempotency-Key': k });
  put = (path: string, body: unknown = {}, k = key()) => this.raw('PUT', path, body, { 'Idempotency-Key': k });
  patch = (path: string, body: unknown = {}, k = key()) => this.raw('PATCH', path, body, { 'Idempotency-Key': k });
  del = (path: string, body: unknown = {}, k = key()) => this.raw('DELETE', path, body, { 'Idempotency-Key': k });

  async open(): Promise<this> {
    this.csrf = (await this.get('/v1/session')).body.csrf;
    return this;
  }
}

export const guest = () => new Client().open();

export async function sql(text: string, ...args: (string | number | null)[]): Promise<any[]> {
  return (
    await env.DB.prepare(text)
      .bind(...args)
      .all()
  ).results;
}

/** A signed-in team member. Rows are written directly because sign-in itself is covered in auth.test.ts. */
export async function member(name: string, roles: { role: Role; branchId: string | null }[], staffId?: string): Promise<Client & { userId: string }> {
  const userId = `usr_${name}`;
  const token = `${name}-token-${'x'.repeat(30)}`;
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, kind, handle, name, password_hash) VALUES (?, 'staff', ?, ?, 'x')").bind(userId, `${name}@salon.test`, name),
    ...roles.map((r, i) => env.DB.prepare('INSERT INTO grants (id, user_id, role, branch_id) VALUES (?, ?, ?, ?)').bind(`grt_${name}${i}`, userId, r.role, r.branchId)),
    env.DB.prepare('INSERT INTO sessions (id, token_hash, user_id, csrf, rotated_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
      `ses_${name}`,
      await sha256(token),
      userId,
      `csrf-${name}`,
      t,
      t,
      t + 40_000,
    ),
    ...(staffId ? [env.DB.prepare('UPDATE staff SET user_id = ? WHERE id = ?').bind(userId, staffId)] : []),
  ]);
  const c = new Client() as Client & { userId: string };
  c.userId = userId;
  c.cookies.set('__Host-tbl', token);
  c.csrf = `csrf-${name}`;
  return c;
}

const person = { kind: 'person' };
const chair = { kind: 'chair' };
const stage = (kind: string, minutes: number, needs: object[]) => ({ kind, nameId: kind, nameEn: kind, minutes, needs });

/** Hair colour from the booking guide: 90 minutes for the client, 60 for the stylist, 100 for the chair, 10 for the basin. */
export const COLOUR = {
  nameId: 'Warna rambut',
  nameEn: 'Hair colour',
  priceType: 'fixed',
  priceMin: 300_000,
  priceMax: 300_000,
  rebookDays: 42,
  aftercareId: 'Gunakan sampo khusus.',
  aftercareEn: 'Use colour-safe shampoo.',
  stages: [
    stage('hands_on', 30, [person, chair]),
    stage('processing', 30, [chair]),
    stage('rinse', 10, [person, chair, { kind: 'basin' }]),
    stage('hands_on', 20, [person, chair]),
    stage('cleanup', 10, [chair]),
  ],
  options: [
    { key: 'long', groupKey: 'length', nameId: 'Panjang', nameEn: 'Long', priceDelta: 50_000, minutesDelta: 15 },
    { key: 'short', groupKey: 'length', nameId: 'Pendek', nameEn: 'Short', priceDelta: 0, minutesDelta: 0 },
    { key: 'gloss', nameId: 'Kilau', nameEn: 'Gloss', priceDelta: 75_000, minutesDelta: 0, excludes: ['toner'] },
    { key: 'toner', nameId: 'Toner', nameEn: 'Toner', priceDelta: 60_000, minutesDelta: 0, excludes: ['gloss'] },
  ],
};
export const CUT = {
  nameId: 'Potong rambut',
  nameEn: 'Haircut',
  priceType: 'fixed',
  priceMin: 180_000,
  priceMax: 180_000,
  rebookDays: 35,
  aftercareId: 'Rapikan tiap lima minggu.',
  aftercareEn: 'Trim every five weeks.',
  stages: [stage('hands_on', 60, [person, chair]), stage('cleanup', 10, [chair])],
};

export interface World {
  owner: Client & { userId: string };
  manager: Client & { userId: string };
  desk: Client & { userId: string };
  rani: Client & { userId: string };
  mira: Client & { userId: string };
  finance: Client & { userId: string };
  stock: Client & { userId: string };
  branch: string;
  other: string;
  staff: { rani: string; mira: string };
  service: { colour: string; cut: string };
  option: Record<string, string>;
  unit: { chair1: string; chair2: string; basin: string };
}

function ok(r: Reply): any {
  if (r.status >= 300) throw new Error(`setup failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/** One open outlet with two stylists, two chairs and one basin, plus a second outlet. Built through the real API. */
export async function world(policy: object = {}): Promise<World> {
  await sql("INSERT INTO org (id, name) VALUES ('org', 'The Beautee Library')");
  const owner = await member('owner', [{ role: 'owner', branchId: null }]);
  const branch = ok(await owner.post('/v1/branches', { name: 'Kemang', slug: 'kemang', timeZone: ZONE })).id;
  const other = ok(await owner.post('/v1/branches', { name: 'Ubud', slug: 'ubud', timeZone: 'Asia/Makassar' })).id;
  const week = (opens: number, closes: number) => ({ hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens, closes })) });
  for (const b of [branch, other]) {
    ok(await owner.put(`/v1/branches/${b}/hours`, week(540, 1080)));
    ok(
      await owner.post(`/v1/branches/${b}/policies`, {
        rules: { freeCancelMinutes: 1440, lateCancelFeeBps: 5000, noShowFeeBps: 10_000, graceMinutes: 15, depositBps: 0, depositThreshold: 0, ...policy },
        termsId: 'Ketentuan pemesanan.',
        termsEn: 'Booking terms.',
      }),
    );
    const s = ok(await owner.get(`/v1/branches/${b}/settings`));
    ok(await owner.put(`/v1/branches/${b}/settings`, { ...s.settings, status: 'open' }));
    ok(await owner.put(`/v1/branches/${b}/features`, { feature: 'online_booking', enabled: true }));
  }
  const category = ok(await owner.post('/v1/categories', { slug: 'rambut', nameId: 'Rambut', nameEn: 'Hair' })).id;
  const service = async (slug: string, content: object) => {
    const s = ok(await owner.post('/v1/services', { slug, categoryId: category, branchIds: [branch, other], content }));
    ok(await owner.post(`/v1/services/${s.id}/publish`, { versionId: s.versionId }));
    return s.id as string;
  };
  const colour = await service('warna-rambut', COLOUR);
  const cut = await service('potong-rambut', CUT);
  const hire = async (name: string) => {
    const s = ok(await owner.post(`/v1/branches/${branch}/team`, { name, slug: name.toLowerCase() })).id as string;
    ok(await owner.put(`/v1/branches/${branch}/team/${s}/skills`, { skills: [colour, cut].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })) }));
    ok(
      await owner.put(`/v1/branches/${branch}/team/${s}/roster`, {
        from: '2024-01-01',
        rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts: 540, ends: 1080 })),
      }),
    );
    return s;
  };
  const staff = { rani: await hire('Rani'), mira: await hire('Mira') };
  const unit = async (kind: string, name: string) => ok(await owner.post(`/v1/branches/${branch}/units`, { kind, name })).id as string;
  const units = { chair1: await unit('chair', 'Kursi 1'), chair2: await unit('chair', 'Kursi 2'), basin: await unit('basin', 'Wastafel') };
  const options = await sql('SELECT id, name_en FROM service_options');
  return {
    owner,
    branch,
    other,
    staff,
    unit: units,
    service: { colour, cut },
    option: Object.fromEntries(options.map((o) => [String(o.name_en).toLowerCase(), o.id])),
    manager: await member('manager', [{ role: 'manager', branchId: branch }]),
    desk: await member('desk', [{ role: 'reception', branchId: branch }]),
    rani: await member('rani', [{ role: 'practitioner', branchId: branch }], staff.rani),
    mira: await member('mira', [{ role: 'practitioner', branchId: branch }], staff.mira),
    finance: await member('finance', [{ role: 'finance', branchId: branch }]),
    stock: await member('stock', [{ role: 'stock', branchId: branch }]),
  };
}

export const contact = (name = 'Sari') => ({ name, phone: '+62 812 0000 0000', email: '', preference: 'whatsapp' });
export const pick = (serviceId: string, staffId: string | null = null, optionIds: string[] = []) => ({ serviceId, staffId, optionIds });

/** Quote, hold and confirm as a client would. */
export async function bookOnline(w: World, c: Client, start: number, selections: object[]): Promise<Reply> {
  const date = toLocal(start, ZONE).date;
  const q = await c.ask('/v1/availability', { branchId: w.branch, selections, date });
  if (q.status !== 200) return q;
  const h = await c.post('/v1/holds', { branchId: w.branch, quoteId: q.body.quote.id, offerId: `at_${start}` });
  if (h.status !== 201) return h;
  const b = await c.post('/v1/bookings', { holdId: h.body.holdId, contact: contact(), policyId: q.body.quote.policyId, acceptTotal: q.body.quote.total });
  if (b.status === 201) c.visitToken = b.body.token;
  return b;
}

/** Book at the desk. */
export async function bookDesk(w: World, start: number, selections: object[], extra: object = {}): Promise<Reply> {
  return w.desk.post(`/v1/branches/${w.branch}/visits`, { selections, start, contact: contact('Dewi'), source: 'reception', termsExplained: true, ...extra });
}
