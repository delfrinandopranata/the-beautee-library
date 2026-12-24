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
  ] = (await ctx.db.many([
    sql`SELECT c.name, c.phone, c.email, c.locale, c.contact, c.source, c.created_at, u.handle AS account, (SELECT code FROM referral_codes WHERE client_id = c.id) AS referral_code FROM clients c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ${clientId}`,
    sql`SELECT v.id, v.code, b.name AS outlet, b.time_zone, v.state, v.starts, v.ends, v.quote_total AS price, v.request_note AS request, v.created_at, v.completed_at,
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
    sql`SELECT COUNT(*) AS n FROM care_notes WHERE client_id = ${clientId} AND body <> '[redacted]'`,
    sql`SELECT p.kind, p.state, p.created_at FROM photos p LEFT JOIN visits v ON v.id = p.visit_id WHERE (p.client_id = ${clientId} OR v.client_id = ${clientId}) AND p.state NOT IN ('withdrawn','deleted') ORDER BY p.created_at DESC LIMIT 200`,
    sql`SELECT v.code AS visit, r.rating, r.body AS text, r.display_name, CASE WHEN r.private = 1 THEN 'private' ELSE r.state END AS state, r.created_at FROM reviews r JOIN visits v ON v.id = r.visit_id WHERE r.client_id = ${clientId} ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
    sql`SELECT v.code AS visit, k.summary, k.state, k.outcome, k.created_at, k.resolved_at FROM cases k JOIN visits v ON v.id = k.visit_id WHERE k.client_id = ${clientId} ORDER BY k.created_at DESC LIMIT 200`,
    sql`SELECT q.name_id, q.name_en, p.visits, p.price, p.state, p.expires_at FROM packages p JOIN package_plans q ON q.id = p.plan_id WHERE p.client_id = ${clientId} LIMIT 200`,
    sql`SELECT q.name_id, q.name_en, p.price, p.state, p.starts_at, p.ends_at FROM memberships p JOIN membership_plans q ON q.id = p.plan_id WHERE p.client_id = ${clientId} LIMIT 200`,
    sql`SELECT a.kind, e.amount, e.at, a.expires_at FROM credit_accounts a JOIN credit_entries e ON e.account_id = a.id WHERE a.client_id = ${clientId} ORDER BY e.at DESC LIMIT ${LIMIT}`,
    sql`SELECT kind, amount, at, expires_at FROM points WHERE client_id = ${clientId} ORDER BY at DESC LIMIT ${LIMIT}`,
    sql`SELECT b.name AS outlet, w.date_from, w.date_to, w.state, w.created_at FROM waitlist w JOIN branches b ON b.id = w.branch_id WHERE w.client_id = ${clientId} ORDER BY w.created_at DESC LIMIT 200`,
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
    visits: (visits ?? []).map(({ id, ...v }) => ({ ...v, treatments: of(items, 'visit_id', id), deposits: of(deposits, 'visit_id', id), refunds: back('visit_id', id) })),
    bills: (bills ?? []).map(({ id, ...b }) => ({ ...b, lines: of(lines, 'invoice_id', id), payments: of(payments, 'invoice_id', id), refunds: back('invoice_id', id) })),
    choices: consents ?? [],
    birthday: birthdays ?? [],
    forms: (forms ?? []).map((f) => ({ ...f, answers: json<unknown>(String(f.answers ?? '{}'), {}) })),
    practitionerNotes: Number(notes?.[0]?.n ?? 0),
    photos: photos ?? [],
    reviews: reviews ?? [],
    complaints: cases ?? [],
    packages: packages ?? [],
    memberships: memberships ?? [],
    credit: credit ?? [],
    points: points ?? [],
    waitlist: waitlist ?? [],
    messages: messages ?? [],
    referrals: invited ?? [],
    tags: (tags ?? []).map((t) => t.tag),
    notes: plain ?? [],
    requests: requests ?? [],
    openedByStaff: views ?? [],
  };
}
