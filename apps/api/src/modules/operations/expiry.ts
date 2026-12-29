import { addDays, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { invalid, notFound } from '../../core/errors.ts';
import { every } from '../../core/jobs.ts';
import { type App, id, localDate, obj, read, required, text, version, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { settled, tellManagers } from '../notices.ts';
import { TEAM } from './board.ts';
import { branchParam, oneParam } from './products.ts';

const MOST = 200;
/** Further away is a slip of the keyboard. */
const FAR = 366 * 30;

const todayAt = async (ctx: Ctx, branchId: string) => toLocal(ctx.now, (await getBranch(ctx, branchId)).time_zone).date;

const form = () =>
  obj({
    kind: z.enum(['permit', 'contract', 'insurance', 'certificate', 'other']),
    title: required(120),
    userId: id.nullable(),
    runsOut: localDate,
    remindDays: z.number().int().min(0).max(365),
    note: text(300),
  });
/** The columns of what was filled in. Whoever saves it sees the date, so a day that has come already gives no notice. */
async function filled(ctx: Ctx, branchId: string, f: z.infer<ReturnType<typeof form>>) {
  const today = await todayAt(ctx, branchId);
  if (f.runsOut < addDays(today, -FAR) || f.runsOut > addDays(today, FAR)) throw invalid('invalid_date');
  const remindOn = addDays(f.runsOut, -f.remindDays);
  return {
    kind: f.kind,
    title: f.title,
    user_id: f.userId,
    runs_out: f.runsOut,
    remind_days: f.remindDays,
    remind_on: remindOn,
    tell_on: remindOn > today ? remindOn : f.runsOut > today ? f.runsOut : null,
    note: f.note,
  };
}
const works = async (ctx: Ctx, branchId: string, userId: string | null) => {
  if (userId && !(await ctx.db.one({ sql: `${TEAM} AND u.id = ?`, args: [branchId, userId] }))) throw notFound();
};

/** Tells whoever manages the outlet twice: ahead of time, and on the last day. */
export async function tellExpiry(ctx: Ctx): Promise<void> {
  // The day begins earlier in the east. Dates of tomorrow are read as well, and the clock of each outlet decides.
  const ahead = new Date((ctx.now + 86_400) * 1000).toISOString().slice(0, 10);
  const due = await ctx.db.all<{ id: string; branch_id: string; tell_on: string; runs_out: string; version: number; zone: string }>(
    sql`SELECT e.id, e.branch_id, e.tell_on, e.runs_out, e.version, b.time_zone AS zone FROM expiry_dates e JOIN branches b ON b.id = e.branch_id
      WHERE e.tell_on IS NOT NULL AND e.tell_on <= ${ahead} ORDER BY e.tell_on, e.id LIMIT 20`,
  );
  for (const e of due) {
    const today = toLocal(ctx.now, e.zone).date;
    if (e.tell_on > today) continue;
    const last = e.runs_out <= today;
    await ctx.db.write([
      // Changed or removed since it was read: the next turn looks again.
      guard('not_found', sql`EXISTS (SELECT 1 FROM expiry_dates WHERE id = ${e.id} AND tell_on = ${e.tell_on} AND version = ${e.version})`),
      ...(await tellManagers(ctx, { kind: last ? 'expiry_last' : 'expiry_soon', key: `expiry:${e.id}:${e.version}:${last ? 1 : 0}`, branchId: e.branch_id })),
      sql`UPDATE expiry_dates SET tell_on = ${last ? null : e.runs_out} WHERE id = ${e.id}`,
    ]);
  }
}
every('expiry-dates', false, tellExpiry);

export function expiryRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/expiry-dates',
    tag: 'outlets',
    summary: 'Permits, contracts, insurance and certificates with their last day, the first to run out at the top',
    access: 'staff',
    params: branchParam,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'branch.manage', p.branchId);
      const [items, team] = await ctx.db.many([
        sql`SELECT e.id, e.kind, e.title, e.user_id AS userId, u.name AS person, e.runs_out AS runsOut, e.remind_days AS remindDays, e.remind_on AS remindOn, e.note, e.version
          FROM expiry_dates e LEFT JOIN users u ON u.id = e.user_id WHERE e.branch_id = ${p.branchId} AND e.removed_at IS NULL ORDER BY e.runs_out, e.title, e.id LIMIT ${MOST}`,
        { sql: `${TEAM} ORDER BY u.name LIMIT 200`, args: [p.branchId] },
      ]);
      return { today: await todayAt(ctx, p.branchId), items, team };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expiry-dates',
    tag: 'outlets',
    summary: 'Keep the last day of a permit, contract, insurance or certificate',
    access: 'staff',
    params: branchParam,
    body: form,
    handler: async (ctx, { params: p, body }) => {
      const me = need(ctx, 'branch.manage', p.branchId);
      const row = await filled(ctx, p.branchId, body);
      await works(ctx, p.branchId, body.userId);
      const newOne = newId('exp');
      return {
        status: 201,
        body: { id: newOne },
        write: [
          guard('expiry_full', sql`(SELECT COUNT(*) FROM expiry_dates WHERE branch_id = ${p.branchId} AND removed_at IS NULL) < ${MOST}`),
          insert('expiry_dates', { id: newOne, branch_id: p.branchId, ...row, created_by: me.userId, created_at: ctx.now }),
        ],
        audit: { action: 'expiry.add', target: newOne, branchId: p.branchId, detail: { runsOut: body.runsOut } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expiry-dates/:id',
    method: 'put',
    tag: 'outlets',
    summary: 'Correct an entry, or give it its new last day after it was renewed',
    access: 'staff',
    params: oneParam,
    body: () => form().extend({ version }),
    handler: async (ctx, { params: p, body: { version: seen, ...body } }) => {
      need(ctx, 'branch.manage', p.branchId);
      const was = await ctx.db.one<{ user_id: string | null; runs_out: string }>(
        sql`SELECT user_id, runs_out FROM expiry_dates WHERE id = ${p.id} AND branch_id = ${p.branchId} AND removed_at IS NULL`,
      );
      if (!was) throw notFound();
      const r = await filled(ctx, p.branchId, body);
      // Someone who has left since may stay on an entry that is about them.
      if (body.userId !== was.user_id) await works(ctx, p.branchId, body.userId);
      return {
        body: { version: seen + 1 },
        write: [
          guard('stale_version', sql`EXISTS (SELECT 1 FROM expiry_dates WHERE id = ${p.id} AND version = ${seen} AND removed_at IS NULL)`),
          sql`UPDATE expiry_dates SET kind = ${r.kind}, title = ${r.title}, user_id = ${r.user_id}, runs_out = ${r.runs_out}, remind_days = ${r.remind_days},
            remind_on = ${r.remind_on}, tell_on = ${r.tell_on}, note = ${r.note}, version = version + 1 WHERE id = ${p.id}`,
          ...(r.runs_out === was.runs_out ? [] : [settled(ctx, `expiry:${p.id}`)]),
        ],
        audit: { action: 'expiry.edit', target: p.id, branchId: p.branchId, detail: { from: was.runs_out, to: body.runsOut } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/expiry-dates/:id/remove',
    tag: 'outlets',
    summary: 'Take an entry off the list that no longer matters',
    access: 'staff',
    params: oneParam,
    handler: async (ctx, { params: p }) => {
      need(ctx, 'branch.manage', p.branchId);
      return {
        body: { ok: true },
        write: [
          guard('not_found', sql`EXISTS (SELECT 1 FROM expiry_dates WHERE id = ${p.id} AND branch_id = ${p.branchId} AND removed_at IS NULL)`),
          sql`UPDATE expiry_dates SET removed_at = ${ctx.now}, tell_on = NULL WHERE id = ${p.id}`,
          settled(ctx, `expiry:${p.id}`),
        ],
        audit: { action: 'expiry.remove', target: p.id, branchId: p.branchId },
      };
    },
  });
}
