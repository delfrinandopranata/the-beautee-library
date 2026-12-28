import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import { type Ctx, client, need } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../../core/db.ts';
import { ApiError, conflict, invalid, notFound } from '../../core/errors.ts';
import { type App, cut, id, money, obj, read, required, shown, version, write } from '../../core/router.ts';
import { clientHere } from '../accounts.ts';
import { featureOn } from '../branches.ts';
import { tellCredit } from '../crm/credit.ts';
import { tellClient } from '../reminders.ts';
import { getItems, getVisit } from '../visits.ts';
import { giftHash, newGiftCode } from './collect.ts';
import { itemParams, needAny, outlet } from './common.ts';
import { ACCOUNT, journalWrites } from './ledger.ts';
import { refundWaits, usablePackages } from './prepaid-rules.ts';

interface Terms {
  serviceIds: string[];
  branchIds: string[];
}

/** What packages can be used for, by name, with the outlets where a client can book it now. */
async function servicesOf(ctx: Ctx, all: readonly Terms[]) {
  const ids = [...new Set(all.flatMap((t) => t.serviceIds))];
  if (!ids.length) return () => [];
  const [names, places] = (await ctx.db.many([
    sql`SELECT s.id, v.name_id AS nameId, v.name_en AS nameEn FROM services s JOIN service_versions v ON v.id =
          (SELECT id FROM service_versions x WHERE x.service_id = s.id AND x.state = 'published' ORDER BY x.effective_at > ${ctx.now}, x.effective_at DESC, x.number DESC LIMIT 1)
        WHERE s.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
    sql`SELECT sb.service_id AS serviceId, b.id, b.slug FROM service_branches sb JOIN services s ON s.id = sb.service_id AND s.status = 'published' JOIN branches b ON b.id = sb.branch_id AND b.status = 'open'
          JOIN branch_features f ON f.branch_id = b.id AND f.feature = 'online_booking' AND f.enabled = 1 WHERE sb.service_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  ])) as [{ id: string; nameId: string; nameEn: string }[], { serviceId: string; id: string; slug: string }[]];
  return (t: Terms) =>
    t.serviceIds.flatMap((serviceId) => {
      const s = names.find((x) => x.id === serviceId);
      return s ? [{ ...s, outlets: places.filter((x) => x.serviceId === serviceId && t.branchIds.includes(x.id)).map((x) => x.slug) }] : [];
    });
}

/** Packages, membership and credit of one client. What can still be used comes first, so a long past never hides it. */
export async function entitlements(ctx: Ctx, clientId: string, n: number) {
  const found = await ctx.db.many([
    sql`SELECT p.id, l.name_id AS nameId, l.name_en AS nameEn, p.visits, p.expires_at AS expiresAt, p.state, p.version, p.terms,
          (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state = 'used') AS used, (SELECT COUNT(*) FROM package_uses u WHERE u.package_id = p.id AND u.state = 'reserved') AS reserved
        FROM packages p JOIN package_plans l ON l.id = p.plan_id WHERE p.client_id = ${clientId}
        ORDER BY p.state IN ('active','frozen') AND p.expires_at > ${ctx.now} AND used + reserved < p.visits DESC, p.expires_at DESC, p.id DESC LIMIT ${n + 1}`,
    sql`SELECT m.id, l.name_id AS nameId, l.name_en AS nameEn, m.state, m.starts_at AS startsAt, m.ends_at AS endsAt, m.version, m.terms FROM memberships m JOIN membership_plans l ON l.id = m.plan_id
        WHERE m.client_id = ${clientId} ORDER BY m.state = 'frozen' OR (m.state = 'active' AND m.ends_at > ${ctx.now}) DESC, m.starts_at DESC, m.id DESC LIMIT ${n + 1}`,
    sql`SELECT a.id, a.kind, a.code_hint AS hint, a.expires_at AS expiresAt, a.state, a.branch_id AS branchId, (SELECT COALESCE(SUM(amount), 0) FROM credit_entries e WHERE e.account_id = a.id) AS balance
        FROM credit_accounts a WHERE a.client_id = ${clientId} ORDER BY balance > 0 AND a.state <> 'closed' AND (a.expires_at IS NULL OR a.expires_at > ${ctx.now}) DESC, a.created_at DESC, a.id DESC LIMIT ${n + 1}`,
  ]);
  const [packages, memberships, credits] = found.map((rows) => cut(rows, n).rows);
  const terms = (packages as { terms: string }[]).map((p) => json<Terms>(p.terms, { serviceIds: [], branchIds: [] }));
  const services = await servicesOf(ctx, terms);
  return {
    packages: (packages as { terms: string }[]).map(({ terms: _, ...p }, i) => ({ ...p, services: terms[i] ? services(terms[i]) : [] })),
    memberships: (memberships as { terms: string }[]).map(({ terms, ...m }) => {
      const t = json<{ serviceDiscountBps?: number; id?: string; en?: string }>(terms, {});
      return { ...m, discountBps: t.serviceDiscountBps ?? 0, terms: { id: t.id ?? '', en: t.en ?? '' } };
    }),
    credits,
    more: found.some((rows) => rows.length > n),
  };
}

/** Tell a client that what they bought was paused, goes on or was cancelled. The reason stays with the salon. */
const tellState = async (
  ctx: Ctx,
  of: { client_id: string; user_id: string | null; frozen_at: number | null; ends: number; version: number },
  n: { of: 'package' | 'membership'; id: string; branchId: string; to: 'paused' | 'continued' | 'cancelled' },
) =>
  tellClient(ctx, of.client_id, {
    kind: `${n.of}_${n.to}`,
    key: `${n.of}_${n.to}:${n.id}:${of.version}`,
    branchId: n.branchId,
    params: { [`${n.of}Id`]: n.id, ...(n.to === 'continued' ? { expires: of.ends + Math.max(0, ctx.now - (of.frozen_at ?? ctx.now)) } : {}) },
    byHand: !of.user_id,
  });

/** Set one package visit aside for a service. The database refuses it when none is left, and nothing is used while the package is being refunded. */
export function reserveWrites(ctx: Ctx, visitId: string, itemId: string, packageId: string): (Statement | Guard)[] {
  return [
    guard('package_unavailable', { sql: `NOT EXISTS (SELECT 1 FROM packages p WHERE p.id = ? AND ${refundWaits('p.invoice_line_id')})`, args: [packageId] }),
    insert('package_uses', { id: newId('use'), package_id: packageId, visit_id: visitId, item_id: itemId, state: 'reserved', created_at: ctx.now }),
  ];
}

export function prepaidRoutes(app: App): void {
  read(app, {
    path: '/v1/me/prepaid',
    tag: 'prepaid',
    summary: 'The signed-in client’s own packages, membership and credit',
    access: 'client',
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { query }) => entitlements(ctx, client(ctx).clientId, query.shown),
  });

  read(app, {
    path: '/v1/gift-balance',
    post: true,
    tag: 'prepaid',
    summary: 'What is left on a gift card, for whoever holds its code. Says nothing about who bought or used it',
    access: 'guest',
    body: () => obj({ code: required(40) }),
    handler: async (ctx, { body }) => {
      const tries = await throttle(ctx, 'gift-balance', ctx.ip, 20, 900);
      const a = await ctx.db.one<{ state: string; expiresAt: number | null; branchId: string; branch: string; timeZone: string; balance: number }>(sql`
        SELECT a.state, a.expires_at AS expiresAt, b.id AS branchId, b.name AS branch, b.time_zone AS timeZone, (SELECT COALESCE(SUM(amount), 0) FROM credit_entries e WHERE e.account_id = a.id) AS balance
        FROM credit_accounts a JOIN branches b ON b.id = a.branch_id WHERE a.kind = 'gift' AND a.code_hash = ${await giftHash(body.code)}`);
      if (!a) throw new ApiError(404, 'credit_unknown');
      // A real card is not a guess, and everyone in the salon may share one address.
      await ctx.db.write([tries.forgive]);
      const { state, ...rest } = a;
      return { ...rest, usable: state === 'active' && (a.expiresAt === null || a.expiresAt > ctx.now) };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/prepaid/:id',
    tag: 'prepaid',
    summary: 'Packages, membership and credit of a client, for the desk',
    access: 'staff',
    params: itemParams,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'pos.sell', params.branchId);
      await clientHere(ctx, params.branchId, params.id);
      return entitlements(ctx, params.id, query.shown);
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/visits/:id/packages',
    tag: 'prepaid',
    summary: 'Package visits set aside for a visit, and packages that could still be used for it',
    access: 'staff',
    params: itemParams,
    handler: async (ctx, { params }) => {
      needAny(ctx, ['visits.read', 'pos.sell'], params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      const [items, uses] = await Promise.all([
        getItems(ctx, v.id),
        ctx.db.all<{
          id: string;
          itemId: string;
          state: string;
        }>(sql`SELECT u.id, u.item_id AS itemId, u.state, l.name_id AS nameId, l.name_en AS nameEn FROM package_uses u JOIN packages p ON p.id = u.package_id
          JOIN package_plans l ON l.id = p.plan_id WHERE u.visit_id = ${v.id} AND u.state <> 'released'`),
      ]);
      return {
        items: await Promise.all(
          items.map(async (i) => {
            const use = uses.find((u) => u.itemId === i.id) ?? null;
            return { id: i.id, title: { id: i.title_id, en: i.title_en }, use, options: use || !v.client_id ? [] : await usablePackages(ctx, v, i.service_id) };
          }),
        ),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/visits/:id/packages',
    tag: 'prepaid',
    summary: 'Use a package visit for one service of a visit. It stays reserved until the service is finished',
    access: 'staff',
    params: itemParams,
    body: () => obj({ itemId: id, packageId: id }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'visits.write', params.branchId);
      const v = await getVisit(ctx, params.id, params.branchId);
      if (!['confirmed', 'arrived', 'in_service', 'completed'].includes(v.state)) throw conflict('invalid_transition');
      const item = (await getItems(ctx, v.id)).find((i) => i.id === body.itemId);
      if (!item) throw notFound();
      if (!(await usablePackages(ctx, v, item.service_id)).some((p) => p.id === body.packageId)) throw conflict('package_unavailable');
      return {
        status: 201,
        body: { ok: true },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM visits WHERE id = ${v.id}) IN ('confirmed','arrived','in_service','completed')`),
          guard('invoice_issued', sql`NOT EXISTS (SELECT 1 FROM invoices WHERE visit_id = ${v.id} AND state <> 'void' AND state <> 'draft')`),
          guard('package_reserved', sql`NOT EXISTS (SELECT 1 FROM package_uses WHERE item_id = ${item.id} AND state <> 'released')`),
          ...reserveWrites(ctx, v.id, item.id, body.packageId),
        ],
        audit: { action: 'package.reserve', target: v.id, branchId: v.branch_id, detail: { packageId: body.packageId } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/package-uses/:id/release',
    tag: 'prepaid',
    summary: 'Give a reserved package visit back to the client’s package',
    access: 'staff',
    params: itemParams,
    body: () => obj({}),
    handler: async (ctx, { params }) => {
      need(ctx, 'visits.write', params.branchId);
      const row = await ctx.db.one<{ package_id: string }>(
        sql`SELECT u.package_id FROM package_uses u JOIN visits v ON v.id = u.visit_id WHERE u.id = ${params.id} AND v.branch_id = ${params.branchId}`,
      );
      if (!row) throw notFound();
      return {
        body: { ok: true },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM package_uses WHERE id = ${params.id}) = 'reserved'`),
          // Whether a late cancellation by the salon costs the package visit is not for the desk to decide.
          guard('waiver_open', sql`NOT EXISTS (SELECT 1 FROM fee_waivers f JOIN package_uses u ON u.visit_id = f.visit_id WHERE u.id = ${params.id} AND f.state = 'pending')`),
          sql`UPDATE package_uses SET state = 'released', decided_at = ${ctx.now} WHERE id = ${params.id}`,
        ],
        audit: { action: 'package.release', target: row.package_id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/packages/:id/freeze',
    tag: 'prepaid',
    summary: 'Pause a package or continue it. Paused days are added to the end',
    access: 'staff',
    params: itemParams,
    body: () => obj({ frozen: z.boolean(), reason: required(200), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.adjust', params.branchId);
      const p = await ctx.db.one<{ state: string; client_id: string; user_id: string | null; frozen_at: number | null; ends: number; version: number }>(
        sql`SELECT state, client_id, (SELECT user_id FROM clients WHERE id = client_id) AS user_id, frozen_at, expires_at AS ends, version FROM packages WHERE id = ${params.id} AND EXISTS (SELECT 1 FROM json_each(terms, '$.branchIds') WHERE value = ${params.branchId})`,
      );
      if (!p) throw notFound();
      if (p.state !== (body.frozen ? 'active' : 'frozen')) throw conflict('invalid_transition');
      return {
        body: { state: body.frozen ? 'frozen' : 'active' },
        write: [
          guard('stale_version', sql`(SELECT version FROM packages WHERE id = ${params.id}) = ${body.version}`),
          ...(body.frozen
            ? [
                guard('package_reserved', sql`NOT EXISTS (SELECT 1 FROM package_uses WHERE package_id = ${params.id} AND state = 'reserved')`),
                sql`UPDATE packages SET state = 'frozen', frozen_at = ${ctx.now}, version = version + 1 WHERE id = ${params.id}`,
              ]
            : [
                sql`UPDATE packages SET state = 'active', expires_at = expires_at + MAX(0, ${ctx.now} - frozen_at), frozen_at = NULL, version = version + 1 WHERE id = ${params.id}`,
              ]),
          ...(await tellState(ctx, p, { of: 'package', id: params.id, branchId: params.branchId, to: body.frozen ? 'paused' : 'continued' })),
        ],
        audit: { action: body.frozen ? 'package.freeze' : 'package.unfreeze', target: params.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/memberships/:id/state',
    tag: 'prepaid',
    summary: 'Pause, continue or cancel a membership. Money is only given back through a refund',
    access: 'staff',
    params: itemParams,
    body: () => obj({ action: z.enum(['freeze', 'unfreeze', 'cancel']), reason: required(200), version }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'pos.adjust', params.branchId);
      const m = await ctx.db.one<{ state: string; client_id: string; user_id: string | null; frozen_at: number | null; ends: number; version: number }>(
        sql`SELECT state, client_id, (SELECT user_id FROM clients WHERE id = client_id) AS user_id, frozen_at, ends_at AS ends, version FROM memberships WHERE id = ${params.id} AND json_extract(terms, '$.branchId') = ${params.branchId}`,
      );
      if (!m) throw notFound();
      const from = { freeze: ['active'], unfreeze: ['frozen'], cancel: ['active', 'frozen'] }[body.action];
      if (!from.includes(m.state)) throw conflict('invalid_transition');
      const step = {
        freeze: sql`UPDATE memberships SET state = 'frozen', frozen_at = ${ctx.now}, version = version + 1 WHERE id = ${params.id}`,
        unfreeze: sql`UPDATE memberships SET state = 'active', ends_at = ends_at + MAX(0, ${ctx.now} - frozen_at), terms = json_set(terms, '$.pausedSeconds', COALESCE(json_extract(terms, '$.pausedSeconds'), 0) + MAX(0, ${ctx.now} - frozen_at)), frozen_at = NULL, version = version + 1 WHERE id = ${params.id}`,
        cancel: sql`UPDATE memberships SET state = 'cancelled', version = version + 1 WHERE id = ${params.id}`,
      }[body.action];
      return {
        body: { ok: true },
        write: [
          guard('stale_version', sql`(SELECT version FROM memberships WHERE id = ${params.id}) = ${body.version}`),
          step,
          ...(await tellState(ctx, m, {
            of: 'membership',
            id: params.id,
            branchId: params.branchId,
            to: ({ freeze: 'paused', unfreeze: 'continued', cancel: 'cancelled' } as const)[body.action],
          })),
        ],
        audit: { action: `membership.${body.action}`, target: params.id, branchId: params.branchId },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/stored-value',
    tag: 'prepaid',
    summary: 'Everything the salon owes in prepaid value, compared with the ledger',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      needAny(ctx, ['plans.manage', 'ledger.read'], params.branchId);
      const [credits, sums, ledger] = (await ctx.db.many([
        sql`SELECT a.id, a.kind, a.code_hint AS hint, a.state, a.expires_at AS expiresAt, a.created_at AS at, c.name AS client, (SELECT COALESCE(SUM(amount), 0) FROM credit_entries e WHERE e.account_id = a.id) AS balance
            FROM credit_accounts a LEFT JOIN clients c ON c.id = a.client_id WHERE a.branch_id = ${params.branchId} ORDER BY a.created_at DESC LIMIT ${query.shown + 1}`,
        sql`SELECT (SELECT COALESCE(SUM(e.amount), 0) FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.branch_id = ${params.branchId}) AS credit,
            (SELECT COALESCE(SUM(m.price - m.recognised), 0) FROM memberships m WHERE json_extract(m.terms, '$.branchId') = ${params.branchId}) AS membership`,
        sql`SELECT e.account, SUM(e.credit - e.debit) AS amount FROM entries e JOIN journals j ON j.id = e.journal_id WHERE e.account IN ('2110','2120','2130') AND j.branch_id = ${params.branchId} GROUP BY e.account`,
      ])) as [unknown[], { credit: number; membership: number }[], { account: string; amount: number }[]];
      const given = cut(credits, query.shown);
      const inLedger = (code: string) => ledger.find((l) => l.account === code)?.amount ?? 0;
      return {
        enabled: await featureOn(ctx, params.branchId, 'stored_value'),
        credits: given.rows,
        more: given.more,
        totals: {
          credit: { owed: sums[0]?.credit ?? 0, ledger: inLedger(ACCOUNT.credit) },
          membership: { owed: sums[0]?.membership ?? 0, ledger: inLedger(ACCOUNT.membership) },
          packages: { ledger: inLedger(ACCOUNT.packages) },
        },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/credits',
    tag: 'prepaid',
    summary: 'Give a client goodwill credit. It becomes a debt of the salon right away',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () => obj({ clientId: id, amount: money.min(1).max(100_000_000), reason: required(200), validDays: z.number().int().min(1).max(1095).nullable().default(null) }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'credit.issue', params.branchId);
      if (!(await featureOn(ctx, params.branchId, 'stored_value'))) throw conflict('stored_value_off');
      const [{ date }, them] = await Promise.all([outlet(ctx, params.branchId), clientHere(ctx, params.branchId, body.clientId)]);
      const accountId = newId('crd');
      const expiresAt = body.validDays ? ctx.now + body.validDays * 86_400 : null;
      return {
        status: 201,
        body: { id: accountId },
        write: [
          insert('credit_accounts', {
            id: accountId,
            kind: 'goodwill',
            client_id: body.clientId,
            branch_id: params.branchId,
            expires_at: expiresAt,
            created_by: actor.id,
            created_at: ctx.now,
          }),
          insert('credit_entries', { id: newId('cre'), account_id: accountId, amount: body.amount, source: 'issue', at: ctx.now }),
          ...journalWrites(ctx, {
            branchId: params.branchId,
            date,
            source: { type: 'goodwill', id: accountId },
            memo: body.reason,
            entries: [
              [ACCOUNT.goodwill, body.amount],
              [ACCOUNT.credit, -body.amount],
            ],
          }),
          ...(await tellCredit(ctx, body.clientId, { accountId, branchId: params.branchId, amount: body.amount, expiresAt, byHand: !them.user_id })),
        ],
        audit: { action: 'credit.issue', target: accountId, branchId: params.branchId, detail: { amount: body.amount } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/credits/:id/state',
    tag: 'prepaid',
    summary: 'Block or unblock a gift or credit balance, or replace a lost gift code',
    access: 'staff',
    params: itemParams,
    body: () => obj({ action: z.enum(['freeze', 'unfreeze', 'new_code']), reason: required(200) }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'credit.issue', params.branchId);
      const a = await ctx.db.one<{ kind: string; state: string }>(sql`SELECT kind, state FROM credit_accounts WHERE id = ${params.id} AND branch_id = ${params.branchId}`);
      if (!a) throw notFound();
      const audit = { action: `credit.${body.action}`, target: params.id, branchId: params.branchId };
      if (body.action === 'new_code') {
        if (a.kind !== 'gift') throw invalid('invalid_transition');
        const next = await newGiftCode();
        return {
          secret: true,
          body: { code: next.code },
          write: [sql`UPDATE credit_accounts SET code_hash = ${next.hash}, code_hint = ${next.hint} WHERE id = ${params.id}`],
          audit,
        };
      }
      const [from, to] = body.action === 'freeze' ? ['active', 'frozen'] : ['frozen', 'active'];
      return {
        body: { state: to },
        write: [
          guard('invalid_transition', sql`(SELECT state FROM credit_accounts WHERE id = ${params.id}) = ${from ?? ''}`),
          sql`UPDATE credit_accounts SET state = ${to ?? ''} WHERE id = ${params.id}`,
        ],
        audit,
      };
    },
  });
}
