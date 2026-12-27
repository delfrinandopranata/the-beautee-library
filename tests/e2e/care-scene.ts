import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { AUTH, BASE, type RoleName, salon } from './env.ts';
import { checkPage } from './fixtures.ts';
import { code, newSecret, PASSWORD, proof, Visitor } from './salon.ts';

/** Arrange what a treatment screen starts from, through the same API that the app uses. */
export async function person(role: RoleName): Promise<Visitor> {
  const v = new Visitor(BASE);
  const saved = JSON.parse(readFileSync(resolve(AUTH, `${role}.json`), 'utf8')) as { cookies: { name: string; value: string }[] };
  for (const c of saved.cookies) v.cookies.set(c.name, c.value);
  return v.open();
}
export const outlet = () => `/v1/branches/${salon().branch}`;

export interface Colleague {
  staffId: string;
  name: string;
  api: Visitor;
  /** The authenticator, and the code that accepting the invitation used up. */
  secret: string;
  used: string;
}
/** Someone who accepts an invitation to one role at one outlet. */
export async function joins(name: string, handle: string, role: string, branchId: string, staffId: string | null = null) {
  const { token } = await (await person('owner')).post('/v1/access/invites', { handle, name, roles: [{ role, branchId }], staffId });
  const api = await new Visitor(BASE).open();
  const secret = newSecret();
  const used = code(secret);
  await api.post('/v1/auth/invite/accept', { token, name, proof: await proof(api, handle, PASSWORD), totpSecret: secret, totpCode: used, locale: 'en' });
  await api.open();
  return { api, secret, used };
}
/** A practitioner of our own with every skill, a chair and a basin, so these tests never compete with others for time. */
export async function colleague(name: string): Promise<Colleague> {
  const owner = await person('owner');
  const { branch, service } = salon();
  const handle = `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}@example.test`;
  const staffId = (await owner.post(`${outlet()}/team`, { name, slug: handle.split('@')[0] })).id as string;
  await owner.put(`${outlet()}/team/${staffId}/skills`, { skills: Object.values(service).map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })) });
  await owner.put(`${outlet()}/team/${staffId}/roster`, { from: '2024-01-01', rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, kind: 'work', starts: 0, ends: 1440 })) });
  await owner.post(`${outlet()}/units`, { kind: 'chair', name: `Kursi ${name}` });
  // The colour service needs a basin, and the salon has one. Two tests that colour at the same time would wait for each other.
  await owner.post(`${outlet()}/units`, { kind: 'basin', name: `Wastafel ${name}` });
  return { staffId, name, ...(await joins(name, handle, 'practitioner', branch, staffId)) };
}
/** Use the app as this person, in English. */
export async function enter(page: Page, who: Visitor) {
  await page.context().addCookies(who.storage().cookies.map((c) => ({ ...c, expires: Math.floor(Date.now() / 1000) + 36_000 })));
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
}

type Service = keyof ReturnType<typeof salon>['service'];

/** A service that only this person does. A form that one test requires for it cannot hold up the visits of another. */
export async function ownService(who: Colleague, nameEn: string, minutes: number): Promise<string> {
  const owner = await person('owner');
  const { branch, service } = salon();
  const { categories } = await owner.get('/v1/catalog/manage');
  const stage = (kind: string, id: string, en: string, length: number, needs: string[]) => ({
    kind,
    nameId: id,
    nameEn: en,
    minutes: length,
    needs: needs.map((k) => ({ kind: k })),
  });
  const s = await owner.post('/v1/services', {
    slug: `uji-${crypto.randomUUID().slice(0, 8)}`,
    categoryId: categories[0].id,
    branchIds: [branch],
    content: {
      nameId: nameEn,
      nameEn,
      priceType: 'fixed',
      priceMin: 150_000,
      priceMax: 150_000,
      rebookDays: 21,
      aftercareId: '',
      aftercareEn: '',
      stages: [stage('hands_on', 'Pengerjaan', 'Hands-on', minutes, ['person', 'chair']), stage('cleanup', 'Merapikan', 'Clean-up', 5, ['chair'])],
    },
  });
  await owner.post(`/v1/services/${s.id}/publish`, { versionId: s.versionId });
  await owner.put(`${outlet()}/team/${who.staffId}/skills`, { skills: [...Object.values(service), s.id].map((serviceId) => ({ serviceId, validFrom: '2024-01-01' })) });
  return s.id;
}
/** One of the shared services by name, or a service of the test's own by id. */
const serviceId = (s: string) => (salon().service as Record<string, string>)[s] ?? s;

export interface Visit {
  id: string;
  code: string;
  token: string;
}
/**
 * The next quarter of an hour, counted on from now. A visit cannot pass midnight, so in the evening a later one
 * comes as late as it still fits in the day in Jakarta, which starts at 17:00 UTC.
 */
export const soon = (minutes = 0) => {
  const from = (m: number) => Math.ceil((Date.now() / 1000 + m * 60 + 5) / 900) * 900;
  const midnight = Math.ceil((from(0) + 7 * 3600) / 86_400) * 86_400 - 7 * 3600;
  return Math.max(from(0), Math.min(from(minutes), midnight - 75 * 60));
};

export async function bookVisit(service: Service | (string & {}), staffId: string, name: string, minutes = 0, optionIds: string[] = []): Promise<Visit> {
  const desk = await person('desk');
  const r = await desk.post(`${outlet()}/visits`, {
    selections: [{ serviceId: serviceId(service), optionIds, staffId }],
    start: soon(minutes),
    contact: { name, phone: `+62 812 ${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  return { id: r.visitId, code: r.code, token: r.token };
}
export const arriveVisit = async (v: Visit) => (await person('desk')).post(`${outlet()}/visits/${v.id}/arrive`, { verified: 'code' });

export const work = (who: Visitor, v: Visit) => who.get(`${outlet()}/care/visits/${v.id}`);

export async function startVisit(who: Visitor, v: Visit) {
  await arriveVisit(v);
  await who.post(`${outlet()}/care/visits/${v.id}/start`, { version: (await work(who, v)).version });
}

/** Close every step in order, finish the visit and clean what it used, so the next test finds free chairs. */
export async function finishVisit(who: Visitor, v: Visit, cleaned = true) {
  const path = `${outlet()}/care/visits/${v.id}`;
  for (const { id } of (await work(who, v)).stages) {
    const now = async () => (await work(who, v)).stages.find((s: { id: string }) => s.id === id);
    let s = await now();
    if (s.state === 'planned') {
      await who.post(`${path}/stages/${id}`, { action: 'start', version: s.version });
      s = await now();
    }
    if (s.state !== 'complete') await who.post(`${path}/stages/${id}`, { action: 'finish', version: s.version });
  }
  await who.post(`${path}/complete`, { version: (await work(who, v)).version });
  if (cleaned) await cleanAfter(v);
}
/** Only what this visit used, because other tests watch their own chairs. */
export async function cleanAfter(v: Visit) {
  const who = await person('manager');
  for (const r of (await who.get(`${outlet()}/resets`)).open.filter((x: { code: string | null }) => x.code === v.code))
    await who.post(`${outlet()}/resets/${r.id}`, { done: r.tasks.map((x: { id: string }) => x.id) });
}

export const ask = (id: string, label_id: string, label_en: string, extra: object = {}) => ({ id, type: 'yes_no', label_id, label_en, required: true, ...extra });
export async function publishForm(key: string, titleId: string, titleEn: string, questions: object[], services: string[]) {
  const manager = await person('manager');
  const draft = await manager.put(`/v1/forms/${key}/draft`, { draftId: null, titleId, titleEn, audience: 'client', reReview: true, questions });
  await manager.post(`/v1/forms/${key}/publish`, { draftId: draft.id });
  for (const s of services) await manager.put(`/v1/services/${serviceId(s)}/requirements`, { requirements: [{ formKey: key, validDays: 365 }] });
}

/** Check a screen at rest: a message that is still fading has no fixed colours. */
export async function checkScreen(page: Page) {
  await page.waitForFunction(() => !document.querySelector('[data-sonner-toast]'), undefined, { timeout: 12_000 });
  await checkPage(page);
}
