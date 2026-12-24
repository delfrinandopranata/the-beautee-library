import { toInstant, toLocal } from '@tbl/domain';
import { vi } from 'vitest';
import { at, bookDesk, type Client, guest, now, type Reply, sql, type World, ZONE } from './helpers.ts';

/**
 * Work on a visit happens "now", so these tests move the clock to the next 10:00 in the outlet's zone.
 * Only the clock of the Worker moves. It is always ahead of the database clock, so holds stay live.
 */
export function openDay(): void {
  const real = now();
  const today = toLocal(real, ZONE).date;
  const ten = toInstant(today, 600, ZONE);
  vi.useFakeTimers({ toFake: ['Date'] });
  // The database keeps real time. Staying well ahead of it keeps a one-minute hold alive however long the file runs.
  vi.setSystemTime((ten > real + 3600 ? ten : ten + 86_400) * 1000);
}
export const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

export function ok<T = any>(r: Reply): T {
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export const question = (id: string, extra: object = {}) => ({ id, type: 'yes_no', label_id: `Tanya ${id}`, label_en: `Ask ${id}`, required: true, ...extra });
export const ALLERGY = [
  question('allergy', { flag: ['yes'] }),
  { id: 'which', type: 'text', label_id: 'Alergi apa?', label_en: 'Which allergy?', required: true, flag: ['any'], show_if: { question: 'allergy', value: 'yes' } },
  {
    id: 'drink',
    type: 'choice',
    label_id: 'Minum apa?',
    label_en: 'Which drink?',
    required: false,
    restricted: false,
    options: [
      { id: 'tea', label_id: 'Teh', label_en: 'Tea' },
      { id: 'water', label_id: 'Air', label_en: 'Water' },
    ],
  },
];

/** Save and publish a version of a form. */
export async function publishForm(w: World, key: string, questions: object[] = ALLERGY, extra: object = {}): Promise<string> {
  const draft = ok(
    await w.manager.put(`/v1/forms/${key}/draft`, { draftId: null, titleId: 'Konsultasi', titleEn: 'Consultation', audience: 'client', reReview: true, questions, ...extra }),
  );
  ok(await w.manager.post(`/v1/forms/${key}/publish`, { draftId: draft.id }));
  return draft.id;
}
export const requireForms = async (w: World, serviceId: string, requirements: object[]) => ok(await w.manager.put(`/v1/services/${serviceId}/requirements`, { requirements }));

export interface Booked {
  id: string;
  code: string;
  client: Client;
  care: string;
  own: string;
}
/** A visit booked at the desk, with a guest holding its private link. */
export async function booked(w: World, start: number, selections: object[], extra: object = {}): Promise<Booked> {
  const b = ok(await bookDesk(w, start, selections, extra));
  const client = await guest();
  client.visitToken = b.token;
  return { id: b.visitId, code: b.code, client, care: `/v1/branches/${w.branch}/care/visits/${b.visitId}`, own: `/v1/visits/${b.visitId}/care` };
}
export const arrive = async (w: World, v: { id: string }) => ok(await w.desk.post(`/v1/branches/${w.branch}/visits/${v.id}/arrive`, { verified: 'code' }));
export const work = async (c: Client, v: Booked) => ok(await c.get(v.care));
export async function begin(w: World, c: Client, v: Booked) {
  await arrive(w, v);
  ok(await c.post(`${v.care}/start`, { version: (await work(c, v)).version }));
  return work(c, v);
}
/** Close every stage in order and finish the visit. */
export async function finish(c: Client, v: Booked) {
  let s = await work(c, v);
  for (const stage of s.stages) {
    s = await work(c, v);
    const now = s.stages.find((x: any) => x.id === stage.id);
    if (now.state === 'planned') ok(await c.post(`${v.care}/stages/${stage.id}`, { action: 'start', version: now.version }));
    const live = (await work(c, v)).stages.find((x: any) => x.id === stage.id);
    if (live.state !== 'complete') ok(await c.post(`${v.care}/stages/${stage.id}`, { action: 'finish', version: live.version }));
  }
  return ok(await c.post(`${v.care}/complete`, { version: (await work(c, v)).version }));
}

/** Move to 10:00 on the next day with an empty calendar and clean units. Sign-ins would have ended overnight, so they are renewed. */
export async function nextDay(): Promise<void> {
  pass(Math.round((at(1, '10:00') - now()) / 60));
  await sql('UPDATE sessions SET expires_at = ?, seen_at = ?, rotated_at = ?', now() + 40_000, now(), now());
  await sql("UPDATE visits SET state = 'cancelled' WHERE state IN ('confirmed','arrived')");
  await sql("UPDATE visits SET state = 'completed' WHERE state = 'in_service'");
  await clean();
}
export const clean = () => sql("UPDATE resets SET state = 'done', done_at = 1 WHERE state = 'open'");
