import type { FoundBy } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { type SqlValue, type Statement, sql } from '../../core/db.ts';
import { conflict, notFound } from '../../core/errors.ts';

/** Join fixed SQL text and bound fragments. Text parts are always literals in this code base, never input. */
export function compose(...parts: readonly (string | Statement)[]): Statement {
  const args: SqlValue[] = [];
  let out = '';
  for (const p of parts) {
    if (typeof p === 'string') out += p;
    else {
      out += p.sql;
      args.push(...p.args);
    }
  }
  return { sql: out, args };
}

/** The number without 0 or a country code. Same expression as the index client_phone_key. A match is a hint for a person, never proof of identity. */
export const phoneKey = (alias: string) => {
  const digits = `replace(replace(replace(${alias}.phone,' ',''),'-',''),'+','')`;
  return `CASE WHEN substr(${digits},1,1) = '0' THEN substr(${digits},2) WHEN substr(${digits},1,2) IN ('62','60') THEN substr(${digits},3) ELSE ${digits} END`;
};
export function phoneDigits(value: string): string {
  const digits = value.replace(/[\s+-]/g, '');
  return digits.replace(/^(0|62|60)/, '');
}

/** Newest marketing choice of a client. Expects the client id column as text, for example "c.id". */
export const marketingOk = (column: string) =>
  `COALESCE((SELECT granted FROM consents WHERE client_id = ${column} AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1),0) = 1`;

/**
 * A client belongs to an outlet through a visit, a waiting list entry, or because the desk wrote them down there or found them by their full phone number.
 * The plus sign keeps the lookup on the client's own few visits instead of all visits of the outlet.
 */
export const seenAt = (column: string, branchId: string): Statement =>
  compose(
    `(EXISTS (SELECT 1 FROM visits sv WHERE sv.client_id = ${column} AND +sv.branch_id = `,
    sql`${branchId} AND sv.state NOT IN ('held','expired'))`,
    ` OR EXISTS (SELECT 1 FROM waitlist sw WHERE sw.client_id = ${column} AND sw.branch_id = `,
    sql`${branchId})`,
    ` OR EXISTS (SELECT 1 FROM client_outlets so WHERE so.client_id = ${column} AND so.branch_id = `,
    sql`${branchId}))`,
  );

export interface ClientRow {
  id: string;
  user_id: string | null;
  name: string;
  phone: string;
  email: string;
  locale: 'id' | 'en';
  contact: string;
  source: string;
  found_by: FoundBy | 'unsaid' | null;
  merged_into: string | null;
  anonymized_at: number | null;
  version: number;
  created_at: number;
}

/** A live client of this outlet. Unknown, foreign and merged records all answer the same way. */
export async function branchClient(ctx: Ctx, branchId: string, clientId: string): Promise<ClientRow> {
  const row = await ctx.db.one<ClientRow>(compose(sql`SELECT c.* FROM clients c WHERE c.id = ${clientId} AND c.merged_into IS NULL AND `, seenAt('c.id', branchId)));
  if (!row) throw notFound();
  return row;
}

export function live(c: ClientRow): ClientRow {
  if (c.anonymized_at) throw conflict('client_anonymized');
  return c;
}

export const DAY = 86_400;
/** A visit booked within this time after a message counts as following it. It does not prove the cause. */
export const ATTRIBUTION_DAYS = 14;

/**
 * When a client adds earlier visits to an account, the points, rewards and follow-ups of those visits
 * go along, and so do a refusal and an open legal hold. Used by the account area next to the visits, bills and consents it moves itself.
 */
export function adoptRelations(clientId: string, fromClient: string, visits: readonly string[]): Statement[] {
  const ids = JSON.stringify(visits);
  return [
    sql`UPDATE clients SET found_by = (SELECT found_by FROM clients WHERE id = ${fromClient}) WHERE id = ${clientId} AND found_by IS NULL`,
    // A refusal given without a visit, for example through the stop link, keeps its own date.
    sql`INSERT INTO consents (id, client_id, purpose, granted, document, locale, actor, origin_client_id, at)
        SELECT 'con_' || lower(hex(randomblob(16))), ${clientId}, k.purpose, 0, k.document, k.locale, k.actor, k.origin_client_id, k.at FROM consents k
        WHERE k.client_id = ${fromClient} AND k.purpose IN ('private_photo','portfolio','marketing') AND k.granted = 0
          AND k.rowid = (SELECT n.rowid FROM consents n WHERE n.client_id = k.client_id AND n.purpose = k.purpose ORDER BY n.at DESC, n.rowid DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM consents d WHERE d.client_id = ${clientId} AND d.purpose = k.purpose AND d.granted = 0 AND d.origin_client_id = k.origin_client_id AND d.at = k.at)`,
    sql`INSERT INTO legal_holds (id, client_id, reason, note, actor, at)
        SELECT 'hld_' || lower(hex(randomblob(16))), ${clientId}, h.reason, h.note, h.actor, h.at FROM legal_holds h WHERE h.client_id = ${fromClient} AND h.released_at IS NULL AND ${visits.length} > 0
          AND NOT EXISTS (SELECT 1 FROM legal_holds d WHERE d.client_id = ${clientId} AND d.released_at IS NULL AND d.reason = h.reason AND d.at = h.at AND d.actor = h.actor)`,
    sql`UPDATE credit_accounts SET client_id = ${clientId} WHERE client_id = ${fromClient}
        AND id IN (SELECT account_id FROM credit_entries WHERE source IN (SELECT 'points:' || value FROM json_each(${ids})))`,
    sql`UPDATE points SET client_id = ${clientId} WHERE client_id = ${fromClient} AND (source IN (SELECT 'visit:' || value FROM json_each(${ids}))
        OR EXISTS (SELECT 1 FROM invoices i JOIN json_each(${ids}) j ON j.value = i.visit_id WHERE points.source = 'invoice:' || i.id OR points.source LIKE 'invoice:' || i.id || ':%'))`,
    sql`UPDATE outreach SET client_id = ${clientId} WHERE client_id = ${fromClient} AND visit_id IN (SELECT value FROM json_each(${ids}))`,
    sql`UPDATE OR IGNORE referrals SET referred_id = ${clientId} WHERE referred_id = ${fromClient} AND referrer_id <> ${clientId} AND visit_id IN (SELECT value FROM json_each(${ids}))`,
  ];
}
