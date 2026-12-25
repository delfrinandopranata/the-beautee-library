import * as z from 'zod';
import { type Ctx, can, client, need, staff } from '../core/context.ts';
import { insertMany, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, forbidden, notFound } from '../core/errors.ts';
import { type App, id, lazy, obj, read, text, write } from '../core/router.ts';
import { getVisit, type VisitRow } from './visits.ts';

export const PREFERENCE_KEYS = ['products', 'communication', 'accessibility', 'quiet', 'other'] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];
/** What reception needs to greet and seat someone. The rest is for the person giving the treatment. */
export const DESK_KEYS: readonly PreferenceKey[] = ['communication', 'accessibility', 'quiet'];

const values = lazy(() =>
  obj({
    products: text(300).optional(),
    communication: text(300).optional(),
    accessibility: text(300).optional(),
    quiet: z.enum(['', 'yes']).optional(),
    other: text(300).optional(),
  }),
);

async function preferencesOf(ctx: Ctx, clientId: string | null, keys: readonly PreferenceKey[] = PREFERENCE_KEYS) {
  const rows = clientId
    ? await ctx.db.all<{ key: PreferenceKey; value: string; updated_at: number }>(sql`SELECT key, value, updated_at FROM client_preferences WHERE client_id = ${clientId}`)
    : [];
  const kept = rows.filter((r) => keys.includes(r.key));
  return {
    values: Object.fromEntries(kept.map((r) => [r.key, r.value])) as Partial<Record<PreferenceKey, string>>,
    updatedAt: kept.length ? Math.max(...kept.map((r) => r.updated_at)) : null,
  };
}

/** An empty answer removes the preference. Keys left out stay as they are. */
function savePreferences(ctx: Ctx, clientId: string, input: z.output<ReturnType<typeof values>>, allowed: readonly PreferenceKey[] = PREFERENCE_KEYS): Statement[] {
  const given = allowed.filter((k) => input[k] !== undefined);
  return [
    sql`DELETE FROM client_preferences WHERE client_id = ${clientId} AND key IN (SELECT value FROM json_each(${JSON.stringify(given)}))`,
    ...insertMany(
      'client_preferences',
      ['client_id', 'key', 'value', 'updated_by', 'updated_at'],
      given.filter((k) => input[k]).map((k) => [clientId, k, input[k] ?? '', ctx.actor.id, ctx.now]),
    ),
  ];
}

/**
 * Practitioners see preferences for visits assigned to them, from two days before until a day after.
 * Reception sees the part that helps on arrival.
 */
async function visible(ctx: Ctx, v: VisitRow): Promise<readonly PreferenceKey[]> {
  const me = staff(ctx);
  if (me.staffId && can(ctx, 'visits.own', v.branch_id) && ctx.now > v.starts - 2 * 86_400 && ctx.now < v.ends + 86_400 && !['cancelled', 'expired', 'no_show'].includes(v.state)) {
    if (await ctx.db.one(sql`SELECT 1 FROM visit_items WHERE visit_id = ${v.id} AND staff_id = ${me.staffId}`)) return PREFERENCE_KEYS;
  }
  if (can(ctx, 'visits.read', v.branch_id)) return DESK_KEYS;
  throw forbidden();
}

const params = lazy(() => z.object({ branchId: id, id }));

export function preferenceRoutes(app: App): void {
  read(app, {
    path: '/v1/me/preferences',
    tag: 'account',
    summary: 'What the client told the salon about how they like to be treated',
    access: 'client',
    handler: (ctx) => preferencesOf(ctx, client(ctx).clientId),
  });

  write(app, {
    path: '/v1/me/preferences',
    method: 'put',
    tag: 'account',
    summary: 'Update preferences. An empty answer removes one',
    access: 'client',
    body: values,
    handler: async (ctx, { body }) => ({
      body: { ok: true },
      write: savePreferences(ctx, client(ctx).clientId, body),
      audit: { action: 'preferences.update', target: client(ctx).clientId, detail: { keys: Object.keys(body) } },
    }),
  });

  read(app, {
    path: '/v1/branches/:branchId/visits/:id/preferences',
    tag: 'care',
    summary: 'Preferences for one visit, limited to what this team member needs',
    access: 'staff',
    params,
    handler: async (ctx, { params: p }) => {
      const v = await getVisit(ctx, p.id, p.branchId).catch((e) => {
        // Someone from another outlet learns nothing about which visits exist.
        throw can(ctx, 'visits.read', p.branchId) || can(ctx, 'visits.own', p.branchId) ? e : forbidden();
      });
      const keys = await visible(ctx, v);
      return { ...(await preferencesOf(ctx, v.client_id, keys)), keys };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/preferences',
    method: 'put',
    tag: 'care',
    summary: 'Write down preferences the client mentioned at the desk',
    access: 'staff',
    params,
    body: values,
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'clients.write', p.branchId);
      const v = await getVisit(ctx, p.id, p.branchId);
      if (!v.client_id) throw notFound();
      if (['cancelled', 'expired', 'no_show'].includes(v.state)) throw conflict('invalid_transition');
      if (Object.keys(body).some((k) => !DESK_KEYS.includes(k as PreferenceKey))) throw new ApiError(403, 'forbidden');
      return {
        body: { ok: true },
        write: savePreferences(ctx, v.client_id, body, DESK_KEYS),
        audit: { action: 'preferences.update', target: v.client_id, branchId: p.branchId, detail: { keys: Object.keys(body) } },
      };
    },
  });
}
