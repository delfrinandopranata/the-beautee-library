import { CURRENCIES, type Currency } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, type Statement, sql } from '../core/db.ts';
import { type App, obj, write } from '../core/router.ts';
import { copyVersions, type StoredOption } from './catalog-copy.ts';

/** Records in which an amount was agreed, paid or counted. From the first one on, the currency is fixed. */
const RECORDED = [
  'visits',
  'invoices',
  'tenders',
  'journals',
  'drawers',
  'expenses',
  'purchase_orders',
  'lots',
  'promotions',
  'loyalty_policies',
  'packages',
  'memberships',
  'credit_accounts',
];

interface Version {
  id: string;
  service_id: string;
  number: number;
  state: string;
  effective_at: number | null;
  price_min: number;
  price_max: number;
}

export function currencyRoutes(app: App): void {
  write(app, {
    path: '/v1/currency',
    method: 'put',
    tag: 'outlets',
    summary: 'Choose the currency of the salon. Prices keep the number they were typed with. Refused once money was recorded',
    access: 'staff',
    body: () => obj({ currency: z.enum(Object.keys(CURRENCIES) as [Currency, ...Currency[]]) }),
    handler: async (ctx, { body }) => {
      const actor = need(ctx, 'branch.manage', null);
      const [branches, versions, options] = (await ctx.db.many([
        sql`SELECT DISTINCT currency FROM branches`,
        sql`SELECT id, service_id, number, state, effective_at, price_min, price_max FROM service_versions ORDER BY service_id, effective_at, number`,
        sql`SELECT o.* FROM service_options o JOIN service_versions v ON v.id = o.service_version_id WHERE v.state = 'published'`,
      ])) as [{ currency: Currency }[], Version[], StoredOption[]];
      const now = branches[0]?.currency ?? 'IDR';
      const done = { body: { currency: body.currency }, audit: { action: 'salon.currency', target: body.currency, detail: { from: now, to: body.currency } } };
      if (now === body.currency) return { ...done, write: [] };

      // 50 stays 50: an owner who typed prices before choosing the currency meant the number.
      const step = CURRENCIES[body.currency].decimals - CURRENCIES[now].decimals;
      const scaled = (column: string) => (step >= 0 ? `${column} * ${10 ** step}` : `CAST(round(${column} / ${10 ** -step}.0) AS INTEGER)`);
      const rescaled = (amount: number) => Math.round(amount * 10 ** step);
      const plain = (text: string): Statement => ({ sql: text, args: [] });

      // Published versions never change, so the one in use and the planned ones are published again with their new amounts.
      const published = versions.filter((v) => v.state === 'published');
      const current = new Map(published.filter((v) => (v.effective_at ?? 0) <= ctx.now).map((v) => [v.service_id, v]));
      const highest = new Map<string, number>();
      for (const v of versions) highest.set(v.service_id, Math.max(highest.get(v.service_id) ?? 0, v.number));
      const copies = published
        .filter((v) => (v.effective_at ?? 0) > ctx.now || current.get(v.service_id) === v)
        .map((v) => {
          const number = (highest.get(v.service_id) ?? 0) + 1;
          highest.set(v.service_id, number);
          return { from: v.id, to: newId('ver'), number, at: Math.max(v.effective_at ?? 0, ctx.now), min: rescaled(v.price_min), max: rescaled(v.price_max) };
        });
      return {
        ...done,
        write: [
          guard('currency_in_use', plain(RECORDED.map((t) => `NOT EXISTS (SELECT 1 FROM ${t})`).join(' AND '))),
          // Someone may be saving or publishing a price at this moment. A draft that was published in between would keep its old unit.
          guard(
            'stale_version',
            sql`(SELECT COUNT(*) FROM service_versions) = ${versions.length} AND (SELECT COUNT(*) FROM service_versions WHERE state = 'published') = ${published.length}
              AND (SELECT currency FROM branches LIMIT 1) = ${now}`,
          ),
          plain(`UPDATE service_options SET price_delta = ${scaled('price_delta')} WHERE service_version_id IN (SELECT id FROM service_versions WHERE state = 'draft')`),
          plain(`UPDATE service_versions SET price_min = ${scaled('price_min')}, price_max = ${scaled('price_max')} WHERE state = 'draft'`),
          ...copyVersions(copies, options, (o) => rescaled(o.price_delta), actor.userId),
          {
            sql: `INSERT INTO policies (id, branch_id, number, state, effective_at, rules, terms_id, terms_en, created_by)
              SELECT 'pol_' || lower(hex(randomblob(12))), branch_id, number + (SELECT COUNT(*) FROM policies x WHERE x.branch_id = p.branch_id), 'published', max(effective_at, ?),
                json_set(rules, '$.depositThreshold', ${scaled("json_extract(rules, '$.depositThreshold')")}), terms_id, terms_en, ?
              FROM policies p WHERE state = 'published' AND json_extract(rules, '$.depositThreshold') > 0 AND (effective_at > ?
                OR id = (SELECT id FROM policies y WHERE y.branch_id = p.branch_id AND y.state = 'published' AND y.effective_at <= ? ORDER BY effective_at DESC, number DESC LIMIT 1))`,
            args: [ctx.now, actor.userId, ctx.now, ctx.now],
          },
          plain(`UPDATE products SET price = ${scaled('price')}, next_price = max(1, ${scaled('next_price')}) WHERE price IS NOT NULL`),
          plain(`UPDATE package_plans SET price = ${scaled('price')}`),
          plain(`UPDATE membership_plans SET price = ${scaled('price')}`),
          plain(`UPDATE outreach_settings SET referral_reward = min(10000000, ${scaled('referral_reward')}), referral_min_sale = ${scaled('referral_min_sale')}`),
          sql`UPDATE branches SET currency = ${body.currency}, version = version + 1`,
        ],
      };
    },
  });
}
