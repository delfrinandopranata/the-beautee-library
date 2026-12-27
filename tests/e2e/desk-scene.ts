import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { AUTH, BASE, type RoleName, salon } from './env.ts';
import { Visitor } from './salon.ts';

/** Arrange what the front desk and client screens start from, through the same API that the app uses. */
export async function member(role: RoleName): Promise<Visitor> {
  const v = new Visitor(BASE);
  const saved = JSON.parse(readFileSync(resolve(AUTH, `${role}.json`), 'utf8')) as { cookies: { name: string; value: string }[] };
  for (const c of saved.cookies) v.cookies.set(c.name, c.value);
  return v.open();
}
export const outlet = () => `/v1/branches/${salon().branch}`;

type Service = keyof ReturnType<typeof salon>['service'];
type Staff = keyof ReturnType<typeof salon>['staff'];

/** The outlet runs on Jakarta time, seven hours ahead of UTC all year. */
const JAKARTA = 7 * 3600;
/** Client tests run twice, on a desktop and on a phone, so the phone books its own later days. */
export const onPhone = () => test.info().project.name === 'phone';
export const day = (n: number) => new Date(Date.now() + JAKARTA * 1000 + (n >= 20 && onPhone() ? n + 16 : n) * 86400_000).toISOString().slice(0, 10);
export const at = (n: number, clock: string) => Date.parse(`${day(n)}T${clock}:00+07:00`) / 1000;
export const clock = (instant: number) => new Date((instant + JAKARTA) * 1000).toISOString().slice(11, 16);

/** Run the background work until reception has a message for this client. A test next door may be delivering it at the same moment. */
export async function messageFor(client: string, kind: string): Promise<void> {
  const desk = await member('desk');
  await expect
    .poll(async () => {
      await fetch(`${BASE}/cdn-cgi/handler/scheduled`);
      const { items } = await desk.get(`${outlet()}/handoffs?shown=200`);
      return items.some((n: { client: string; kind: string }) => n.client === client && n.kind === kind);
    })
    .toBe(true);
}

let last = 0;
/** A phone number no other test uses. */
export const phone = () => `+62 81${String(Date.now() + ++last * 7919).slice(-10)}`;

export interface Booked {
  id: string;
  code: string;
  token: string;
  name: string;
  start: number;
}
export async function book(name: string, start: number, service: Service, staff: Staff | null, extra: object = {}): Promise<Booked> {
  const desk = await member('desk');
  const r = await desk.post(`${outlet()}/visits`, {
    selections: [{ serviceId: salon().service[service], optionIds: [], staffId: staff ? salon().staff[staff] : null }],
    start,
    contact: { name, phone: phone(), email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
    ...extra,
  });
  return { id: r.visitId, code: r.code, token: r.token, name, start };
}
export const seen = async (v: Booked) => (await member('desk')).get(`${outlet()}/visits/${v.id}`);
