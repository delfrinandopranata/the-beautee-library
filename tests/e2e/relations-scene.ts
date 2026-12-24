import type { Page } from '@playwright/test';
import { bookVisit, type Colleague, colleague, finishVisit, outlet, person, startVisit, type Visit } from './care-scene.ts';
import { BASE } from './env.ts';
import { bill, ensureDrawer, pay } from './finance-scene.ts';
import { checkPage, expect } from './fixtures.ts';
import { PASSWORD, Visitor } from './salon.ts';

export type { Colleague };
/** Arrange clients, finished visits and money for the client, report and privacy screens, through the API that the app uses. */
export { colleague, outlet, person };

export interface Finished extends Visit {
  clientId: string;
}
export const clientOf = async (v: Visit): Promise<string> => (await (await person('desk')).get(`${outlet()}/visits/${v.id}`)).client.id;

export async function finished(who: Colleague, name: string, service: 'cut' | 'manicure' | 'brows' = 'cut'): Promise<Finished> {
  const v = await bookVisit(service, who.staffId, name);
  await startVisit(who.api, v);
  await finishVisit(who.api, v);
  return { ...v, clientId: await clientOf(v) };
}
export async function paid(who: Colleague, name: string, method: 'cash' | 'qris' = 'cash'): Promise<Finished & { saleId: string }> {
  const v = await finished(who, name);
  await ensureDrawer();
  const b = await bill([], { visitId: v.id });
  await pay(b.id, method);
  return { ...v, saleId: b.id };
}
export const agree = async (clientId: string, granted = true) => (await person('desk')).post(`${outlet()}/clients/${clientId}/marketing`, { granted, how: 'in_person' });

/** Deliver waiting events, as the schedule does every five minutes. Each run also gives one periodic job its turn. */
const run = (at: number) => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=*%2F5+*+*+*+*&time=${at}`);
export const tick = () => run(Date.now());
/** Run the schedule forward until what a periodic job does can be seen. */
export async function tickUntil(seen: () => Promise<boolean>) {
  for (let i = 0; i < 30; i++) {
    if (await seen()) return;
    await run(Date.now() + i * 300_000);
  }
  throw new Error('The periodic jobs never did it');
}
/** What a guest does from the private link of a visit. */
export async function asGuest(v: Visit, method: 'GET' | 'POST', path: string, body?: object) {
  const g = await new Visitor(BASE).open();
  const res = await fetch(`${BASE}/v1/visits/${v.id}/${path}`, {
    method,
    headers: {
      Origin: BASE,
      Cookie: [...g.cookies].map(([k, x]) => `${k}=${x}`).join('; '),
      'X-Visit-Token': v.token,
      'X-CSRF-Token': g.csrf,
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status} ${JSON.stringify(json)}`);
  return json;
}
/** Check the page while no short message is on it. While one fades it would be measured half transparent. */
export async function checkQuiet(page: Page) {
  await expect(async () => {
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 100 });
    await checkPage(page);
  }).toPass({ timeout: 15_000 });
}
/** A client with an account of their own, and optionally the visits whose private links they hold. */
export async function client(name: string, ...visits: Visit[]): Promise<Visitor> {
  const c = await new Visitor(BASE).open();
  const handle = `klien${Date.now()}${Math.floor(Math.random() * 1000)}@client.test`;
  // The sign-in answer for an unknown address has the same shape, so the same proof works for a new account.
  const { salt, iterations } = await c.post('/v1/auth/prelude', { kind: 'client', handle });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(PASSWORD), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations }, key, 256);
  await c.post('/v1/account/register', {
    handle,
    name,
    phone: `+62 813 ${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    locale: 'en',
    proof: Buffer.from(bits).toString('base64url'),
  });
  await c.open();
  for (const v of visits) await c.post('/v1/me/visits/link', { token: v.token });
  return c;
}
