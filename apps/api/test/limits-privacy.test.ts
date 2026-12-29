import { beforeAll, describe, expect, it } from 'vitest';
import { exportOf } from '../src/modules/privacy/export.ts';
import { account } from './desk-helpers.ts';
import { now, sql, type World, world } from './helpers.ts';
import { ok, past, refusal, system, url } from './insight-helpers.ts';

/**
 * Every text column that is no reference, no fixed choice and no id, by what happens to it when a client is erased.
 * The reasons are in docs/explanation/SECURITY.md. A new column fails the first test until it is placed here and there.
 */
const ERASED = `birthday_consents.document care_grants.purpose care_notes.body care_notes.reason case_notes.body cases.summary cases.outcome client_merges.reason
  client_notes.body client_preferences.value client_tags.tag clients.name clients.phone clients.email clients.source day_logs.exceptions day_logs.handover deposit_reviews.reason found_items.what found_items.note
  guest_links.target_id idempotency.response intakes.answers intakes.flagged intakes.review_note interventions.note invites.handle invites.name invoices.cart invoices.void_reason journals.memo
  legal_holds.note notifications.params parties.name photos.alt_id photos.alt_en privacy_requests.detail push_devices.endpoint queue_tickets.name queue_tickets.phone refunds.reason
  review_decisions.note reviews.body reviews.display_name reviews.reply sessions.device stage_handoffs.note start_overrides.reason stock_moves.reason tenders.note usage_sheets.waste
  users.handle users.name users.password_hash users.totp_secret visit_changes.selection visit_events.detail visit_stages.handover visits.request_note visits.home_note`;
/** Belongs to one client and stays, because the books or the proof of a choice would be wrong without it. */
const KEPT = `consents.document invoices.snapshot memberships.terms packages.terms privacy_requests.outcome receipts.reference refunds.reference settlement_lines.reference settlements.bank_reference
  tenders.reference tenders.merchant`;
/** Typed by the team about their own work, with nothing that says which client is meant. */
const UNLINKED = `access_reviews.note launch_confirmations.who blocks.reason book_requests.note cash_moves.reason clock_events.reason clock_requests.reason drawers.note earnings.note equipment_logs.note expenses.description expenses.reason
  lots.note purchase_orders.note receipts.discrepancy roster_exceptions.note saved_reports.name saved_reports.definition bill_payments.reference stock_counts.reason transfers.note expenses.supplier team_notes.body found_items.place team_tasks.body expiry_dates.title expiry_dates.note shift_covers.note`;
/** Written by the program from fixed words, ids, dates and codes. Nobody can type here. */
const FIXED = `access_reviews.accounts audit.action audit.branch_id audit.detail audit.request_id audit.target blocks.source book_requests.date book_requests.entries campaign_sends.reason care_notes.author care_notes.thread_id
  case_notes.author cases.credit_account_id cases.due_on cash_moves.account bill_payments.date bill_payments.source_id client_merges.moved client_notes.author consents.locale counters.name credit_accounts.code_hash credit_accounts.code_hint
  credit_entries.source day_logs.checks day_logs.date drawers.business_date earnings.date earnings.source equipment_logs.next_due equipment_logs.reading expenses.date expenses.invoice_reference
  guest_links.token_hash idempotency.fingerprint idempotency.key interventions.source invites.roles invites.staff_id invites.token_hash invoice_lines.package_use_id invoice_lines.ref_id
  invoice_lines.staff invoice_lines.title_en invoice_lines.title_id invoices.business_date invoices.number journals.date journals.source_id journals.source_type leave_requests.date_from
  leave_requests.date_to lots.expires_on notifications.branch_id notifications.client_id notifications.event_id notifications.visit_id outbox.branch_id outbox.dedupe outbox.delivery_id
  outbox.last_error outbox.payload outbox.request_id outbox.topic outreach.dedupe outreach.reason payout_periods.date_from payout_periods.date_to payout_statements.detail period_balances.month
  periods.month photos.rights photos.storage_key points.policy points.source privacy_requests.verified_how push_key.origin push_key.passes push_key.private_key push_key.public_key purchase_orders.expected_on purchase_orders.lines purchase_orders.number queue_tickets.date
  queue_tickets.selections rate_limits.bucket receipts.invoice_reference receipts.lines recovery_codes.code_hash recovery_drills.checks recovery_drills.source_release referrals.reason
  refunds.business_date refunds.lines refunds.number refunds.restock resets.tasks roster_exceptions.date sessions.csrf sessions.prev_hash sessions.token_hash settlement_lines.issue settlements.date
  settlements.provider settlements.statement_id start_overrides.covers stock_counts.lines stock_moves.on_date stock_moves.origin stock_moves.source tenders.credit_account_id timesheets.date_from
  timesheets.date_to transfers.lines usage_daily.day usage_daily.metric usage_sheets.shortages users.lock_hash visit_changes.title_en visit_changes.title_id visit_items.options visit_items.price_type
  visit_items.title_en visit_items.title_id visit_stages.name_en visit_stages.name_id visits.channel visits.close_reason visits.holder visits.locale waitlist.date_from waitlist.date_to
  waitlist.selections waitlist.weekdays birthday_consents.origin_client_id consents.origin_client_id team_notes.last_day team_tasks.due team_tasks.first_due expiry_dates.runs_out expiry_dates.remind_on expiry_dates.tell_on sales_targets.month ledger_days.date found_items.found_on shift_covers.date shift_covers.hours roster_wishes.date`;
/** The salon's own menu, settings, stock and team. */
const SALON =
  `accounts branch_closures branch_notices branch_questions branches campaigns categories commission_rules finance_settings followup_rules form_templates membership_plans org package_plans policies products promotions recipes
  reset_plans resources roster_rules service_options service_requirements service_stages service_versions staff staff_skills suppliers`.split(/\s+/);
const words = (s: string) => s.trim().split(/\s+/);

/** What the client's copy shows of each table that points at them, also through a visit, bill, package or complaint. */
const EXPORTED: Record<string, RegExp> = {
  birthday_consents: /"month":2,"day":3/,
  cases: /QZX cases\.summary/,
  client_merges: /QZX clients\.name/,
  client_notes: /QZX client_notes\.body/,
  client_outlets: /"outlets":\[\{"outlet":"[^"]+","at":4242/,
  client_preferences: /QZX client_preferences\.value/,
  client_tags: /QZX client_tags\.tag/,
  clients: /Kencana Wulandari/,
  consents: /A consent/,
  consumptions: /"qty":4343,"unit":"g"/,
  credit_accounts: /"kind":"goodwill"/,
  credit_entries: /"amount":4444/,
  deposit_reviews: /QZX deposit_reviews\.reason/,
  found_items: /QZX found_items\.what.*QZX found_items\.note/,
  fee_waivers: /"late_fee":\[\{"amount":4545,"state":"pending"/,
  intakes: /QZX intakes\.answers/,
  invoice_lines: /invoice line/,
  invoices: /"number":"BILL-1"/,
  memberships: /"price":4646/,
  notifications: /"messages":\[\{"kind":"notice_kind"/,
  outreach: /"kind":"rebooking"/,
  package_uses: /"uses":\[\{"visit":"[A-Z0-9]+","state":"used"/,
  packages: /"price":4747/,
  parties: /"groups":\[\{"outlet":"[^"]+","created_at":\d+,"guests":2,"payer":0/,
  photos: /"photos":\[\{"kind":"before"/,
  points: /"amount":4848/,
  privacy_requests: /QZX privacy_requests\.detail/,
  promo_uses: /"promotions":\[\{"name_id":"A promotion"/,
  queue_tickets: /QZX queue_tickets\.name/,
  referral_codes: /"referral_code":"FRIENDCODE"/,
  referrals: /"role":"inviter"/,
  refunds: /"amount":4949/,
  reviews: /QZX reviews\.body/,
  series: /"every_days":37/,
  tenders: /"method":"qris","amount":5000/,
  visit_changes: /"changes":\[\{/,
  visit_events: /QZX visit_events\.detail/,
  visit_items: /"practitioner":"/,
  visits: /QZX visits\.request_note.*QZX visits\.home_note/,
  waitlist: /"date_from":"2031-02-03"/,
  waitlist_offers: /"offers":\[\{"starts":5050/,
};
/** Counted in the copy with the advice to go through them together, because they may describe other people. */
const COUNTED = ['care_notes', 'case_notes', 'stage_handoffs', 'start_overrides', 'visit_stages'];
const NOT_EXPORTED: Record<string, string> = {
  campaign_sends: 'why a message was or was not sent. The messages that were sent are listed',
  care_grants: 'permission of a colleague to look. The looking itself is listed under openedByStaff',
  claims: 'the time and room held for a visit, which is listed with its time',
  deposit_events: 'the steps of a payment that is listed with its result',
  duplicate_dismissals: 'names another person who is not the client',
  earnings: 'pay of the team',
  guest_links: 'keys that open a visit. Only a fingerprint of them is stored',
  interventions: 'a planning note about the calendar of the outlet',
  legal_holds: 'may concern a dispute or an authority. The salon answers for it when asked',
  resets: 'cleaning of a room',
  review_decisions: 'the state of the review is listed',
  settlement_lines: 'the bank statement of the salon',
  usage_sheets: 'waste and shortages of the store. The products used are listed',
};

let w: World;
beforeAll(async () => {
  w = await world();
});
const columns = async () =>
  (
    await sql(`SELECT t.name AS tab, t.sql AS ddl, c.name AS col, c.type, EXISTS (SELECT 1 FROM pragma_foreign_key_list(t.name) f WHERE f."from" = c.name) AS ref
      FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite_%' AND t.name NOT LIKE '_cf%' AND t.name NOT LIKE 'd1_%'`)
  ).filter((c) => c.tab !== 'guard');
const chosen = (c: any) => new RegExp(`\\b${c.col}\\b[^,\\n]*CHECK \\(${c.col} IN`).test(c.ddl);
const plainName = (n: string) => ['id', 'created_by', 'actor', 'state', 'kind', 'slug', 'code'].includes(n) || n.endsWith('_by');
let count = 0;
/** A row with every required column filled, so that a test names only what it is about. */
async function row(table: string, given: Record<string, string | number | null>) {
  const need = await sql(`SELECT name, type FROM pragma_table_info('${table}') WHERE "notnull" = 1 AND dflt_value IS NULL`);
  const all: Record<string, string | number | null> = { ...Object.fromEntries(need.map((c) => [c.name, c.type === 'TEXT' ? `x${count++}` : 1])), ...given };
  await sql(
    `INSERT INTO ${table} (${Object.keys(all)
      .map((k) => `"${k}"`)
      .join(',')}) VALUES (${Object.keys(all)
      .map(() => '?')
      .join(',')})`,
    ...Object.values(all),
  );
}
/** The whole database, row by row, as [table, column, text]. */
async function dump(): Promise<[string, string, string][]> {
  const out: [string, string, string][] = [];
  for (const { name } of await sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf%' AND name NOT LIKE 'sqlite_%'"))
    for (const r of await sql(`SELECT * FROM "${name}"`)) for (const [k, v] of Object.entries(r)) out.push([name, k, String(v)]);
  return out;
}
async function erase(clientId: string) {
  const { id } = ok(await w.manager.post(url(w, `clients/${clientId}/privacy-requests`), { kind: 'deletion', detail: 'QZX privacy_requests.detail' }));
  ok(await w.manager.post(url(w, `privacy/requests/${id}/verify`), { how: 'document', version: 1 }));
  ok(await w.manager.post(url(w, `privacy/requests/${id}/complete`), { outcome: '', forfeits: true, version: 2 }));
}

describe('the records of one client', () => {
  it('have a decision for every text column in the database', async () => {
    const placed = [ERASED, KEPT, UNLINKED, FIXED].flatMap(words);
    expect(placed.filter((x, i) => placed.indexOf(x) !== i)).toEqual([]);
    const found = (await columns()).filter((c) => c.type === 'TEXT' && !c.ref && !chosen(c) && !plainName(c.col) && !SALON.includes(c.tab)).map((c) => `${c.tab}.${c.col}`);
    expect(found.filter((c) => !placed.includes(c))).toEqual([]);
    expect(placed.filter((c) => !found.includes(c))).toEqual([]);
  });

  it('are all in their own copy, and erasing leaves none of the words anyone typed about them in the whole database', async () => {
    const m = (column: string) => `QZX ${column}`;
    const c = await account('Kencana');
    await sql("UPDATE clients SET name = 'Kencana Wulandari' WHERE id = ?", c.clientId);
    const v = await past(w, 9, { clientId: c.clientId });
    const other = await past(w, 9, { name: 'Tamu Lain', phone: '0899 7000 1111' });
    const [visit_id, client_id, branch_id] = [v.id, c.clientId, w.branch];
    const user_id = (await sql('SELECT user_id FROM clients WHERE id = ?', client_id))[0].user_id;
    const [item] = await sql('SELECT id, service_id FROM visit_items WHERE visit_id = ?', visit_id);
    const [stage] = await sql('SELECT id FROM visit_stages WHERE visit_id = ?', visit_id);
    const staff = w.staff.rani;
    await sql('UPDATE visits SET request_note = ?, home_note = ? WHERE id = ?', m('visits.request_note'), m('visits.home_note'), visit_id);
    const stageId: string = stage?.id ?? 'stg_q';
    if (stage) await sql('UPDATE visit_stages SET handover = ? WHERE id = ?', m('visit_stages.handover'), stage.id);
    else await row('visit_stages', { id: 'stg_q', visit_id, branch_id, item_id: item.id, state: 'complete', kind: 'service', handover: m('visit_stages.handover') });
    await sql("UPDATE clients SET phone = '0813 5550 0123', source = ? WHERE id = ?", m('clients.source'), client_id);
    await sql('UPDATE users SET totp_secret = ? WHERE id = ?', m('users.totp_secret'), user_id);
    await sql('UPDATE sessions SET device = ? WHERE user_id = ?', m('sessions.device'), user_id);
    await row('push_devices', { session_id: (await sql('SELECT id FROM sessions WHERE user_id = ?', user_id))[0].id, endpoint: m('push_devices.endpoint') });
    await row('invites', { kind: 'reset', user_id, handle: m('invites.handle'), name: m('invites.name'), roles: '[]', expires_at: now() + 999 });
    await row('visit_events', { id: 900001, visit_id, kind: 'moved', detail: JSON.stringify({ note: m('visit_events.detail'), reason: m('visit_events.detail') }) });
    await row('visit_changes', { visit_id, item_id: item.id, kind: 'price', state: 'declined', selection: JSON.stringify({ type: 'price', note: m('visit_changes.selection') }) });
    await row('interventions', { branch_id, visit_id, reason: 'overrun', state: 'resolved', note: m('interventions.note') });
    await row('stage_handoffs', { visit_id, item_id: item.id, to_staff_id: staff, note: m('stage_handoffs.note') });
    await row('start_overrides', { visit_id, branch_id, covers: '{}', reason: m('start_overrides.reason') });
    await row('form_templates', { id: 'frm_q', key: 'q', number: 1, questions: '[]', state: 'published' });
    await row('intakes', {
      client_id,
      visit_id,
      branch_id,
      template_id: 'frm_q',
      answers: `{"a":"${m('intakes.answers')}"}`,
      flagged: `["${m('intakes.flagged')}"]`,
      review_note: m('intakes.review_note'),
    });
    await row('care_notes', { client_id, visit_id, branch_id, kind: 'formula', body: m('care_notes.body'), reason: m('care_notes.reason') });
    await row('care_grants', { user_id: w.manager.userId, client_id, branch_id, purpose: m('care_grants.purpose') });
    await row('legal_holds', { client_id, reason: 'dispute', note: m('legal_holds.note'), released_at: 1, released_by: 'x' });
    await row('photos', { branch_id, client_id, visit_id, kind: 'before', content_type: 'image/png', alt_id: m('photos.alt_id'), alt_en: m('photos.alt_en') });
    await row('reviews', {
      id: 'rev_q',
      visit_id,
      branch_id,
      client_id,
      rating: 5,
      body: m('reviews.body'),
      private: 0,
      display_name: m('reviews.display_name'),
      reply: m('reviews.reply'),
    });
    await row('review_decisions', { review_id: 'rev_q', state: 'hidden', reason: 'personal_data', note: m('review_decisions.note') });
    await row('cases', { id: 'cas_q', branch_id, visit_id, client_id, summary: m('cases.summary'), outcome: m('cases.outcome'), state: 'resolved', origin: 'desk' });
    await row('case_notes', { case_id: 'cas_q', body: m('case_notes.body') });
    await row('client_notes', { client_id, branch_id, body: m('client_notes.body') });
    await row('found_items', { client_id, branch_id, what: m('found_items.what'), note: m('found_items.note'), created_by: w.manager.userId });
    await row('client_tags', { client_id, tag: m('client_tags.tag') });
    await row('client_outlets', { client_id, branch_id: w.other, how: 'phone', at: 4242 });
    await row('client_preferences', { client_id, key: 'other', value: m('client_preferences.value') });
    await row('birthday_consents', { client_id, granted: 1, month: 2, day: 3, document: m('birthday_consents.document') });
    await row('notifications', { client_id, audience: 'client', kind: 'notice_kind', created_at: now() + 99, params: `{"x":"${m('notifications.params')}"}` });
    await row('notifications', { id: 'ntf_staff', visit_id, branch_id, audience: 'staff', params: `{"x":"${m('notifications.params')}"}` });
    await row('clients', { id: 'cli_old', name: m('clients.name'), phone: m('clients.phone'), email: m('clients.email'), merged_into: client_id });
    await row('client_merges', { from_client_id: 'cli_old', into_client_id: client_id, reason: m('client_merges.reason'), moved: '{}' });
    // Someone else pays for the group. Its name still says who was in it.
    await row('parties', { id: 'pty_q', branch_id, name: m('parties.name'), payer_client_id: other.clientId });
    await sql("UPDATE visits SET party_id = 'pty_q' WHERE id IN (?, ?)", visit_id, other.id);
    await row('guest_links', { purpose: 'claim', target_id: client_id, expires_at: now() + 999 });
    await row('queue_tickets', {
      id: 'que_1',
      branch_id,
      date: '2026-01-01',
      number: 901,
      visit_id,
      name: m('queue_tickets.name'),
      phone: m('queue_tickets.phone'),
      selections: '[]',
      state: 'left',
    });
    await row('queue_tickets', {
      id: 'que_2',
      branch_id,
      date: '2026-01-01',
      number: 902,
      name: m('queue_tickets.name'),
      phone: '+62 813-5550-0123',
      selections: '[]',
      state: 'left',
    });
    // Money: a sale that was given up, a payment, a refund, and the posting that repeats the reason.
    await row('invoices', {
      id: 'inv_q',
      branch_id,
      client_id,
      state: 'draft',
      business_date: '2026-01-01',
      void_reason: m('invoices.void_reason'),
      cart: `{"discounts":[{"reason":"${m('invoices.cart')}"}]}`,
    });
    await sql("UPDATE invoices SET state = 'void' WHERE id = 'inv_q'");
    await row('tenders', {
      id: 'ten_q',
      branch_id,
      purpose: 'deposit',
      visit_id,
      method: 'qris',
      amount: 5000,
      state: 'verified',
      verified_at: 1,
      note: m('tenders.note'),
      reference: 'KEEP tenders.reference',
    });
    await row('refunds', { branch_id, tender_id: 'ten_q', amount: 5000, lines: '[]', reason: m('refunds.reason'), state: 'failed', payout: 'original' });
    await row('deposit_reviews', { visit_id, branch_id, amount: 5000, decision: 'keep', reason: m('deposit_reviews.reason') });
    for (const [id, type, source] of [
      ['jrn_a', 'write_off', 'inv_q'],
      ['jrn_b', 'goodwill', 'crd_q'],
    ] as const) {
      await row('journals', { id, branch_id, date: '2099-01-01', source_type: type, source_id: source, memo: m('journals.memo') });
      await row('entries', { journal_id: id, seq: 1, account: '1010', debit: 100, credit: 0 });
      await row('entries', { journal_id: id, seq: 2, account: '4000', debit: 0, credit: 100 });
      await sql('UPDATE journals SET posted = 1 WHERE id = ?', id);
    }
    await row('credit_accounts', { id: 'crd_q', kind: 'goodwill', client_id, branch_id });
    // Products used and wasted on the visit.
    await row('products', { id: 'prd_q', sku: 'q', kind: 'backbar', base_unit: 'g' });
    await row('lots', { id: 'lot_q', product_id: 'prd_q', code: 'q' });
    await row('stock_moves', { branch_id, product_id: 'prd_q', lot_id: 'lot_q', qty: 5, kind: 'receive', source: 'r', reason: 'KEEP other move' });
    await row('stock_moves', { branch_id, product_id: 'prd_q', lot_id: 'lot_q', qty: -1, kind: 'waste', source: `usage:${item.id}:1`, reason: m('stock_moves.reason') });
    await row('usage_sheets', { item_id: item.id, visit_id, branch_id, state: 'recorded', waste: `[{"lotId":"lot_q","qty":1,"reason":"${m('usage_sheets.waste')}"}]` });
    await row('idempotency', { actor: 'usr_desk', key: 'q', response: JSON.stringify({ id: visit_id, guest: m('idempotency.response') }) });
    // Notes of a day name people in the middle of other sentences.
    await row('day_logs', {
      id: 'day_q',
      branch_id,
      date: '2025-03-01',
      kind: 'closing',
      checks: '[]',
      handover: 'Telepon kencana  wulandari (+62 813-5550-0123) besok. Kencana Wulandarini datang jam 9.',
      exceptions: '[{"key":"visits_to_decide","count":1,"reason":"Kencana Wulandari belum bayar"}]',
    });
    // The rest of what the salon can know about someone.
    await row('consents', { client_id, purpose: 'marketing', granted: 1, document: 'A consent', locale: 'id' });
    await row('credit_entries', { account_id: 'crd_q', amount: 4444 });
    await row('consumptions', {
      stage_id: stageId,
      visit_id,
      branch_id,
      service_id: item.service_id,
      product_id: 'prd_q',
      lot_id: 'lot_q',
      expected: 1,
      actual: 4343,
      staff_id: staff,
    });
    await row('fee_waivers', { visit_id, branch_id, fee: 4545, state: 'pending' });
    await row('membership_plans', { id: 'mpl_q', state: 'active' });
    await row('memberships', { plan_id: 'mpl_q', client_id, state: 'active', terms: '{}', price: 4646 });
    await row('package_plans', { id: 'ppl_q', service_ids: '[]', branch_ids: '[]', state: 'active' });
    await row('packages', { id: 'pkg_q', plan_id: 'ppl_q', client_id, visits: 5, price: 4747, terms: '{}', state: 'active', expires_at: now() + 9999 });
    await row('package_uses', { package_id: 'pkg_q', visit_id, item_id: item.id, state: 'used' });
    await row('points', { client_id, kind: 'earn', amount: 4848, policy: '{}' });
    await row('invoices', { id: 'inv_s', branch_id, client_id, state: 'draft', business_date: '2026-01-02' });
    await row('invoice_lines', { invoice_id: 'inv_s', seq: 1, kind: 'product', title_id: 'invoice line', title_en: 'invoice line' });
    await sql("UPDATE invoices SET state = 'settled', number = 'BILL-1', total = 1 WHERE id = 'inv_s'");
    await row('promotions', { id: 'prm_q', name_id: 'A promotion', name_en: 'A promotion', type: 'fixed', state: 'active', ends_at: 2_000_000_000 });
    await row('promo_uses', { promotion_id: 'prm_q', invoice_id: 'inv_s', client_id, amount: 1 });
    await row('tenders', { id: 'ten_s', branch_id, purpose: 'sale', invoice_id: 'inv_s', method: 'cash', amount: 4949, state: 'verified' });
    await row('refunds', {
      branch_id,
      tender_id: 'ten_s',
      invoice_id: 'inv_s',
      amount: 4949,
      lines: '[]',
      state: 'succeeded',
      approved_by: 'y',
      payout: 'original',
      business_date: '2026-01-03',
    });
    await row('outreach', { branch_id, client_id, kind: 'rebooking', state: 'sent', sent_at: 1, sent_by: 'usr_desk' });
    await row('referral_codes', { client_id, code: 'FRIENDCODE' });
    await row('referrals', { referrer_id: client_id, referred_id: other.clientId, state: 'pending' });
    await row('series', { branch_id, client_id, every_days: 37, occurrences: 3 });
    await row('waitlist', { id: 'wtl_q', branch_id, client_id, selections: '[]', date_from: '2031-02-03', date_to: '2031-02-04', state: 'closed' });
    await row('waitlist_offers', { waitlist_id: 'wtl_q', branch_id, starts: 5050, state: 'declined' });
    await row('privacy_requests', { client_id, kind: 'correction', state: 'done', detail: m('privacy_requests.detail') });
    const before = await dump();
    const at = (rows: [string, string, string][], find: RegExp) => [...new Set(rows.filter((r) => find.test(r[2])).map((r) => `${r[0]}.${r[1]}`))].sort();
    // Proof that the test itself fills what it claims to: every column on the list held something of this client.
    const byName = ['day_logs.exceptions', 'day_logs.handover', 'guest_links.target_id', 'users.handle', 'users.name', 'users.password_hash'];
    expect(at(before, /QZX /)).toEqual(
      words(ERASED)
        .filter((x) => !byName.includes(x))
        .sort(),
    );
    const held = before.filter((r) => r[0] === 'users' && r[1] === 'password_hash' && r[2].length > 20).map((r) => r[2]);
    const login = (await sql('SELECT handle, password_hash FROM users WHERE id = ?', user_id))[0];
    expect(held).toContain(login.password_hash);

    // The client's own copy shows every record, and a table added later fails here until it is placed.
    const pointing = (
      await sql(`SELECT DISTINCT t.name FROM sqlite_master t, pragma_table_info(t.name) c LEFT JOIN pragma_foreign_key_list(t.name) f ON f."from" = c.name
        WHERE t.type = 'table' AND t.name NOT LIKE '_cf%' AND (c.name IN ('client_id','visit_id') OR f."table" IN
          ('clients','visits','visit_items','visit_stages','invoices','invoice_lines','tenders','packages','memberships','credit_accounts','cases','reviews','waitlist','parties','series'))`)
    ).map((t) => t.name as string);
    expect(pointing.sort()).toEqual([...Object.keys(EXPORTED), ...COUNTED, ...Object.keys(NOT_EXPORTED)].sort());
    const copy = await exportOf(system(), client_id);
    const text = JSON.stringify(copy);
    expect(Object.keys(EXPORTED).filter((t) => !EXPORTED[t]?.test(text))).toEqual([]);
    // One note each of care, a complaint, a handover between colleagues, an early start and a step of the visit.
    expect(copy.practitionerNotes).toBe(COUNTED.length);
    expect(text).not.toMatch(/Tamu Lain|0899 7000|parties\.name|care_notes|case_notes|stage_handoffs|start_overrides/);

    await erase(client_id);
    const after = await dump();
    expect(at(after, /QZX /)).toEqual([]);
    expect(at(after, /kencana\s+wulandari\b/i)).toEqual([]);
    expect(at(after, /813[ -]?5550[ -]?0123/)).toEqual([]);
    expect(after.some((r) => r[2].includes(login.handle) || r[2] === login.password_hash)).toBe(false);
    expect(after.some((r) => r[0] === 'guest_links' && r[2] === client_id)).toBe(false);
    // Another person in the same sentence, the figures and the reference of the payment stay.
    expect(await sql("SELECT handover FROM day_logs WHERE id = 'day_q'")).toEqual([
      { handover: 'Telepon (dihapus / deleted) ((dihapus / deleted)) besok. Kencana Wulandarini datang jam 9.' },
    ]);
    expect(at(after, /KEEP/)).toEqual(['stock_moves.reason', 'tenders.reference']);
    expect(await sql("SELECT qty, cost FROM stock_moves WHERE kind = 'waste'")).toEqual([{ qty: -1, cost: null }]);
    expect(await sql('SELECT waste FROM usage_sheets WHERE item_id = ?', item.id)).toEqual([{ waste: '[{"lotId":"lot_q","qty":1,"reason":""}]' }]);
    expect(await sql('SELECT name FROM clients WHERE id = ?', other.clientId)).toEqual([{ name: 'Tamu Lain' }]);
  });

  it('cannot be used to rewrite the ledger, a stock movement or the reason of an early start', async () => {
    expect(await refusal("UPDATE journals SET memo = 'lain' WHERE id = 'jrn_a'")).toMatch(/journal_immutable/);
    expect(await refusal("UPDATE journals SET memo = '(dihapus / deleted)', date = '2026-02-02' WHERE id = 'jrn_a'")).toMatch(/journal_immutable/);
    expect(await refusal("UPDATE stock_moves SET qty = 9, reason = '' WHERE kind = 'waste'")).toMatch(/move_immutable/);
    expect(await refusal("UPDATE stock_moves SET reason = 'lain' WHERE kind = 'waste'")).toMatch(/move_immutable/);
    expect(await refusal("UPDATE start_overrides SET reason = 'lain'")).toMatch(/version_immutable/);
    expect(await refusal("UPDATE start_overrides SET covers = 'x', reason = '(dihapus / deleted)'")).toMatch(/version_immutable/);
  });

  it('looks for a single name only around the client’s own visits', async () => {
    const v = await past(w, 40, { name: 'Dewi', phone: '0813 5550 0999' });
    const day = new Date((now() - 40 * 86_400) * 1000).toISOString().slice(0, 10);
    await row('day_logs', { id: 'day_near', branch_id: w.branch, date: day, kind: 'closing', checks: '[]', handover: 'Dewi lupa payung' });
    await row('day_logs', { id: 'day_far', branch_id: w.branch, date: '2025-01-05', kind: 'closing', checks: '[]', handover: 'Dewi cuti minggu depan' });
    await erase(v.clientId);
    expect(await sql("SELECT id, handover FROM day_logs WHERE id IN ('day_near','day_far') ORDER BY id")).toEqual([
      { id: 'day_far', handover: 'Dewi cuti minggu depan' },
      { id: 'day_near', handover: '(dihapus / deleted) lupa payung' },
    ]);
  });
});
