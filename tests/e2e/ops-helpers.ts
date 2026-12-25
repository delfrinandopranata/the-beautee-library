import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addDays, toInstant, toLocal } from '../../packages/domain/src/index.ts';
import { AUTH, BASE, type RoleName, salon } from './env.ts';
import { Visitor } from './salon.ts';

export const ZONE = 'Asia/Jakarta';
export const now = () => Math.floor(Date.now() / 1000);
/** A date at the outlet, counted from today. */
export const day = (offset: number) => addDays(toLocal(now(), ZONE).date, offset);
export const at = (offset: number, time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return toInstant(day(offset), h * 60 + m, ZONE);
};

/** Call the API as one of the prepared team members, to arrange what a screen starts from. */
export async function api(role: RoleName): Promise<Visitor> {
  const v = new Visitor(BASE);
  const saved = JSON.parse(readFileSync(resolve(AUTH, `${role}.json`), 'utf8')) as { cookies: { name: string; value: string }[] };
  for (const c of saved.cookies) v.cookies.set(c.name, c.value);
  return v.open();
}

export async function book(starts: number, service: keyof ReturnType<typeof salon>['service'], staffId: string, name = 'Sari Wulandari') {
  const desk = await api('desk');
  const r = await desk.post(`/v1/branches/${salon().branch}/visits`, {
    selections: [{ serviceId: salon().service[service], optionIds: [], staffId }],
    start: starts,
    contact: { name, phone: '+62 812 3456 7890', email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  return (r.visitId ?? r.id) as string;
}
