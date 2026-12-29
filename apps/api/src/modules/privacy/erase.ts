import type { EventSpec } from '../../core/command.ts';
import type { Ctx } from '../../core/context.ts';
import { newId, randomToken } from '../../core/crypto.ts';
import { type Guard, guard, json, type Statement, sql } from '../../core/db.ts';
import { stopWaiting } from '../crm/outreach.ts';
import { compose } from '../crm/shared.ts';
import { phoneForms } from '../frontdesk.ts';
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

/** Letters and digits around a name mean that it is part of another word. */
const whole = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');

/**
 * Records that name a client without pointing at them: the logs of a day, and queue tickets that never became a
 * visit. Full names, phone numbers and email addresses are found. A single name is only looked for around the
 * client's own visits, because colleagues and other clients may carry it too.
 */
export async function eraseMentions(ctx: Ctx, clientId: string): Promise<Statement[]> {
  const people = await ctx.db.all<{ name: string; phone: string; email: string }>(compose('SELECT name, phone, email FROM clients WHERE id IN (', mine(clientId), ')'));
  const forms = [...new Set(people.flatMap((p) => phoneForms(p.phone)))];
  const words = people.flatMap((p) => [p.name, p.email]).filter((x) => x.trim().length > 2 && x !== GONE);
  const patterns = words.map((w) => ({ near: !/[\s@]/.test(w.trim()), find: whole(w.trim()) }));
  if (!patterns.length && !forms.length) return [];
  const logs = await ctx.db.all<{ id: string; exceptions: string; handover: string; near: number }>(
    compose(
      `SELECT d.id, d.exceptions, d.handover, EXISTS (SELECT 1 FROM visits v WHERE v.branch_id = d.branch_id AND v.client_id IN (`,
      mine(clientId),
      `) AND abs(julianday(d.date) - julianday(v.starts, 'unixepoch')) < 3) AS near FROM day_logs d WHERE d.handover <> '' OR d.exceptions LIKE '%"reason":"_%'`,
    ),
  );
  const clean = (text: string, near: boolean): string => {
    const named = patterns.reduce((s, p) => (p.near && !near ? s : s.replace(p.find, GONE)), text);
    return forms.length ? named.replace(/\+?\d[\d\s().-]{6,}\d/g, (n) => (phoneForms(n).some((f) => forms.includes(f)) ? GONE : n)) : named;
  };
  const changed = logs.flatMap((l) => {
    const exceptions = JSON.stringify(json<{ reason?: string }[]>(l.exceptions, []).map((e) => ({ ...e, reason: clean(e.reason ?? '', l.near === 1) })));
    const handover = clean(l.handover, l.near === 1);
    return handover === l.handover && exceptions === l.exceptions ? [] : [sql`UPDATE day_logs SET exceptions = ${exceptions}, handover = ${handover} WHERE id = ${l.id}`];
  });
  const list = JSON.stringify(forms);
  return [
    ...changed,
    ...(forms.length
      ? [
          sql`UPDATE queue_tickets SET name = ${GONE}, phone = '' WHERE phone <> '' AND visit_id IS NULL
            AND replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') IN (SELECT value FROM json_each(${list}))`,
        ]
      : []),
  ];
}

/**
 * Take a person out of the records. Visits, bills, payments and the ledger stay complete, and point at a
 * client without a name, contact or account. The database refuses this while a legal hold is open.
 */
export function eraseWrites(ctx: Ctx, clientId: string, userId: string | null): { write: (Statement | Guard)[]; events: EventSpec[] } {
  const m = mine(clientId);
  const at = (head: string | Statement, column: string, tail = '') => compose(head, ` WHERE ${column} IN (`, m, `)${tail}`);
  const theirs = (head: string, column: string, tail = '') => compose(`${head} WHERE ${column} IN (SELECT id FROM visits WHERE client_id IN (`, m, `))${tail}`);
  /** Rows that hang on the client's own bills, or on a bill or payment of one of their visits. */
  const billed = (head: string, list: string, tail = '') => compose('WITH m AS (', m, `) ${head} IN (${list})${tail}`);
  const visits = 'SELECT id FROM visits WHERE client_id IN (SELECT id FROM m)';
  const bills = `SELECT id FROM invoices WHERE client_id IN (SELECT id FROM m) OR visit_id IN (${visits})`;
  const payments = `SELECT id FROM tenders WHERE invoice_id IN (${bills}) OR visit_id IN (${visits})`;
  const posted = `SELECT id FROM journals WHERE source_type IN ('invoice','sale_cancel','write_off') AND source_id IN (${bills})
    UNION SELECT id FROM journals WHERE source_type = 'goodwill' AND source_id IN (SELECT id FROM credit_accounts WHERE client_id IN (SELECT id FROM m))`;
  return {
    write: [
      ...(Object.keys(CHECKS) as Blocker[]).map((k) => guard(k === 'holds' ? 'legal_hold' : 'erase_blocked', compose('WITH m AS (', m, `) SELECT (${CHECKS[k]}) = 0`))),
      stopWaiting(clientId, 'erased'),
      theirs("UPDATE visits SET request_note = '', home_note = ''", 'id'),
      theirs("UPDATE visit_events SET detail = json_remove(detail, '$.note')", 'visit_id'),
      // For a move the reason was typed in. For every other step it is a fixed word that reports count.
      theirs("UPDATE visit_events SET detail = json_remove(detail, '$.reason')", 'visit_id', " AND kind = 'moved'"),
      theirs("UPDATE visit_stages SET handover = ''", 'visit_id'),
      theirs("UPDATE stage_handoffs SET note = ''", 'visit_id'),
      theirs("UPDATE visit_changes SET selection = json_set(selection, '$.note', '')", 'visit_id'),
      theirs("UPDATE interventions SET note = ''", 'visit_id'),
      theirs(`UPDATE start_overrides SET reason = '${GONE}'`, 'visit_id'),
      theirs("UPDATE usage_sheets SET waste = (SELECT json_group_array(json_set(w.value, '$.reason', '')) FROM json_each(usage_sheets.waste) w)", 'visit_id', " AND waste <> '[]'"),
      compose(
        "UPDATE stock_moves SET reason = '' WHERE reason <> '' AND source LIKE 'usage:%' AND substr(source, 7, instr(substr(source, 7), ':') - 1) IN (SELECT id FROM visit_items WHERE visit_id IN (SELECT id FROM visits WHERE client_id IN (",
        m,
        ')))',
      ),
      theirs("UPDATE deposit_reviews SET reason = ''", 'visit_id'),
      billed("UPDATE refunds SET reason = '' WHERE tender_id", payments),
      billed("UPDATE tenders SET note = '' WHERE id", payments, " AND note <> ''"),
      // An open cart holds the reasons of discounts. An issued bill keeps its figures and service names.
      billed("UPDATE invoices SET cart = NULL, void_reason = CASE WHEN void_reason IS NULL THEN NULL ELSE '' END WHERE id", bills),
      // The words next to a posting go. Date, accounts and amounts stay as posted.
      billed(`UPDATE journals SET memo = '${GONE}' WHERE memo <> '' AND (id`, posted, ` OR reverses IN (${posted}))`),
      theirs(`UPDATE queue_tickets SET name = '${GONE}', phone = ''`, 'visit_id'),
      theirs('DELETE FROM guest_links', 'visit_id'),
      at('DELETE FROM guest_links', 'target_id'),
      compose('DELETE FROM guest_links WHERE party_id IN (SELECT id FROM parties WHERE payer_client_id IN (', m, '))'),
      at('DELETE FROM client_outlets', 'client_id'),
      at("UPDATE intakes SET answers = '{}', flagged = '[]', review_note = ''", 'client_id'),
      at("UPDATE care_notes SET body = '[redacted]', reason = ''", 'client_id'),
      at("UPDATE care_grants SET purpose = '', revoked_at = COALESCE(revoked_at, unixepoch())", 'client_id'),
      at("UPDATE legal_holds SET note = ''", 'client_id', ' AND released_at IS NOT NULL'),
      theirs("UPDATE photos SET state = 'withdrawn', removed_at = unixepoch(), alt_id = '', alt_en = ''", 'visit_id', " AND state NOT IN ('withdrawn','deleted')"),
      at("UPDATE photos SET state = 'withdrawn', removed_at = unixepoch(), alt_id = '', alt_en = ''", 'client_id', " AND state NOT IN ('withdrawn','deleted')"),
      at("UPDATE reviews SET body = '', reply = '', display_name = '', private = 1, state = 'pending'", 'client_id'),
      // The reason a review was hidden stays. The database asks for some words next to it.
      compose(`UPDATE review_decisions SET note = '${GONE}' WHERE note <> '' AND review_id IN (SELECT id FROM reviews WHERE client_id IN (`, m, '))'),
      compose("UPDATE case_notes SET body = '' WHERE case_id IN (SELECT id FROM cases WHERE client_id IN (", m, '))'),
      at("UPDATE cases SET summary = '', outcome = ''", 'client_id'),
      at('DELETE FROM client_notes', 'client_id'),
      at('DELETE FROM client_tags', 'client_id'),
      // The outlet may still have the thing. It stays on the list, without whose it was and without words that could say so.
      at(`UPDATE found_items SET what = '${GONE}', note = '', client_id = NULL`, 'client_id'),
      at('DELETE FROM client_preferences', 'client_id'),
      at('DELETE FROM birthday_consents', 'client_id'),
      at('DELETE FROM referral_codes', 'client_id'),
      ...['referrer_id', 'referred_id'].map((column) =>
        compose(sql`UPDATE referrals SET state = 'rejected', reason = 'erased', decided_at = ${ctx.now}`, ` WHERE state = 'pending' AND ${column} IN (`, m, ')'),
      ),
      at('DELETE FROM notifications', 'client_id'),
      theirs('DELETE FROM notifications', 'visit_id'),
      // Answers kept for repeated requests of the team can show the client. The key stays used, so nothing runs twice.
      billed(
        "UPDATE idempotency SET response = '{}' WHERE response NOT LIKE 'enc:%' AND EXISTS (SELECT 1 FROM (SELECT id AS word FROM m UNION SELECT name FROM clients WHERE length(name) > 2 AND id IN (SELECT id FROM m) UNION SELECT id FROM visits WHERE client_id",
        'SELECT id FROM m',
        ') WHERE instr(response, word) > 0)',
      ),
      compose("DELETE FROM waitlist_offers WHERE state <> 'claimed' AND waitlist_id IN (SELECT id FROM waitlist WHERE client_id IN (", m, '))'),
      at("UPDATE waitlist SET state = 'closed'", 'client_id', " AND state IN ('waiting','offered')"),
      billed(`UPDATE parties SET name = '${GONE}' WHERE payer_client_id IN (SELECT id FROM m) OR id`, `SELECT party_id FROM visits WHERE client_id IN (SELECT id FROM m)`),
      // Nobody is left to answer. The request to delete is closed by whoever completes it.
      at(sql`UPDATE privacy_requests SET state = 'declined', done_at = ${ctx.now}, version = version + 1`, 'client_id', " AND kind <> 'deletion' AND state IN ('open','verified')"),
      at("UPDATE privacy_requests SET detail = '', outcome = CASE WHEN kind = 'deletion' THEN outcome ELSE '' END", 'client_id'),
      at("UPDATE client_merges SET reason = ''", 'into_client_id'),
      compose(
        `UPDATE clients SET name = '${GONE}', phone = '', email = '', contact = 'none', source = '', found_by = NULL, user_id = NULL, anonymized_at = COALESCE(anonymized_at, `,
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
