import { env } from 'cloudflare:workers';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { dispatch } from '../src/core/jobs.ts';
import { type Client, guest, now, sql } from './helpers.ts';

/** Deliver everything that is due at a moment, as the scheduled run does. */
export async function drain(at = now()): Promise<void> {
  const ctx: Ctx = {
    env,
    db: new Db(env.DB),
    actor: { kind: 'system', id: 'system', csrf: '' },
    requestId: 'req_test',
    locale: 'id',
    now: at,
    ip: '',
    req: new Request('https://internal/cron'),
    setHeader: () => {},
    defer: () => {},
  };
  for (let i = 0; i < 20; i++) if ((await dispatch(ctx, 50)) === 0) return;
}

export const PROOF = 'p'.repeat(43);
/** A registered client with a session. */
export async function account(name: string, extra: object = {}): Promise<Client & { clientId: string }> {
  const c = (await guest()) as Client & { clientId: string };
  const r = await c.post('/v1/account/register', { handle: `${name.toLowerCase()}@client.test`, name, phone: '+62 811 1111 1111', proof: PROOF, ...extra });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  c.clientId = r.body.clientId;
  await c.open();
  return c;
}

export const noticesOf = (visitId: string) => sql('SELECT audience, kind, user_id, client_id, params, handled_at FROM notifications WHERE visit_id = ? ORDER BY id', visitId);
export const eventsOf = (visitId: string, topic: string) =>
  sql('SELECT state, due_at, last_error, payload FROM outbox WHERE topic = ? AND payload LIKE ? ORDER BY due_at', topic, `%${visitId}%`);
