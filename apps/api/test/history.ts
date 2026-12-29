import { env } from 'cloudflare:workers';
import { at, day, sql, type World } from './helpers.ts';

export const DAYS = 300;
export const PER_DAY = 40;

/** Finished work of ten months, 40 visits a day, written straight to the tables with the triggers set aside. */
export async function pastWork(w: World): Promise<void> {
  const triggers = await sql("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'");
  await env.DB.batch(triggers.map((t) => env.DB.prepare(`DROP TRIGGER ${t.name}`)));
  const [ver] = await sql("SELECT id FROM service_versions WHERE service_id = ? AND state = 'published'", w.service.cut);
  const n = DAYS * PER_DAY;
  const seq = `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < ${n})`;
  const start = `(${at(0, '09:00')} - ((n - 1) / ${PER_DAY} + 1) * 86400 + ((n - 1) % ${PER_DAY}) / 4 * 3300)`;
  const date = `date(${start} + 25200, 'unixepoch')`;
  const b = w.branch;
  const staff = `CASE n % 2 WHEN 0 THEN '${w.staff.rani}' ELSE '${w.staff.mira}' END`;
  for (const q of [
    // Guests with an account share a table with the team, so it holds far more people than work here.
    `INSERT INTO users (id, kind, handle, name, password_hash) ${seq} SELECT 'usr_h' || n, 'client', 'k' || n || '@example.test', 'Klien ' || n, 'x' FROM s WHERE n <= ${n / 4}`,
    `INSERT INTO clients (id, name, phone, email, created_at) ${seq} SELECT 'cli_h' || n, 'Klien ' || n, '+62812' || (10000000 + n), 'k' || n || '@example.test', ${start} FROM s WHERE n <= ${n / 4}`,
    `INSERT INTO visits (id, branch_id, code, client_id, source, state, starts, ends, hold_expires, holder, billed, quote_total, price_state, quote_max, created_by, created_at, confirmed_at, arrived_at, started_at, completed_at)
      ${seq} SELECT 'vis_h' || n, '${b}', 'H' || n, 'cli_h' || (n % ${n / 4} + 1), 'online', 'completed', ${start}, ${start} + 3600, 0, 'guest:h' || n, 1, 180000, 'agreed', 180000, 'x', ${start}, ${start}, ${start}, ${start}, ${start} + 3600 FROM s`,
    `INSERT INTO visit_items (id, visit_id, branch_id, seq, service_id, service_version_id, staff_id, starts, ends, price, price_max, price_type, title_id, title_en)
      ${seq} SELECT 'itm_h' || n, 'vis_h' || n, '${b}', 0, '${w.service.cut}', '${ver.id}', ${staff}, ${start}, ${start} + 3600, 180000, 180000, 'fixed', 'Potong', 'Cut' FROM s`,
    `INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) ${seq} SELECT 'clm_p' || n, '${b}', 'vis_h' || n, 'itm_h' || n, ${staff}, ${start}, ${start} + 3600 FROM s`,
    `INSERT INTO claims (id, branch_id, visit_id, item_id, resource_id, starts, ends) ${seq} SELECT 'clm_c' || n, '${b}', 'vis_h' || n, 'itm_h' || n, CASE n % 2 WHEN 0 THEN '${w.unit.chair1}' ELSE '${w.unit.chair2}' END, ${start}, ${start} + 4200 FROM s`,
    `INSERT INTO visit_events (visit_id, at, actor, kind) ${seq} SELECT 'vis_h' || (n % ${n} + 1), 1, 'x', 'confirmed' FROM s`,
    `INSERT INTO resets (id, branch_id, resource_id, visit_id, mandatory, tasks, state, created_at, done_at) ${seq} SELECT 'rst_h' || n, '${b}', '${w.unit.chair1}', 'vis_h' || n, 1, '[]', 'done', ${start}, ${start} + 600 FROM s`,
    `INSERT INTO invoices (id, branch_id, number, visit_id, client_id, state, business_date, subtotal, earned, total, created_by, created_at, issued_at, settled_at)
      ${seq} SELECT 'inv_h' || n, '${b}', 'H-' || n, 'vis_h' || n, 'cli_h' || (n % ${n / 4} + 1), 'settled', ${date}, 180000, 180000, 180000, 'x', ${start}, ${start}, ${start} FROM s`,
    `INSERT INTO invoice_lines (id, invoice_id, seq, kind, ref_id, visit_item_id, title_id, title_en, unit_price, amount, earned) ${seq} SELECT 'lin_h' || n, 'inv_h' || n, 0, 'service', '${w.service.cut}', 'itm_h' || n, 'Potong', 'Cut', 180000, 180000, 180000 FROM s`,
    `INSERT INTO tenders (id, branch_id, purpose, invoice_id, method, amount, state, reference, created_by, created_at, verified_at) ${seq} SELECT 'ten_h' || n, '${b}', 'sale', 'inv_h' || n, 'qris', 180000, 'verified', 'H' || n, 'x', ${start}, ${start} FROM s`,
    `INSERT INTO journals (id, branch_id, date, source_type, source_id, posted, created_by) ${seq} SELECT 'jrn_h' || n, '${b}', ${date}, 'invoice', 'inv_h' || n, 1, 'x' FROM s`,
    `INSERT INTO entries (journal_id, seq, account, debit) ${seq} SELECT 'jrn_h' || n, 0, '1100', 180000 FROM s`,
    `INSERT INTO entries (journal_id, seq, account, credit) ${seq} SELECT 'jrn_h' || n, 1, '4000', 180000 FROM s`,
    `INSERT INTO ledger_days (branch_id, date, account, amount) SELECT j.branch_id, j.date, e.account, SUM(e.credit) - SUM(e.debit) FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.id LIKE 'jrn_h%' GROUP BY j.date, e.account`,
    `INSERT INTO earnings (id, branch_id, staff_id, kind, amount, date, invoice_line_id, source) ${seq} SELECT 'ern_h' || n, '${b}', ${staff}, 'commission', 54000, ${date}, 'lin_h' || n, 'h' || n FROM s`,
    `INSERT INTO visit_stages (id, visit_id, branch_id, item_id, seq, kind, name_id, name_en, planned_minutes, state, staff_id, started_at, completed_at) ${seq} SELECT 'vst_h' || n, 'vis_h' || n, '${b}', 'itm_h' || n, 0, 'hands_on', 'a', 'a', 60, 'complete', ${staff}, ${start}, ${start} + 3600 FROM s`,
    `INSERT INTO consents (id, client_id, visit_id, purpose, granted, document, locale, actor, origin_client_id, at) ${seq} SELECT 'con_h' || n, 'cli_h' || (n % ${n / 4} + 1), 'vis_h' || n, 'terms', 1, 'x', 'id', 'x', 'cli_h1', ${start} FROM s`,
    `INSERT INTO outbox (id, topic, branch_id, dedupe, state, due_at, done_at) ${seq} SELECT 'evt_h' || n, 'visit.completed', '${b}', 'h' || n, 'sent', ${start}, ${start} FROM s`,
    `INSERT INTO notifications (id, event_id, branch_id, visit_id, client_id, audience, kind, created_at, handled_at) ${seq} SELECT 'ntf_h' || n, 'h' || n, '${b}', 'vis_h' || n, 'cli_h1', 'desk', 'confirmed', ${start}, ${start} FROM s`,
    `INSERT INTO audit (at, request_id, actor, branch_id, action, target) ${seq} SELECT ${start}, 'x', 'x', '${b}', 'visit.create', 'vis_h' || n FROM s`,
    `INSERT INTO clock_events (id, staff_id, branch_id, kind, at, actor) ${seq} SELECT 'clk_h' || n, ${staff}, '${b}', CASE (n / 2) % 2 WHEN 0 THEN 'in' ELSE 'out' END, ${at(0, '09:00')} - 86400 * ((n - 1) / 4 + 1) + ((n - 1) % 4) * 14000, 'x' FROM s WHERE n <= ${DAYS * 4}`,
    // Finance closes a month once the next one is over, which also keeps the opening balances short.
    `INSERT INTO periods (branch_id, month, state, closed_by, closed_at) SELECT DISTINCT '${b}', substr(date, 1, 7), 'closed', 'x', 1 FROM journals WHERE id LIKE 'jrn_h%' AND substr(date, 1, 7) < '${day(-31).slice(0, 7)}'`,
    `INSERT INTO period_balances (branch_id, month, account, debit, credit) SELECT p.branch_id, p.month, e.account, SUM(e.debit), SUM(e.credit)
      FROM periods p JOIN journals j ON j.branch_id = p.branch_id AND substr(j.date, 1, 7) <= p.month JOIN entries e ON e.journal_id = j.id GROUP BY p.month, e.account`,
  ]) {
    try {
      await env.DB.prepare(q).run();
    } catch (e) {
      throw new Error(`${q.slice(0, 60)}: ${e}`);
    }
  }
  await env.DB.batch(triggers.map((t) => env.DB.prepare(t.sql)));
}
