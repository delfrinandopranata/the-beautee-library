import type { EventSpec } from '../../core/command.ts';
import type { Ctx } from '../../core/context.ts';
import { newId, randomToken } from '../../core/crypto.ts';
import { type Guard, guard, type Statement, sql } from '../../core/db.ts';
import { stopWaiting } from '../crm/outreach.ts';
import { compose } from '../crm/shared.ts';
import { mine } from './export.ts';

export const GONE = '(dihapus / deleted)';

/** Open business that has to be settled before a person can be taken out of the records. */
const CHECKS = {
  visits:
    "SELECT COUNT(*) FROM visits WHERE client_id IN (SELECT id FROM m) AND (state IN ('confirmed','arrived','in_service') OR (state = 'held' AND hold_expires > unixepoch()))",
  // Also the bills of a group that this person pays for.
  bills: `SELECT COUNT(*) FROM invoices i WHERE state IN ('draft','issued','partially_paid') AND (client_id IN (SELECT id FROM m)
    OR EXISTS (SELECT 1 FROM parties p WHERE p.id = COALESCE(i.party_id, (SELECT party_id FROM visits WHERE id = i.visit_id)) AND p.payer_client_id IN (SELECT id FROM m)))`,
  refunds: "SELECT COUNT(*) FROM refunds f JOIN invoices i ON i.id = f.invoice_id WHERE i.client_id IN (SELECT id FROM m) AND f.state = 'pending'",
  // Money of a client that was neither used, kept under the terms nor given back.
  deposits: `SELECT COUNT(*) FROM visits v WHERE v.client_id IN (SELECT id FROM m) AND EXISTS (SELECT 1 FROM deposit_events WHERE visit_id = v.id AND kind = 'verified')
    AND (SELECT SUM(CASE kind WHEN 'verified' THEN amount WHEN 'applied' THEN -amount WHEN 'withheld' THEN -amount ELSE 0 END) FROM deposit_events WHERE visit_id = v.id)
      > (SELECT COALESCE(SUM(f.amount),0) FROM refunds f JOIN tenders t ON t.id = f.tender_id WHERE t.visit_id = v.id AND f.invoice_id IS NULL AND f.state = 'succeeded')`,
  complaints: "SELECT COUNT(*) FROM cases WHERE client_id IN (SELECT id FROM m) AND state <> 'resolved'",
  holds: 'SELECT COUNT(*) FROM legal_holds WHERE client_id IN (SELECT id FROM m) AND released_at IS NULL',
} as const;
export type Blocker = keyof typeof CHECKS;

export async function erasable(ctx: Ctx, clientId: string) {
  const [counts, value] = (await ctx.db.many([
    compose(
      'WITH m AS (',
      mine(clientId),
      ') SELECT ',
      Object.entries(CHECKS)
        .map(([k, q]) => `(${q}) AS ${k}`)
        .join(', '),
    ),
    compose(
      'WITH m AS (',
      mine(clientId),
      sql`) SELECT (SELECT COALESCE(SUM(e.amount),0) FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.client_id IN (SELECT id FROM m) AND a.state = 'active') AS credit,
        (SELECT COUNT(*) FROM packages WHERE client_id IN (SELECT id FROM m) AND state = 'active' AND expires_at > ${ctx.now}) AS packages,
        (SELECT COUNT(*) FROM memberships WHERE client_id IN (SELECT id FROM m) AND state IN ('active','frozen') AND ends_at > ${ctx.now}) AS memberships,
        (SELECT COUNT(*) FROM invoices WHERE client_id IN (SELECT id FROM m) AND number IS NOT NULL) AS bills,
        (SELECT COUNT(*) FROM visits WHERE client_id IN (SELECT id FROM m)) AS visits`,
    ),
  ])) as [Record<Blocker, number>[], { credit: number; packages: number; memberships: number; bills: number; visits: number }[]];
  const found = counts[0];
  const v = value[0] ?? { credit: 0, packages: 0, memberships: 0, bills: 0, visits: 0 };
  return {
    blockers: (Object.keys(CHECKS) as Blocker[]).flatMap((kind) => ((found?.[kind] ?? 0) > 0 ? [{ kind, n: found?.[kind] ?? 0 }] : [])),
    /** What the client gives up. Someone has to say that the client knows. */
    remaining: { credit: v.credit, packages: v.packages, memberships: v.memberships },
    kept: { bills: v.bills, visits: v.visits },
  };
}

/**
 * Take a person out of the records. Visits, bills, payments and the ledger stay complete, and point at a
 * client without a name, contact or account. The database refuses this while a legal hold is open.
 */
export function eraseWrites(ctx: Ctx, clientId: string, userId: string | null): { write: (Statement | Guard)[]; events: EventSpec[] } {
  const m = mine(clientId);
  const at = (head: string | Statement, column: string, tail = '') => compose(head, ` WHERE ${column} IN (`, m, `)${tail}`);
  const theirs = (head: string, column: string, tail = '') => compose(`${head} WHERE ${column} IN (SELECT id FROM visits WHERE client_id IN (`, m, `))${tail}`);
  return {
    write: [
      ...(Object.keys(CHECKS) as Blocker[]).map((k) => guard(k === 'holds' ? 'legal_hold' : 'erase_blocked', compose('WITH m AS (', m, `) SELECT (${CHECKS[k]}) = 0`))),
      stopWaiting(clientId, 'erased'),
      theirs("UPDATE visits SET request_note = ''", 'id'),
      theirs("UPDATE visit_events SET detail = json_remove(detail, '$.note')", 'visit_id'),
      // For a move the reason was typed in. For every other step it is a fixed word that reports count.
      theirs("UPDATE visit_events SET detail = json_remove(detail, '$.reason')", 'visit_id', " AND kind = 'moved'"),
      theirs("UPDATE visit_stages SET handover = ''", 'visit_id'),
      theirs("UPDATE stage_handoffs SET note = ''", 'visit_id'),
      theirs("UPDATE visit_changes SET selection = json_set(selection, '$.note', '')", 'visit_id'),
      theirs("UPDATE interventions SET note = ''", 'visit_id'),
      theirs(`UPDATE queue_tickets SET name = '${GONE}', phone = ''`, 'visit_id'),
      theirs('DELETE FROM guest_links', 'visit_id'),
      at('DELETE FROM guest_links', 'target_id'),
      at("UPDATE intakes SET answers = '{}', flagged = '[]', review_note = ''", 'client_id'),
      at("UPDATE care_notes SET body = '[redacted]', reason = ''", 'client_id'),
      at("UPDATE care_grants SET purpose = '', revoked_at = COALESCE(revoked_at, unixepoch())", 'client_id'),
      at("UPDATE legal_holds SET note = ''", 'client_id', ' AND released_at IS NOT NULL'),
      theirs("UPDATE photos SET state = 'withdrawn', removed_at = unixepoch(), alt_id = '', alt_en = ''", 'visit_id', " AND state NOT IN ('withdrawn','deleted')"),
      at("UPDATE photos SET state = 'withdrawn', removed_at = unixepoch(), alt_id = '', alt_en = ''", 'client_id', " AND state NOT IN ('withdrawn','deleted')"),
      at("UPDATE reviews SET body = '', display_name = '', private = 1, state = 'pending'", 'client_id'),
      // The reason a review was hidden stays. The database asks for some words next to it.
      compose(`UPDATE review_decisions SET note = '${GONE}' WHERE note <> '' AND review_id IN (SELECT id FROM reviews WHERE client_id IN (`, m, '))'),
      compose("UPDATE case_notes SET body = '' WHERE case_id IN (SELECT id FROM cases WHERE client_id IN (", m, '))'),
      at("UPDATE cases SET summary = '', outcome = ''", 'client_id'),
      at('DELETE FROM client_notes', 'client_id'),
      at('DELETE FROM client_tags', 'client_id'),
      at('DELETE FROM client_preferences', 'client_id'),
      at('DELETE FROM birthday_consents', 'client_id'),
      at('DELETE FROM referral_codes', 'client_id'),
      ...['referrer_id', 'referred_id'].map((column) =>
        compose(sql`UPDATE referrals SET state = 'rejected', reason = 'erased', decided_at = ${ctx.now}`, ` WHERE state = 'pending' AND ${column} IN (`, m, ')'),
      ),
      at('DELETE FROM notifications', 'client_id'),
      compose("DELETE FROM waitlist_offers WHERE state <> 'claimed' AND waitlist_id IN (SELECT id FROM waitlist WHERE client_id IN (", m, '))'),
      at("UPDATE waitlist SET state = 'closed'", 'client_id', " AND state IN ('waiting','offered')"),
      compose(`UPDATE parties SET name = '${GONE}' WHERE payer_client_id IN (`, m, ')'),
      // Nobody is left to answer. The request to delete is closed by whoever completes it.
      at(sql`UPDATE privacy_requests SET state = 'declined', done_at = ${ctx.now}, version = version + 1`, 'client_id', " AND kind <> 'deletion' AND state IN ('open','verified')"),
      at("UPDATE privacy_requests SET detail = '', outcome = CASE WHEN kind = 'deletion' THEN outcome ELSE '' END", 'client_id'),
      at("UPDATE client_merges SET reason = ''", 'into_client_id'),
      compose(
        `UPDATE clients SET name = '${GONE}', phone = '', email = '', contact = 'none', source = '', user_id = NULL, anonymized_at = COALESCE(anonymized_at, `,
        sql`${ctx.now}), version = version + 1 WHERE id IN (`,
        m,
        ')',
      ),
      // The sign-in is closed for good, and stored answers to earlier requests go with it.
      ...(userId
        ? [
            sql`DELETE FROM notifications WHERE user_id = ${userId}`,
            sql`DELETE FROM sessions WHERE user_id = ${userId}`,
            // Reset codes carry the sign-in address.
            sql`DELETE FROM invites WHERE user_id = ${userId}`,
            sql`DELETE FROM idempotency WHERE actor = ${`client:${userId}`}`,
            sql`UPDATE users SET name = ${GONE}, handle = ${newId('del')}, password_hash = ${`!${randomToken(16)}`}, totp_secret = NULL, status = 'ended' WHERE id = ${userId} AND kind = 'client'`,
          ]
        : []),
    ],
    events: [{ topic: 'photos.withdrawn', branchId: null, payload: { clientId }, dedupe: `photos.withdrawn:${clientId}:erase` }],
  };
}
