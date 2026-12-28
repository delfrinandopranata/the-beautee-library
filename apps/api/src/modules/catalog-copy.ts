import { newId } from '../core/crypto.ts';
import { insertMany, json, type Statement, sql } from '../core/db.ts';

export interface StoredOption {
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
export interface VersionCopy {
  from: string;
  to: string;
  number: number;
  /** From when the copy applies. */
  at: number;
  min: number;
  max: number;
}

const COLUMNS =
  'service_id, name_id, name_en, summary_id, summary_en, includes_id, includes_en, prep_id, prep_en, aftercare_id, aftercare_en, price_type, client_minutes, rebook_days';

/** Published versions never change, so other prices mean publishing a copy. The number of statements does not grow with the versions. */
export function copyVersions(copies: readonly VersionCopy[], options: readonly StoredOption[], delta: (o: StoredOption) => number, by: string): Statement[] {
  const target = new Map(copies.map((c) => [c.from, c.to]));
  const kept = options.filter((o) => target.has(o.service_version_id));
  const ids = new Map(kept.map((o) => [o.id, newId('opt')]));
  const map = JSON.stringify(copies);
  return [
    {
      sql: `INSERT INTO service_versions (id, number, state, created_by, price_min, price_max, ${COLUMNS})
        SELECT m.value ->> 'to', m.value ->> 'number', 'draft', ?, m.value ->> 'min', m.value ->> 'max', ${COLUMNS} FROM json_each(?) m JOIN service_versions v ON v.id = m.value ->> 'from'`,
      args: [by, map],
    },
    sql`INSERT INTO service_stages (id, service_version_id, seq, kind, name_id, name_en, minutes, needs)
      SELECT 'stg_' || lower(hex(randomblob(12))), m.value ->> 'to', g.seq, g.kind, g.name_id, g.name_en, g.minutes, g.needs
      FROM json_each(${map}) m JOIN service_stages g ON g.service_version_id = m.value ->> 'from'`,
    ...insertMany(
      'service_options',
      ['id', 'service_version_id', 'group_key', 'required', 'name_id', 'name_en', 'price_delta', 'minutes_delta', 'stage_kind', 'excludes', 'sort'],
      kept.map((o) => [
        ids.get(o.id) ?? '',
        target.get(o.service_version_id) ?? '',
        o.group_key,
        o.required,
        o.name_id,
        o.name_en,
        delta(o),
        o.minutes_delta,
        o.stage_kind,
        JSON.stringify(json<string[]>(o.excludes, []).map((x) => ids.get(x) ?? x)),
        o.sort,
      ]),
    ),
    sql`UPDATE service_versions SET state = 'published', effective_at = (SELECT value ->> 'at' FROM json_each(${map}) WHERE value ->> 'to' = service_versions.id)
      WHERE id IN (SELECT value ->> 'to' FROM json_each(${map}))`,
  ];
}
