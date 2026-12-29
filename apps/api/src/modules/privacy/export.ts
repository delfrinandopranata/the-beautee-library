import type { Ctx } from '../../core/context.ts';
import { json, type SqlValue, type Statement, sql } from '../../core/db.ts';
import { notFound } from '../../core/errors.ts';

/** This client and every record that was merged into theirs. */
export const mine = (clientId: string): Statement => sql`SELECT ${clientId} AS id UNION SELECT id FROM clients WHERE merged_into = ${clientId}`;

type Row = Record<string, SqlValue>;
const LIMIT = 1000;

/**
 * Everything stored about one client, and nothing about anyone else. Other guests of a shared booking or
 * bill appear only as a number. Notes a practitioner wrote for their own work are named, not copied, because they
 * may describe other people. The client can ask the salon to go through them together.
 */
export async function exportOf(ctx: Ctx, clientId: string) {
  const [
    people,
    visits,
    items,
    bills,
    lines,
    payments,
    consents,
    birthdays,
    forms,
    notes,
    photos,
    reviews,
    cases,
    packages,
    memberships,
    credit,
    points,
    waitlist,
    messages,
    tags,
    plain,
    requests,
    views,
    prefs,
    earlier,
    deposits,
    refunds,
    invited,
    waivers,
    decisions,
    remarks,
    changes,
    products,
    groups,
    repeats,
    queue,
    offers,
    uses,
    promos,
    outlets,
    found,
  ] = (await ctx.db.many([
    sql`SELECT c.name, c.phone, c.email, c.locale, c.contact, c.source, c.found_by, c.created_at, u.handle AS account, (SELECT code FROM referral_codes WHERE client_id = c.id) AS referral_code FROM clients c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ${clientId}`,
    sql`SELECT v.id, v.code, b.name AS outlet, b.time_zone, v.state, v.starts, v.ends, v.quote_total AS price, v.request_note AS request, v.home_note AS advice, v.cancel_why AS cancel_reason, v.source, v.created_at, v.completed_at,
            (SELECT COUNT(*) FROM visits o WHERE o.party_id = v.party_id AND o.id <> v.id) AS other_guests
          FROM visits v JOIN branches b ON b.id = v.branch_id WHERE v.client_id = ${clientId} ORDER BY v.starts DESC LIMIT ${LIMIT}`,
    sql`SELECT i.visit_id, i.title_id, i.title_en, s.name AS practitioner, i.price FROM visit_items i JOIN visits v ON v.id = i.visit_id LEFT JOIN staff s ON s.id = i.staff_id WHERE v.client_id = ${clientId} ORDER BY i.visit_id, i.seq LIMIT ${LIMIT * 3}`,
    sql`SELECT i.id, i.number, i.business_date AS date, i.state, i.total, i.tax, i.tip FROM invoices i WHERE i.client_id = ${clientId} AND i.state NOT IN ('draft','void') ORDER BY i.issued_at DESC LIMIT ${LIMIT}`,
    // On a shared bill only the client's own treatments are listed by name.
    sql`SELECT l.invoice_id, l.title_id, l.title_en, l.qty, l.earned AS amount FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          LEFT JOIN visit_items t ON t.id = l.visit_item_id LEFT JOIN visits v ON v.id = t.visit_id
          WHERE i.client_id = ${clientId} AND i.state NOT IN ('draft','void') AND (v.id IS NULL OR v.client_id = ${clientId}) ORDER BY l.invoice_id, l.seq LIMIT ${LIMIT * 3}`,
    sql`SELECT t.invoice_id, t.method, t.amount, t.verified_at AS at FROM tenders t JOIN invoices i ON i.id = t.invoice_id WHERE i.client_id = ${clientId} AND t.state = 'verified' ORDER BY t.verified_at DESC LIMIT ${LIMIT}`,
    sql`SELECT purpose, granted, document AS text, at FROM consents WHERE client_id = ${clientId} ORDER BY at DESC, rowid DESC LIMIT ${LIMIT}`,
    sql`SELECT granted, month, day, at FROM birthday_consents WHERE client_id = ${clientId} ORDER BY at DESC, rowid DESC LIMIT 50`,
    sql`SELECT f.title_id, f.title_en, n.answers, n.submitted_at FROM intakes n JOIN form_templates f ON f.id = n.template_id WHERE n.client_id = ${clientId} ORDER BY n.submitted_at DESC LIMIT 200`,
    // Words the team wrote for each other while working. They are counted, see above.
    sql`SELECT (SELECT COUNT(*) FROM care_notes WHERE client_id = ${clientId} AND body <> '[redacted]')
            + (SELECT COUNT(*) FROM visit_stages s JOIN visits v ON v.id = s.visit_id WHERE v.client_id = ${clientId} AND s.handover <> '')
            + (SELECT COUNT(*) FROM stage_handoffs h JOIN visits v ON v.id = h.visit_id WHERE v.client_id = ${clientId} AND h.note <> '')
            + (SELECT COUNT(*) FROM start_overrides o JOIN visits v ON v.id = o.visit_id WHERE v.client_id = ${clientId})
            + (SELECT COUNT(*) FROM case_notes n JOIN cases k ON k.id = n.case_id WHERE k.client_id = ${clientId} AND n.body <> '') AS n`,
    sql`SELECT p.kind, p.state, p.created_at FROM photos p LEFT JOIN visits v ON v.id = p.visit_id WHERE (p.client_id = ${clientId} OR v.client_id = ${clientId}) AND p.state NOT IN ('withdrawn','deleted') ORDER BY p.created_at DESC LIMIT 200`,
    sql`SELECT v.code AS visit, r.rating, r.body AS text, r.display_name, CASE WHEN r.private = 1 THEN 'private' ELSE r.state END AS state, r.created_at, r.reply AS answer FROM reviews r JOIN visits v ON v.id = r.visit_id WHERE r.client_id = ${clientId} ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
    sql`SELECT v.code AS visit, k.summary, k.state, k.outcome, k.created_at, k.resolved_at FROM cases k JOIN visits v ON v.id = k.visit_id WHERE k.client_id = ${clientId} ORDER BY k.created_at DESC LIMIT 200`,
    sql`SELECT p.id, q.name_id, q.name_en, p.visits, p.price, p.state, p.expires_at FROM packages p JOIN package_plans q ON q.id = p.plan_id WHERE p.client_id = ${clientId} LIMIT 200`,
    sql`SELECT q.name_id, q.name_en, p.price, p.state, p.starts_at, p.ends_at FROM memberships p JOIN membership_plans q ON q.id = p.plan_id WHERE p.client_id = ${clientId} LIMIT 200`,
    sql`SELECT a.kind, e.amount, e.at, a.expires_at FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.client_id = ${clientId} ORDER BY e.at DESC LIMIT ${LIMIT}`,
    sql`SELECT kind, amount, at, expires_at FROM points WHERE client_id = ${clientId} ORDER BY at DESC LIMIT ${LIMIT}`,
    sql`SELECT w.id, b.name AS outlet, b.time_zone, w.date_from, w.date_to, w.state, w.created_at FROM waitlist w JOIN branches b ON b.id = w.branch_id WHERE w.client_id = ${clientId} ORDER BY w.created_at DESC LIMIT 200`,
    // Messages the desk passed on by hand never were a notice in the app.
    sql`SELECT kind, created_at, read_at FROM notifications WHERE client_id = ${clientId} AND audience = 'client'
          UNION ALL SELECT kind, sent_at, NULL FROM outreach WHERE client_id = ${clientId} AND state = 'sent' AND sent_by <> 'system' ORDER BY 2 DESC LIMIT ${LIMIT}`,
    sql`SELECT tag FROM client_tags WHERE client_id = ${clientId}`,
    sql`SELECT body AS text, at FROM client_notes WHERE client_id = ${clientId} ORDER BY at DESC LIMIT 200`,
    sql`SELECT kind, detail, state, outcome, created_at, done_at FROM privacy_requests WHERE client_id = ${clientId} ORDER BY created_at DESC LIMIT 100`,
    sql`SELECT action, at FROM audit WHERE target IN (SELECT ${clientId} UNION SELECT id FROM clients WHERE merged_into = ${clientId}) AND action IN ('client.view','care.read_history','care.list_photos','privacy.export') ORDER BY id DESC LIMIT 200`,
    sql`SELECT key, value, updated_at FROM client_preferences WHERE client_id = ${clientId}`,
    sql`SELECT name, phone, email, created_at FROM clients WHERE merged_into = ${clientId} ORDER BY created_at LIMIT 50`,
    // Money paid towards a visit stands apart from the bill it was used on, and so does money given back.
    sql`SELECT t.visit_id, t.method, t.amount, t.verified_at AS at FROM tenders t JOIN visits v ON v.id = t.visit_id WHERE v.client_id = ${clientId} AND t.purpose = 'deposit' AND t.verified_at IS NOT NULL ORDER BY t.verified_at LIMIT ${LIMIT}`,
    sql`SELECT f.invoice_id, CASE WHEN f.invoice_id IS NULL THEN t.visit_id END AS visit_id, f.number, f.amount, f.business_date AS date FROM refunds f JOIN tenders t ON t.id = f.tender_id
          LEFT JOIN invoices i ON i.id = f.invoice_id LEFT JOIN visits v ON v.id = t.visit_id
          WHERE f.state = 'succeeded' AND CASE WHEN f.invoice_id IS NULL THEN v.client_id ELSE i.client_id END = ${clientId} ORDER BY f.business_date LIMIT ${LIMIT}`,
    sql`SELECT CASE WHEN referrer_id = ${clientId} THEN 'inviter' ELSE 'invited' END AS role, state, created_at FROM referrals WHERE referrer_id = ${clientId} OR referred_id = ${clientId} ORDER BY created_at DESC LIMIT 200`,
    sql`SELECT f.visit_id, f.fee AS amount, CASE f.state WHEN 'approved' THEN 'waived' WHEN 'refused' THEN 'charged' ELSE 'pending' END AS state, f.requested_at AS at
          FROM fee_waivers f JOIN visits v ON v.id = f.visit_id WHERE v.client_id = ${clientId} LIMIT ${LIMIT}`,
    sql`SELECT d.visit_id, d.amount, CASE d.decision WHEN 'keep' THEN 'kept' ELSE 'returned' END AS state, d.reason AS text, d.at FROM deposit_reviews d JOIN visits v ON v.id = d.visit_id
          WHERE v.client_id = ${clientId} LIMIT ${LIMIT}`,
    // What was typed when the visit was moved, cancelled or closed.
    sql`SELECT e.visit_id, e.at, COALESCE(NULLIF(json_extract(e.detail, '$.note'), ''), json_extract(e.detail, '$.reason')) AS text FROM visit_events e JOIN visits v ON v.id = e.visit_id
          WHERE v.client_id = ${clientId} AND (COALESCE(json_extract(e.detail, '$.note'), '') <> '' OR (e.kind = 'moved' AND COALESCE(json_extract(e.detail, '$.reason'), '') <> ''))
          ORDER BY e.id LIMIT ${LIMIT}`,
    sql`SELECT c.visit_id, c.title_id, c.title_en, c.price_delta AS price, c.state, c.created_at FROM visit_changes c JOIN visits v ON v.id = c.visit_id
          WHERE v.client_id = ${clientId} ORDER BY c.created_at LIMIT ${LIMIT}`,
    sql`SELECT c.visit_id, p.name, SUM(c.actual) AS qty, p.base_unit AS unit FROM consumptions c JOIN visits v ON v.id = c.visit_id JOIN products p ON p.id = c.product_id
          WHERE v.client_id = ${clientId} GROUP BY c.visit_id, p.id HAVING SUM(c.actual) > 0 LIMIT ${LIMIT}`,
    // The name of a group can be the name of someone else in it.
    sql`SELECT b.name AS outlet, p.created_at, (SELECT COUNT(*) FROM visits WHERE party_id = p.id) AS guests, COALESCE(p.payer_client_id = ${clientId}, 0) AS payer
          FROM parties p JOIN branches b ON b.id = p.branch_id
          WHERE p.payer_client_id = ${clientId} OR p.id IN (SELECT party_id FROM visits WHERE client_id = ${clientId}) ORDER BY p.created_at DESC LIMIT 200`,
    sql`SELECT b.name AS outlet, s.every_days, s.occurrences, s.created_at FROM series s JOIN branches b ON b.id = s.branch_id WHERE s.client_id = ${clientId} ORDER BY s.created_at DESC LIMIT 200`,
    sql`SELECT b.name AS outlet, q.date, q.number, q.name, q.phone, q.state, q.created_at FROM queue_tickets q JOIN visits v ON v.id = q.visit_id JOIN branches b ON b.id = q.branch_id
          WHERE v.client_id = ${clientId} ORDER BY q.created_at DESC LIMIT 200`,
    sql`SELECT o.waitlist_id, o.starts, o.state FROM waitlist_offers o JOIN waitlist w ON w.id = o.waitlist_id WHERE w.client_id = ${clientId} ORDER BY o.created_at LIMIT ${LIMIT}`,
    sql`SELECT u.package_id, v.code AS visit, u.state, u.created_at FROM package_uses u JOIN packages p ON p.id = u.package_id LEFT JOIN visits v ON v.id = u.visit_id AND v.client_id = ${clientId}
          WHERE p.client_id = ${clientId} ORDER BY u.created_at LIMIT ${LIMIT}`,
    sql`SELECT u.invoice_id, p.name_id, p.name_en, u.amount FROM promo_uses u JOIN promotions p ON p.id = u.promotion_id JOIN invoices i ON i.id = u.invoice_id
          WHERE i.client_id = ${clientId} AND u.released_at IS NULL LIMIT ${LIMIT}`,
    sql`SELECT b.name AS outlet, o.at FROM client_outlets o JOIN branches b ON b.id = o.branch_id WHERE o.client_id = ${clientId}`,
    sql`SELECT b.name AS outlet, f.what, f.found_on, f.state, f.note AS text, f.ended_at FROM found_items f JOIN branches b ON b.id = f.branch_id WHERE f.client_id = ${clientId} ORDER BY f.found_on DESC LIMIT 200`,
  ])) as Row[][];
  const person = people?.[0];
  if (!person) throw notFound();
  const of = (list: Row[] | undefined, key: string, value: SqlValue | undefined) => (list ?? []).filter((x) => x[key] === value).map(({ [key]: _, ...rest }) => rest);
  const back = (key: 'visit_id' | 'invoice_id', value: SqlValue | undefined) =>
    (refunds ?? []).filter((x) => x[key] === value).map(({ invoice_id: _i, visit_id: _v, ...rest }) => rest);
  return {
    madeAt: ctx.now,
    client: { ...person, earlier_records: earlier ?? [] },
    preferences: prefs ?? [],
    visits: (visits ?? []).map(({ id, ...v }) => ({
      ...v,
      treatments: of(items, 'visit_id', id),
      deposits: of(deposits, 'visit_id', id),
      refunds: back('visit_id', id),
      deposit_decisions: of(decisions, 'visit_id', id),
      late_fee: of(waivers, 'visit_id', id),
      changes: of(changes, 'visit_id', id),
      products: of(products, 'visit_id', id),
      remarks: of(remarks, 'visit_id', id),
    })),
    groups: groups ?? [],
    repeats: repeats ?? [],
    queue: queue ?? [],
    bills: (bills ?? []).map(({ id, ...b }) => ({
      ...b,
      lines: of(lines, 'invoice_id', id),
      payments: of(payments, 'invoice_id', id),
      promotions: of(promos, 'invoice_id', id),
      refunds: back('invoice_id', id),
    })),
    choices: consents ?? [],
    birthday: birthdays ?? [],
    forms: (forms ?? []).map((f) => ({ ...f, answers: json<unknown>(String(f.answers ?? '{}'), {}) })),
    practitionerNotes: Number(notes?.[0]?.n ?? 0),
    photos: photos ?? [],
    reviews: reviews ?? [],
    complaints: cases ?? [],
    packages: (packages ?? []).map(({ id, ...p }) => ({ ...p, uses: of(uses, 'package_id', id) })),
    memberships: memberships ?? [],
    credit: credit ?? [],
    points: points ?? [],
    waitlist: (waitlist ?? []).map(({ id, ...x }) => ({ ...x, offers: of(offers, 'waitlist_id', id) })),
    messages: messages ?? [],
    referrals: invited ?? [],
    tags: (tags ?? []).map((t) => t.tag),
    notes: plain ?? [],
    requests: requests ?? [],
    openedByStaff: views ?? [],
    outlets: outlets ?? [],
    leftBehind: found ?? [],
  };
}
