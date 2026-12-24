/**
 * Build a small test salon through the public API of a running local server: real setup, real
 * invitations, real sign-in with an authenticator. Only for local and test databases.
 *
 *   node tests/e2e/salon.ts http://localhost:8801 /tmp/a/auth
 *
 * Writes <out>/<role>.json (Playwright storage state), <out>/salon.json (ids) and <out>/logins.json.
 */
import { webcrypto } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Secret, TOTP } from 'otpauth';

const { subtle } = webcrypto;

type Json = any;

/** A random private address. A local Worker believes this header. Cloudflare replaces it with the real address. */
export const address = () => `10.${[...webcrypto.getRandomValues(new Uint8Array(3))].join('.')}`;

/** One browser: cookies, CSRF token and idempotency keys. */
export class Visitor {
  cookies = new Map<string, string>();
  csrf = '';
  /** Every visitor has an address of their own, as in real life, so a limit per address only ever counts one of them. */
  ip = address();
  readonly base: string;
  constructor(base: string) {
    this.base = base;
  }

  async call(method: string, path: string, body?: unknown): Promise<Json> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Origin: this.base,
        'CF-Connecting-IP': this.ip,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf, 'Idempotency-Key': crypto.randomUUID() }),
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair = ''] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const json: Json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status} ${JSON.stringify(json)}`);
    return json;
  }
  get = (path: string) => this.call('GET', path);
  post = (path: string, body?: unknown) => this.call('POST', path, body);
  put = (path: string, body?: unknown) => this.call('PUT', path, body);

  async open(): Promise<this> {
    this.csrf = (await this.get('/v1/session')).csrf;
    return this;
  }
  storage() {
    const { hostname } = new URL(this.base);
    return {
      cookies: [...this.cookies].map(([name, value]) => ({ name, value, domain: hostname, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const })),
      origins: [{ origin: this.base, localStorage: [{ name: 'tbl.locale', value: 'en' }] }],
    };
  }
}

export async function proof(v: Visitor, handle: string, password: string): Promise<string> {
  const { salt, iterations } = await v.post('/v1/auth/prelude', { kind: 'staff', handle });
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return Buffer.from(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations }, key, 256)).toString('base64url');
}

export const code = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret) }).generate();
export const newSecret = () => new Secret({ size: 20 }).base32;
export const PASSWORD = 'lampu taman ungu 27';

const stage = (kind: string, minutes: number, needs: string[]) => ({
  kind,
  nameId: { hands_on: 'Pengerjaan', processing: 'Proses warna', rinse: 'Bilas', cleanup: 'Merapikan' }[kind] ?? kind,
  nameEn: { hands_on: 'Hands-on', processing: 'Processing', rinse: 'Rinse', cleanup: 'Clean-up' }[kind] ?? kind,
  minutes,
  needs: needs.map((k) => ({ kind: k })),
});

export async function buildSalon(base: string, out: string) {
  const setupToken = process.env.SETUP_TOKEN ?? /SETUP_TOKEN=(\S+)/.exec(readFileSync(resolve(fileURLToPath(new URL('../../apps/api/.dev.vars', import.meta.url))), 'utf8'))?.[1];
  mkdirSync(out, { recursive: true });
  const logins: Record<string, { handle: string; password: string; secret: string; recovery: string[] }> = {};
  const save = (role: string, v: Visitor) => writeFileSync(resolve(out, `${role}.json`), JSON.stringify(v.storage()));

  const owner = await new Visitor(base).open();
  {
    const secret = newSecret();
    const handle = 'owner@example.test';
    const r = await owner.post('/v1/setup', {
      setupToken,
      salon: 'The Beautee Library',
      name: 'Ayu Lestari',
      handle,
      proof: await proof(owner, handle, PASSWORD),
      totpSecret: secret,
      totpCode: code(secret),
      locale: 'en',
      branch: { name: 'Kemang', slug: 'kemang', timeZone: 'Asia/Jakarta' },
    });
    logins.owner = { handle, password: PASSWORD, secret, recovery: r.recoveryCodes };
    await owner.open();
  }
  const branch = (await owner.get('/v1/session')).branches[0].id as string;
  const second = (await owner.post('/v1/branches', { name: 'Ubud', slug: 'ubud', timeZone: 'Asia/Makassar' })).id as string;
  // Open around the clock so tests about "today" work at any hour.
  const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: 0, closes: 1440 }));
  for (const b of [branch, second]) {
    await owner.put(`/v1/branches/${b}/hours`, { hours });
    await owner.post(`/v1/branches/${b}/policies`, {
      rules: { freeCancelMinutes: 1440, lateCancelFeeBps: 5000, noShowFeeBps: 10_000, graceMinutes: 15, depositBps: 5000, depositThreshold: 1_000_000 },
      termsId: 'Perubahan gratis sampai 24 jam sebelum kunjungan. Setelah itu dikenakan 50% dari harga layanan.',
      termsEn: 'Changes are free until 24 hours before the visit. After that, 50% of the service price applies.',
    });
    const s = await owner.get(`/v1/branches/${b}/settings`);
    await owner.put(`/v1/branches/${b}/settings`, { ...s.settings, status: 'open' });
    for (const feature of ['online_booking', 'walk_ins', 'deposits', 'photos', 'marketing']) await owner.put(`/v1/branches/${b}/features`, { feature, enabled: true });
  }

  const category: Record<string, string> = {};
  for (const [slug, nameId, nameEn] of [
    ['rambut', 'Rambut', 'Hair'],
    ['kuku', 'Kuku', 'Nails'],
    ['alis-bulu-mata', 'Alis & bulu mata', 'Brows & lashes'],
  ] as const)
    category[slug] = (await owner.post('/v1/categories', { slug, nameId, nameEn })).id;
  const service: Record<string, string> = {};
  const publish = async (name: string, slug: string, cat: string, content: Json) => {
    const s = await owner.post('/v1/services', { slug, categoryId: category[cat], branchIds: [branch, second], content });
    await owner.post(`/v1/services/${s.id}/publish`, { versionId: s.versionId });
    service[name] = s.id;
  };
  const fixed = (price: number) => ({ priceType: 'fixed', priceMin: price, priceMax: price });
  await publish('cut', 'potong-rambut', 'rambut', {
    nameId: 'Potong rambut',
    nameEn: 'Haircut',
    ...fixed(180_000),
    rebookDays: 35,
    aftercareId: 'Rapikan setiap lima minggu.',
    aftercareEn: 'Trim every five weeks.',
    stages: [stage('hands_on', 45, ['person', 'chair']), stage('cleanup', 10, ['chair'])],
  });
  await publish('colour', 'warna-rambut', 'rambut', {
    nameId: 'Warna rambut',
    nameEn: 'Hair colour',
    ...fixed(650_000),
    rebookDays: 42,
    aftercareId: 'Gunakan sampo khusus rambut berwarna.',
    aftercareEn: 'Use a colour-safe shampoo.',
    stages: [
      stage('hands_on', 30, ['person', 'chair']),
      stage('processing', 30, ['chair']),
      stage('rinse', 10, ['person', 'chair', 'basin']),
      stage('hands_on', 20, ['person', 'chair']),
      stage('cleanup', 10, ['chair']),
    ],
    options: [
      { key: 'short', groupKey: 'length', nameId: 'Pendek', nameEn: 'Short', priceDelta: 0, minutesDelta: 0 },
      { key: 'long', groupKey: 'length', nameId: 'Panjang', nameEn: 'Long', priceDelta: 150_000, minutesDelta: 15 },
      { key: 'gloss', nameId: 'Kilau rambut', nameEn: 'Gloss', priceDelta: 120_000, minutesDelta: 0 },
    ],
  });
  await publish('balayage', 'balayage', 'rambut', {
    nameId: 'Balayage',
    nameEn: 'Balayage',
    priceType: 'range',
    priceMin: 1_500_000,
    priceMax: 2_400_000,
    rebookDays: 90,
    aftercareId: '',
    aftercareEn: '',
    stages: [stage('hands_on', 120, ['person', 'chair']), stage('rinse', 15, ['person', 'chair', 'basin']), stage('cleanup', 10, ['chair'])],
  });
  await publish('manicure', 'manikur-gel', 'kuku', {
    nameId: 'Manikur gel',
    nameEn: 'Gel manicure',
    ...fixed(250_000),
    rebookDays: 21,
    aftercareId: 'Oleskan minyak kutikula setiap malam.',
    aftercareEn: 'Use cuticle oil every night.',
    stages: [stage('hands_on', 60, ['person', 'chair']), stage('cleanup', 5, ['chair'])],
  });
  await publish('brows', 'rapikan-alis', 'alis-bulu-mata', {
    nameId: 'Rapikan alis',
    nameEn: 'Brow shaping',
    ...fixed(120_000),
    rebookDays: 21,
    aftercareId: '',
    aftercareEn: '',
    stages: [stage('hands_on', 20, ['person', 'chair']), stage('cleanup', 5, ['chair'])],
  });

  const staff: Record<string, string> = {};
  for (const [name, does] of [
    ['Rani', ['cut', 'colour', 'balayage']],
    ['Mira', ['cut', 'colour', 'manicure', 'brows']],
    ['Sinta', ['manicure', 'brows']],
  ] as const) {
    const id = (await owner.post(`/v1/branches/${branch}/team`, { name, slug: name.toLowerCase() })).id as string;
    staff[name.toLowerCase()] = id;
    await owner.put(`/v1/branches/${branch}/team/${id}/skills`, { skills: does.map((s) => ({ serviceId: service[s], validFrom: '2024-01-01' })) });
    await owner.put(`/v1/branches/${branch}/team/${id}/roster`, { from: '2024-01-01', rules: hours.map((h) => ({ weekday: h.weekday, kind: 'work', starts: 0, ends: 1440 })) });
  }
  for (const p of (await owner.get(`/v1/branches/${branch}/team`)).people.filter((x: Json) => x.name !== 'Sinta'))
    await owner.put(`/v1/branches/${branch}/team/${p.id}`, {
      profile: {
        name: p.name,
        slug: p.slug,
        titleId: 'Penata rambut',
        titleEn: 'Hair stylist',
        bioId: 'Bekerja dengan rambut tebal dan bergelombang.',
        bioEn: 'Works with thick and wavy hair.',
        languages: ['id', 'en'],
        specialties: ['Balayage'],
      },
      profileState: 'published',
      version: p.version,
    });
  const unit: Record<string, string> = {};
  for (const [kind, name] of [
    ['chair', 'Kursi 1'],
    ['chair', 'Kursi 2'],
    ['chair', 'Kursi 3'],
    ['basin', 'Wastafel 1'],
  ] as const)
    unit[name] = (await owner.post(`/v1/branches/${branch}/units`, { kind, name })).id;

  await Promise.all(
    (
      [
        ['manager', 'Bagus Pratama', 'manager', null],
        ['desk', 'Nadia Putri', 'reception', null],
        ['practitioner', 'Rani', 'practitioner', staff.rani],
        ['mira', 'Mira', 'practitioner', staff.mira],
        ['finance', 'Farah Aulia', 'finance', null],
        ['stock', 'Dimas Saputra', 'stock', null],
      ] as const
    ).map(async ([key, name, role, staffId]) => {
      const handle = `${key}@example.test`;
      const { token } = await owner.post('/v1/access/invites', { handle, name, roles: [{ role, branchId: branch }], staffId: staffId ?? null });
      const v = await new Visitor(base).open();
      const secret = newSecret();
      const r = await v.post('/v1/auth/invite/accept', { token, name, proof: await proof(v, handle, PASSWORD), totpSecret: secret, totpCode: code(secret), locale: 'en' });
      logins[key] = { handle, password: PASSWORD, secret, recovery: r.recoveryCodes };
      save(key, v);
    }),
  );
  save('owner', owner);
  const salon = { base, branch, second, service, staff, unit };
  writeFileSync(resolve(out, 'salon.json'), JSON.stringify(salon, null, 2));
  writeFileSync(resolve(out, 'logins.json'), JSON.stringify(logins, null, 2));
  return salon;
}

const [, script, base, out] = process.argv;
if (script === fileURLToPath(import.meta.url) && base && out) {
  await buildSalon(base, resolve(out));
  console.log(`Test salon ready. Sessions are in ${out}`);
}
