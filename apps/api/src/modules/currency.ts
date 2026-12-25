import { CURRENCIES, type Currency } from '@tbl/domain';
import * as z from 'zod';
import { need } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { guard, insertMany, json, type Statement, sql } from '../core/db.ts';
import { type App, obj, write } from '../core/router.ts';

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
}
interface Option {
  id: string;
  service_version_id: string;
  group_key: string | null;
  required: number;
  name_id: string;
  name_en: string;
  price_delta: number;
  minutes_delta: number;
  stage_kind: string;
  excludes: string;
  sort: number;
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
        sql`SELECT id, service_id, number, state, effective_at FROM service_versions ORDER BY service_id, effective_at, number`,
        sql`SELECT o.* FROM service_options o JOIN service_versions v ON v.id = o.service_version_id WHERE v.state = 'published'`,
      ])) as [{ currency: Currency }[], Version[], Option[]];
      const now = branches[0]?.currency ?? 'IDR';
      const done = { body: { currency: body.currency }, audit: { action: 'salon.currency', target: body.currency, detail: { from: now, to: body.currency } } };
      if (now === body.currency) return { ...done, write: [] };

      // 50 stays 50: an owner who typed prices before choosing the currency meant the number.
      const step = CURRENCIES[body.currency].decimals - CURRENCIES[now].decimals;
      const scaled = (column: string) => (step >= 0 ? `${column} * ${10 ** step}` : `CAST(round(${column} / ${10 ** -step}.0) AS INTEGER)`);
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
          return { from: v.id, to: newId('ver'), number, at: Math.max(v.effective_at ?? 0, ctx.now) };
        });
      const target = new Map(copies.map((c) => [c.from, c.to]));
      const kept = options.filter((o) => target.has(o.service_version_id));
      const optionIds = new Map(kept.map((o) => [o.id, newId('opt')]));
      const map = JSON.stringify(copies);
      const columns =
        'name_id, name_en, summary_id, summary_en, includes_id, includes_en, prep_id, prep_en, aftercare_id, aftercare_en, price_type, client_minutes, rebook_days, service_id';
      const list = (rows: Option[]) =>
        insertMany(
          'service_options',
          ['id', 'service_version_id', 'group_key', 'required', 'name_id', 'name_en', 'price_delta', 'minutes_delta', 'stage_kind', 'excludes', 'sort'],
          rows.map((o) => [
            optionIds.get(o.id) ?? '',
            target.get(o.service_version_id) ?? '',
            o.group_key,
            o.required,
            o.name_id,
            o.name_en,
            Math.round(o.price_delta * 10 ** step),
            o.minutes_delta,
            o.stage_kind,
            JSON.stringify(json<string[]>(o.excludes, []).map((x) => optionIds.get(x) ?? x)),
            o.sort,
          ]),
        );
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
          {
            sql: `INSERT INTO service_versions (id, number, state, created_by, price_min, price_max, ${columns})
              SELECT json_extract(m.value, '$.to'), json_extract(m.value, '$.number'), 'draft', ?, ${scaled('price_min')}, ${scaled('price_max')}, ${columns}
              FROM json_each(?) m JOIN service_versions v ON v.id = json_extract(m.value, '$.from')`,
            args: [actor.userId, map],
          },
          sql`INSERT INTO service_stages (id, service_version_id, seq, kind, name_id, name_en, minutes, needs)
            SELECT 'stg_' || lower(hex(randomblob(12))), json_extract(m.value, '$.to'), g.seq, g.kind, g.name_id, g.name_en, g.minutes, g.needs
            FROM json_each(${map}) m JOIN service_stages g ON g.service_version_id = json_extract(m.value, '$.from')`,
          ...list(kept),
          sql`UPDATE service_versions SET state = 'published', effective_at = (SELECT json_extract(value, '$.at') FROM json_each(${map}) WHERE json_extract(value, '$.to') = service_versions.id)
            WHERE id IN (SELECT json_extract(value, '$.to') FROM json_each(${map}))`,
          {
            sql: `INSERT INTO policies (id, branch_id, number, state, effective_at, rules, terms_id, terms_en, created_by)
              SELECT 'pol_' || lower(hex(randomblob(12))), branch_id, number + (SELECT COUNT(*) FROM policies x WHERE x.branch_id = p.branch_id), 'published', max(effective_at, ?),
                json_set(rules, '$.depositThreshold', ${scaled("json_extract(rules, '$.depositThreshold')")}), terms_id, terms_en, ?
              FROM policies p WHERE state = 'published' AND json_extract(rules, '$.depositThreshold') > 0 AND (effective_at > ?
                OR id = (SELECT id FROM policies y WHERE y.branch_id = p.branch_id AND y.state = 'published' AND y.effective_at <= ? ORDER BY effective_at DESC, number DESC LIMIT 1))`,
            args: [ctx.now, actor.userId, ctx.now, ctx.now],
          },
          plain(`UPDATE products SET price = ${scaled('price')} WHERE price IS NOT NULL`),
          plain(`UPDATE package_plans SET price = ${scaled('price')}`),
          plain(`UPDATE membership_plans SET price = ${scaled('price')}`),
          plain(`UPDATE outreach_settings SET referral_reward = min(10000000, ${scaled('referral_reward')}), referral_min_sale = ${scaled('referral_min_sale')}`),
          sql`UPDATE branches SET currency = ${body.currency}, version = version + 1`,
        ],
      };
    },
  });
}
