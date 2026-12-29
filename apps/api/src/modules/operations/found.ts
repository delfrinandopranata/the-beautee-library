import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, localDate, obj, read, required, shown, text, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { branchClient, live } from '../crm/shared.ts';
import { tellClient } from '../reminders.ts';
import { branchParam, oneParam } from './products.ts';

/** Someone may write down on Monday what turned up at the weekend, but not much later. */
const OLDEST = 60;

interface ItemRow {
  id: string;
  what: string;
  place: string;
  foundOn: string;
  by: string;
  clientId: string | null;
  client: string | null;
  state: 'kept' | 'returned' | 'gone';
  note: string;
  endedAt: number | null;
  endedBy: string | null;
}

const key = (itemId: string, clientId: string) => `found:${itemId}:${clientId}`;
/** The client hears that something of theirs is here. What it is stays between them and the desk. */
const tell = (ctx: Ctx, branchId: string, itemId: string, clientId: string) =>
  tellClient(ctx, clientId, { kind: 'found_item', key: key(itemId, clientId), branchId, params: { itemId }, byHand: true });
/** The wrong client was chosen. Nobody should come for something that is not theirs. The key may still name a record that was merged since. */
const untell = (itemId: string): Statement => sql`DELETE FROM notifications WHERE event_id > ${`found:${itemId}:`} AND event_id < ${`found:${itemId};`}`;

/** What an outlet keeps for a client, for whoever opens their visit. */
export const keptFor = (branchId: string, clientId: string | null): Statement =>
  sql`SELECT id, what, place FROM found_items WHERE client_id = ${clientId} AND branch_id = ${branchId} AND state = 'kept' ORDER BY found_on LIMIT 5`;

const stillKept = (branchId: string, itemId: string) => guard('found_ended', sql`(SELECT state FROM found_items WHERE id = ${itemId} AND branch_id = ${branchId}) = 'kept'`);

async function getItem(ctx: Ctx, branchId: string, itemId: string) {
  const item = await ctx.db.one<{ id: string; client_id: string | null; state: string }>(
    sql`SELECT id, client_id, state FROM found_items WHERE id = ${itemId} AND branch_id = ${branchId}`,
  );
  if (!item) throw notFound();
  if (item.state !== 'kept') throw conflict('found_ended');
  return item;
}

export function foundRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/found',
    tag: 'desk',
    summary: 'What clients left behind: kept now, longest first, or handed back and given away, newest first. Names only for those who may see clients',
    access: 'staff',
    params: branchParam,
    query: () => z.object({ show: z.enum(['kept', 'ended']).default('kept'), shown: shown(50) }),
    handler: async (ctx, { params: p, query }) => {
      need(ctx, 'resets.work', p.branchId);
      const names = can(ctx, 'clients.read', p.branchId);
      const which = query.show === 'kept' ? "f.state = 'kept' ORDER BY f.found_on, f.created_at, f.id" : "f.state <> 'kept' ORDER BY f.ended_at DESC, f.id DESC";
      const found = await ctx.db.all<ItemRow>({
        sql: `SELECT f.id, f.what, f.place, f.found_on AS foundOn, u.name AS by, f.client_id AS clientId, c.name AS client, f.state, f.note, f.ended_at AS endedAt, e.name AS endedBy
          FROM found_items f JOIN users u ON u.id = f.created_by LEFT JOIN clients c ON c.id = f.client_id LEFT JOIN users e ON e.id = f.ended_by
          WHERE f.branch_id = ? AND ${which} LIMIT ?`,
        args: [p.branchId, query.shown + 1],
      });
      const { rows, more } = cut(found, query.shown);
      return {
        more,
        items: rows.map(({ clientId, client, note, ...f }) => ({
          ...f,
          owned: clientId !== null,
          client: names && clientId ? { id: clientId, name: client } : null,
          note: names ? note : '',
        })),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/found',
    tag: 'desk',
    summary: 'Write down something a client left behind. Whoever works at the desk can say whose it is, and that client is told',
    access: 'staff',
    params: branchParam,
    body: () => obj({ what: required(120), place: text(80), foundOn: localDate, clientId: id.nullable() }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'resets.work', p.branchId);
      const today = toLocal(ctx.now, (await getBranch(ctx, p.branchId)).time_zone).date;
      if (body.foundOn > today || body.foundOn < addDays(today, -OLDEST)) throw invalid('invalid_date');
      if (body.clientId) {
        need(ctx, 'visits.write', p.branchId);
        live(await branchClient(ctx, p.branchId, body.clientId));
      }
      const itemId = newId('fnd');
      return {
        status: 201,
        body: { id: itemId },
        write: [
          insert('found_items', {
            id: itemId,
            branch_id: p.branchId,
            what: body.what,
            place: body.place,
            found_on: body.foundOn,
            client_id: body.clientId,
            created_by: me.userId,
            created_at: ctx.now,
          }),
          ...(body.clientId ? await tell(ctx, p.branchId, itemId, body.clientId) : []),
        ],
        audit: { action: 'found.add', target: itemId, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/found/:id/owner',
    tag: 'desk',
    summary: 'Say whose it is, or that this is not known after all. The client is told, and a client chosen by mistake no longer reads it',
    access: 'staff',
    params: oneParam,
    body: () => obj({ clientId: id.nullable() }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'visits.write', p.branchId);
      const item = await getItem(ctx, p.branchId, p.id);
      if (body.clientId) live(await branchClient(ctx, p.branchId, body.clientId));
      const same = body.clientId === item.client_id;
      return {
        body: { ok: true },
        write: same
          ? []
          : [
              stillKept(p.branchId, p.id),
              // Two colleagues may answer this at the same time. The second one sees what the first one chose.
              guard('stale_version', sql`(SELECT client_id FROM found_items WHERE id = ${p.id}) IS ${item.client_id}`),
              sql`UPDATE found_items SET client_id = ${body.clientId} WHERE id = ${p.id}`,
              ...(item.client_id ? [untell(p.id)] : []),
              ...(body.clientId ? await tell(ctx, p.branchId, p.id, body.clientId) : []),
            ],
        audit: { action: 'found.owner', target: p.id, branchId: p.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/found/:id/end',
    tag: 'desk',
    summary: 'Record that it was handed back, or that the outlet no longer keeps it',
    access: 'staff',
    params: oneParam,
    body: () => obj({ state: z.enum(['returned', 'gone']), note: text(200) }),
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'visits.write', p.branchId);
      await getItem(ctx, p.branchId, p.id);
      return {
        body: { ok: true },
        write: [
          stillKept(p.branchId, p.id),
          sql`UPDATE found_items SET state = ${body.state}, note = ${body.note}, ended_at = ${ctx.now}, ended_by = ${me.userId} WHERE id = ${p.id}`,
        ],
        audit: { action: `found.${body.state}`, target: p.id, branchId: p.branchId },
      };
    },
  });
}
