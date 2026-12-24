import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { databaseCode } from '../src/core/errors.ts';
import { runAllJobs } from '../src/core/jobs.ts';
import { ok } from './care-helpers.ts';
import { drain } from './desk-helpers.ts';
import { complete, doneVisit, draft, issue, payCash, url } from './finance-helpers.ts';
import { at, bookDesk, contact, day, now, pick, sql, type World } from './helpers.ts';

export { at, complete, day, drain, ok, pick, sql, url };

export const system = (when = now()): Ctx => ({
  env,
  db: new Db(env.DB),
  actor: { kind: 'system', id: 'system', csrf: '' },
  requestId: 'req_test',
  locale: 'id',
  now: when,
  ip: '',
  req: new Request('https://internal/cron'),
  setHeader: () => {},
  defer: () => {},
});
/** Deliver waiting events, then run every periodic job once. */
export async function tick(when = now()): Promise<void> {
  const exec = createExecutionContext();
  await drain(when);
  await runAllJobs(system(when));
  await waitOnExecutionContext(exec);
}
/** The rule the database itself reported, for a statement written past the API. */
export async function refusal(text: string, ...args: (string | number | null)[]): Promise<string | null> {
  try {
    await sql(text, ...args);
    return null;
  } catch (e) {
    return databaseCode(e) ?? String(e);
  }
}
export const feature = async (w: World, name: string, enabled = true, branch = w.branch) => ok(await w.owner.put(url(w, 'features', branch), { feature: name, enabled }));

export const clientOf = async (visitId: string): Promise<string> => (await sql('SELECT client_id FROM visits WHERE id = ?', visitId))[0].client_id;
/** A finished visit at a moment in the past, with its own client. Written from a real booking. */
export async function past(w: World, daysAgo: number, o: { clientId?: string; name?: string; phone?: string; services?: object[]; hour?: string } = {}) {
  // The first free day: other visits of the same test file may already hold some.
  const book = (n: number) =>
    bookDesk(
      w,
      at(n, '10:00'),
      o.services ?? [pick(w.service.cut, w.staff.rani)],
      o.clientId ? { clientId: o.clientId, contact: undefined } : { contact: { ...contact(o.name ?? 'Dewi'), phone: o.phone ?? '+62 812 0000 0000' } },
    );
  let r = await book(3);
  for (let n = 4; r.body.code === 'slot_unavailable' && n < 24; n++) r = await book(n);
  const b = ok(r);
  await complete(b.visitId);
  const start = at(-daysAgo, o.hour ?? '10:00');
  await sql('DELETE FROM claims WHERE visit_id = ?', b.visitId);
  await sql(
    'UPDATE visits SET created_at = ?, confirmed_at = ?, arrived_at = ?, starts = ?, ends = ?, completed_at = ? WHERE id = ?',
    start - 86_400,
    start - 86_400,
    start,
    start,
    start + 3600,
    start + 3600,
    b.visitId,
  );
  return { id: b.visitId as string, clientId: await clientOf(b.visitId), token: b.token as string };
}
/** A finished and paid visit through checkout. */
export async function paidVisit(w: World, start: number, selections?: object[], change: object = {}) {
  const v = await doneVisit(w, start, selections);
  const d = await draft(w, change, v.id);
  const i = await issue(w, d);
  if (i.state !== 'settled') await payCash(w, d.id);
  return { ...v, saleId: d.id as string, clientId: await clientOf(v.id) };
}
