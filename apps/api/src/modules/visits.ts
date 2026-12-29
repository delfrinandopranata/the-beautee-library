import { asksComing, type BookingPolicy, type CancelWhy, cancelOutcome, canMarkNoShow, lateChoices, toLocal } from '@tbl/domain';
import type { Command, EventSpec } from '../core/command.ts';
import { type Ctx, can } from '../core/context.ts';
import { newId, randomToken, sha256 } from '../core/crypto.ts';
import { type Guard, guard, insert, json, type Statement, sql } from '../core/db.ts';
import { ApiError, conflict, notFound } from '../core/errors.ts';
import { getBranch } from './branches.ts';
import { versionsById } from './catalog.ts';
import { SUGGESTED_POLICY } from './defaults.ts';
import { claimWrites, history, type PricedItem, placeAt, priceItem, revisionGuard } from './engine.ts';
import { visitPackages } from './finance/prepaid-rules.ts';
import { tellApprovers } from './notices.ts';

export interface VisitRow {
  id: string;
  branch_id: string;
  code: string;
  client_id: string | null;
  party_id: string | null;
  series_id: string | null;
  series_index: number | null;
  source: string;
  state: 'held' | 'confirmed' | 'arrived' | 'in_service' | 'completed' | 'cancelled' | 'expired' | 'no_show';
  starts: number;
  ends: number;
  hold_expires: number;
  holder: string;
  quote_total: number;
  quote_max: number;
  price_state: 'agreed' | 'estimate';
  policy_id: string | null;
  deposit_required: number;
  locale: 'id' | 'en';
  request_note: string;
  /** For the client, from the practitioner, once the visit is over. */
  home_note: string;
  /** After how many days the practitioner asks the client back, when that differs from the menu. */
  return_days: number | null;
  version: number;
  created_at: number;
  confirmed_at: number | null;
  arrived_at: number | null;
  /** When a client who is running late says they will be there. */
  expected_at: number | null;
  /** When the client said that they are coming. */
  coming_at: number | null;
  started_at: number | null;
  completed_at: number | null;
  closed_at: number | null;
  close_reason: string | null;
  cancel_why: string | null;
  corrective_of: string | null;
}

export interface ItemRow {
  id: string;
  seq: number;
  service_id: string;
  service_version_id: string;
  options: string;
  staff_id: string | null;
  preferred_staff_id: string | null;
  starts: number;
  ends: number;
  price: number;
  price_max: number;
  price_type: string;
  title_id: string;
  title_en: string;
  staff_name: string | null;
}

export async function getVisit(ctx: Ctx, visitId: string, branchId?: string): Promise<VisitRow> {
  const row = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${visitId} AND (${branchId ?? null} IS NULL OR branch_id = ${branchId ?? null})`);
  if (!row) throw notFound();
  return row;
}

export function getItems(ctx: Ctx, visitId: string): Promise<ItemRow[]> {
  return ctx.db.all<ItemRow>(sql`SELECT i.*, s.name AS staff_name FROM visit_items i LEFT JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = ${visitId} ORDER BY i.seq`);
}

/** Rules accepted at confirmation. A later policy never applies to an existing visit. */
export async function acceptedPolicy(ctx: Ctx, visit: VisitRow): Promise<{ rules: BookingPolicy; termsId: string; termsEn: string }> {
  const row = visit.policy_id
    ? await ctx.db.one<{ rules: string; terms_id: string; terms_en: string }>(sql`SELECT rules, terms_id, terms_en FROM policies WHERE id = ${visit.policy_id}`)
    : null;
  return { rules: json<BookingPolicy>(row?.rules, SUGGESTED_POLICY), termsId: row?.terms_id ?? '', termsEn: row?.terms_en ?? '' };
}

/** Verified deposit money still attached to the visit. */
export async function depositHeld(ctx: Ctx, visitId: string): Promise<number> {
  const row = await ctx.db.one<{ held: number }>(sql`
    SELECT COALESCE(SUM(CASE WHEN kind = 'verified' THEN amount WHEN kind IN ('applied','released','withheld','disputed') THEN -amount ELSE 0 END), 0) AS held
    FROM deposit_events WHERE visit_id = ${visitId}`);
  return row?.held ?? 0;
}

/** What became of a deposit that was not used: on its way back, given back, kept, or waiting for the salon to decide. */
async function depositBack(ctx: Ctx, visitId: string) {
  const row = await ctx.db.one<{ released: number; withheld: number; decision: 'keep' | 'return' | null; returned: number; counted: number }>(sql`
    SELECT (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE visit_id = ${visitId} AND kind = 'released') AS released,
      (SELECT COALESCE(SUM(amount), 0) FROM deposit_events WHERE visit_id = ${visitId} AND kind = 'withheld') AS withheld,
      (SELECT decision FROM deposit_reviews WHERE visit_id = ${visitId}) AS decision,
      COALESCE(SUM(r.amount), 0) AS returned, COALESCE(SUM(CASE WHEN t.state <> 'unmatched' THEN r.amount END), 0) AS counted
    FROM tenders t JOIN refunds r ON r.tender_id = t.id AND r.invoice_id IS NULL AND r.state = 'succeeded' WHERE t.visit_id = ${visitId}`);
  if (!row) return null;
  const { released, withheld, decision, returned, counted } = row;
  return {
    returning: Math.max(0, released + (decision === 'return' ? withheld : 0) - counted),
    returned,
    kept: decision === 'keep' ? withheld : 0,
    undecided: decision ? 0 : withheld,
  };
}

/** The balance above still holds when the batch commits. Money can arrive without a new version of the visit. */
export const heldGuard = (visitId: string, held: number): Guard =>
  guard(
    'stale_version',
    sql`(SELECT COALESCE(SUM(CASE WHEN kind = 'verified' THEN amount WHEN kind IN ('applied','released','withheld','disputed') THEN -amount ELSE 0 END), 0) FROM deposit_events WHERE visit_id = ${visitId}) = ${held}`,
  );
/** Finance looked: the money is recorded, or nothing arrived. */
export const closeClaim = (ctx: Ctx, visitId: string): Statement =>
  sql`UPDATE deposit_events SET closed_at = ${ctx.now} WHERE visit_id = ${visitId} AND kind = 'pending' AND closed_at IS NULL`;

/** Nobody says that money for this visit is on its way. */
export const noClaim = (visitId: string): Guard =>
  guard('deposit_claimed', sql`NOT EXISTS (SELECT 1 FROM deposit_events WHERE visit_id = ${visitId} AND kind = 'pending' AND closed_at IS NULL)`);

/** The client says the transfer was sent. That asks finance to look. It is not money, confirms nothing and keeps the hold as long as it was. */
export async function depositClaim(ctx: Ctx, v: VisitRow): Promise<{ amount: number; write: (Statement | Guard)[] }> {
  const amount = v.deposit_required - (await depositHeld(ctx, v.id));
  if (v.state !== 'held' || v.hold_expires <= ctx.now || amount <= 0) throw conflict('hold_ended');
  return {
    amount,
    write: [
      guard('hold_ended', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND state = 'held' AND hold_expires > unixepoch())`),
      noClaim(v.id),
      insert('deposit_events', { id: newId('dep'), visit_id: v.id, kind: 'pending', amount, actor: ctx.actor.id, at: ctx.now }),
    ],
  };
}

export async function newLink(ctx: Ctx, visit: { id: string; ends: number }, revokeOld: boolean): Promise<{ token: string; write: Statement[] }> {
  const token = randomToken();
  return {
    token,
    write: [
      ...(revokeOld ? [sql`UPDATE guest_links SET revoked_at = ${ctx.now} WHERE visit_id = ${visit.id} AND purpose = 'manage' AND revoked_at IS NULL`] : []),
      insert('guest_links', { id: newId('lnk'), token_hash: await sha256(token), purpose: 'manage', visit_id: visit.id, expires_at: visit.ends + 30 * 86_400 }),
    ],
  };
}

/** The visit a client may act on: through their account, or through the private link in X-Visit-Token. */
export async function clientVisit(ctx: Ctx, visitId: string): Promise<VisitRow> {
  const token = ctx.req.headers.get('X-Visit-Token') ?? '';
  if (/^[\w-]{43}$/.test(token)) {
    const link = await ctx.db.one(
      sql`SELECT 1 FROM guest_links WHERE token_hash = ${await sha256(token)} AND purpose = 'manage' AND visit_id = ${visitId} AND revoked_at IS NULL AND expires_at > ${ctx.now}`,
    );
    if (link) return getVisit(ctx, visitId);
  }
  if (ctx.actor.kind === 'client') {
    const row = await ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${visitId} AND client_id = ${ctx.actor.clientId}`);
    if (row) return row;
  }
  // Wrong, expired and unknown links look the same.
  throw new ApiError(404, 'link_invalid');
}

/** The client says that they are coming. Like a word about being late it changes nothing else, so the version stays. */
export function sayComing(ctx: Ctx, v: VisitRow): Pick<Command, 'write'> {
  if (v.state !== 'confirmed' || !asksComing(v.starts, ctx.now)) throw conflict('invalid_transition');
  if (v.coming_at) return { write: [] };
  return {
    write: [
      guard('invalid_transition', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND state = 'confirmed' AND starts = ${v.starts})`),
      sql`UPDATE visits SET coming_at = ${ctx.now} WHERE id = ${v.id}`,
      history(ctx, v.id, 'coming', {}),
    ],
  };
}

/**
 * The client says how late they will be, or with 0 that they will be on time after all. The visit keeps its time and
 * nothing else is promised: whether the salon can wait is for the people there.
 */
export async function sayLate(ctx: Ctx, v: VisitRow, minutes: number): Promise<{ expectedAt: number | null } & Pick<Command, 'write' | 'events'>> {
  const expectedAt = minutes ? v.starts + minutes * 60 : null;
  if (v.state !== 'confirmed') throw conflict('invalid_transition');
  if (minutes && !lateChoices(v.starts, ctx.now).includes(minutes)) throw conflict('late_closed');
  if (v.expected_at === expectedAt) return { expectedAt, write: [], events: [] };
  return {
    expectedAt,
    // The version stays: nothing that someone else may be changing right now is different.
    events: [
      {
        topic: 'visit.late',
        branchId: v.branch_id,
        payload: { visitId: v.id, starts: v.starts, expected: expectedAt },
        dedupe: `visit.late:${v.id}:${expectedAt ?? 0}:${ctx.requestId}`,
      },
    ],
    write: [
      guard('invalid_transition', sql`EXISTS (SELECT 1 FROM visits WHERE id = ${v.id} AND state = 'confirmed' AND starts = ${v.starts})`),
      sql`UPDATE visits SET expected_at = ${expectedAt} WHERE id = ${v.id}`,
      history(ctx, v.id, expectedAt ? 'late' : 'on_time', { expected: expectedAt }),
    ],
  };
}

/** A time that waits for its deposit is not a visit yet. Giving it back costs nothing, also inside the late window. */
export const neverPaid = (v: VisitRow, held: number) => v.state === 'held' && held === 0;

/** What a client sees about their own visit. No staff notes, other guests or internal states. */
export async function clientView(ctx: Ctx, v: VisitRow) {
  const [b, items, policy, deposit, claim, ways, back, first] = await Promise.all([
    getBranch(ctx, v.branch_id),
    getItems(ctx, v.id),
    acceptedPolicy(ctx, v),
    depositHeld(ctx, v.id),
    ctx.db.one<{ at: number }>(sql`SELECT at FROM deposit_events WHERE visit_id = ${v.id} AND kind = 'pending' AND closed_at IS NULL`),
    v.state === 'held' && v.deposit_required > 0
      ? ctx.db.one<{ qris: string; qrisName: string; bank: string }>(
          sql`SELECT qris_payload AS qris, qris_name AS qrisName, bank_details AS bank FROM finance_settings WHERE branch_id = ${v.branch_id} AND (qris_payload <> '' OR bank_details <> '')`,
        )
      : null,
    v.deposit_required > 0 && v.state !== 'confirmed' ? depositBack(ctx, v.id) : null,
    // Whether they are coming is asked first. Whoever has been here before is not asked.
    v.state === 'confirmed' && v.client_id && v.starts > ctx.now && (v.coming_at || !asksComing(v.starts, ctx.now))
      ? ctx.db.one<{ id: string }>(
          sql`SELECT id FROM clients c WHERE id = ${v.client_id} AND found_by IS NULL AND NOT EXISTS (SELECT 1 FROM visits p WHERE p.client_id = c.id AND p.state = 'completed')`,
        )
      : null,
  ]);
  const packs = await visitPackages(ctx, v, items);
  const state = v.state === 'held' && v.hold_expires <= ctx.now ? 'expired' : v.state;
  const unpaid = neverPaid(v, deposit);
  const outcome = cancelOutcome({ policy: policy.rules, startsAt: v.starts, now: ctx.now, quoteTotal: v.quote_total, depositVerified: deposit, reason: 'client', exempt: unpaid });
  return {
    id: v.id,
    code: v.code,
    state,
    version: v.version,
    starts: v.starts,
    ends: v.ends,
    holdExpires: v.state === 'held' ? v.hold_expires : null,
    branch: { id: b.id, slug: b.slug, name: b.name, timeZone: b.time_zone, address: b.address, mapUrl: b.map_url, phone: b.phone, whatsapp: b.whatsapp },
    items: items.map((i) => ({
      id: i.id,
      serviceId: i.service_id,
      title: { id: i.title_id, en: i.title_en },
      staff: i.staff_name,
      staffId: i.staff_id,
      /** The client asked for this person. Otherwise it is whoever was free. */
      chosen: i.preferred_staff_id !== null,
      optionIds: json<string[]>(i.options, []),
      starts: i.starts,
      ends: i.ends,
      price: i.price,
      priceMax: i.price_max,
      priceType: i.price_type,
      /** The package of the client that pays for this service. */
      pack: packs.find((p) => p.itemId === i.id) ?? null,
    })),
    total: v.quote_total,
    totalMax: v.quote_max,
    priceState: v.price_state,
    deposit: { required: v.deposit_required, verified: deposit, claimedAt: claim?.at ?? null, ways: (state === 'held' && deposit < v.deposit_required && ways) || null, back },
    policy: { rules: policy.rules, terms: { id: policy.termsId, en: policy.termsEn } },
    /** Whether the client is asked if they are coming, and when they said so. */
    coming: { asked: state === 'confirmed' && asksComing(v.starts, ctx.now), saidAt: state === 'confirmed' ? v.coming_at : null },
    /** Whether to ask how the client came to know the salon. */
    found: { asked: first !== null },
    /** What a client who is running late can say, and what they said. */
    late: { choices: state === 'confirmed' ? lateChoices(v.starts, ctx.now) : [], expectedAt: state === 'confirmed' ? v.expected_at : null },
    canChange: state === 'confirmed' && !outcome.late,
    canCancel: (state === 'confirmed' || (state === 'held' && unpaid && !claim)) && v.starts > ctx.now,
    cancellation: { late: outcome.late, fee: outcome.fee, refundable: outcome.refundable, withheld: outcome.withheld },
  };
}

/** Rebuild the priced items of an existing visit from the versions the client agreed to. */
export async function agreedItems(ctx: Ctx, items: readonly ItemRow[], staffIds?: readonly (string | null)[]): Promise<PricedItem[]> {
  const versions = await versionsById(ctx, [...new Set(items.map((i) => i.service_version_id))]);
  return items.map((i, n) => {
    const v = versions.find((x) => x.id === i.service_version_id);
    if (!v) throw notFound();
    return priceItem(v, { serviceId: i.service_id, optionIds: json<string[]>(i.options, []), staffId: staffIds ? (staffIds[n] ?? null) : i.preferred_staff_id });
  });
}

/**
 * Holds that just ended free their time without a cancellation. Someone may have joined the waiting list because of
 * them, so the time is looked at for the list. A hold from an offer already passes its time on by itself.
 */
export const freedHolds = (ctx: Ctx, visitIds: readonly string[]): Statement =>
  sql`INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id)
    SELECT 'evt_' || lower(hex(randomblob(16))), 'waitlist.next', v.branch_id, json_object('from', v.starts, 'until', v.ends), 'waitlist.next:' || v.id, ${ctx.now}, ${ctx.requestId}
    FROM visits v WHERE v.id IN (SELECT value FROM json_each(${JSON.stringify(visitIds)})) AND v.state IN ('expired','cancelled') AND v.closed_at = ${ctx.now} AND v.starts > ${ctx.now}
      AND NOT EXISTS (SELECT 1 FROM waitlist_offers o WHERE o.branch_id = v.branch_id AND o.starts = v.starts AND o.visit_id = v.id)
      AND EXISTS (SELECT 1 FROM waitlist w WHERE w.branch_id = v.branch_id AND w.state = 'waiting' AND w.created_at >= v.created_at
        AND w.date_from <= date(v.starts, 'unixepoch', '+1 day') AND w.date_to >= date(v.starts, 'unixepoch', '-1 day'))
    ON CONFLICT (dedupe) DO NOTHING`;

export function visitEvent(topic: string, v: { id: string; branch_id: string }, version: number, extra: Record<string, string | number | null> = {}): EventSpec {
  return { topic, branchId: v.branch_id, payload: { visitId: v.id, version, ...extra }, dedupe: `${topic}:${v.id}:${version}` };
}

/**
 * Move a confirmed visit. Old claims go and new ones arrive in one batch: if anything collides,
 * the original visit keeps every reservation it had.
 */
export async function moveVisit(
  ctx: Ctx,
  v: VisitRow,
  to: { start: number; version: number; staffIds?: (string | null)[]; pins?: string[]; ignoreLead: boolean; reason: string },
): Promise<{ write: (Statement | Guard)[]; starts: number; ends: number; events: EventSpec[] }> {
  if (v.state !== 'confirmed') throw conflict('invalid_transition');
  if (v.version !== to.version) throw conflict('stale_version', { version: v.version });
  const [b, items] = await Promise.all([getBranch(ctx, v.branch_id), getItems(ctx, v.id)]);
  const [priced, { rules }] = await Promise.all([agreedItems(ctx, items, to.staffIds), acceptedPolicy(ctx, v)]);
  const { placement, rev } = await placeAt(ctx, b, priced, to.start, { ignoreLead: to.ignoreLead, ignoreVisits: [v.id], ...(to.pins ? { pins: to.pins } : {}) });
  const before = new Set(items.map((i) => i.staff_id));
  const after = new Set(placement.items.map((p) => p.person));
  // Who gives the visit away and who takes it over, so that both can be told.
  const others = (all: Set<string | null>, known: Set<string | null>) => [...all].filter((s) => s && !known.has(s)).join(',');
  return {
    starts: placement.start,
    ends: placement.end,
    events: [visitEvent('visit.moved', v, v.version + 1, { from: v.starts, to: placement.start, by: ctx.actor.kind, left: others(before, after), joined: others(after, before) })],
    write: [
      revisionGuard(rev),
      guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id} AND state = 'confirmed') = ${v.version}`),
      sql`DELETE FROM claims WHERE visit_id = ${v.id}`,
      sql`UPDATE visits SET starts = ${placement.start}, ends = ${placement.end}, version = version + 1 WHERE id = ${v.id}`,
      ...items.map((i, n) => {
        const p = placement.items[n];
        return sql`UPDATE visit_items SET staff_id = ${p?.person ?? null}, preferred_staff_id = ${priced[n]?.selection.staffId ?? null}, starts = ${p?.start ?? placement.start}, ends = ${p?.end ?? placement.end} WHERE id = ${i.id}`;
      }),
      ...claimWrites(
        b.id,
        v.id,
        items.map((i) => i.id),
        placement,
      ),
      history(ctx, v.id, 'moved', { fromStarts: v.starts, toStarts: placement.start, reason: to.reason, ...lateMove(ctx, v, rules, placement.start) }),
      sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = 'moved' WHERE visit_id = ${v.id} AND state = 'open'`,
    ],
  };
}

/**
 * Someone without the permission to waive fees who moves a late visit further away also moves it out of the late window.
 * The fee of that moment is noted with the move, so that cancelling afterwards still asks for a waiver.
 */
export function lateMove(ctx: Ctx, v: Pick<VisitRow, 'branch_id' | 'starts' | 'quote_total'>, policy: BookingPolicy, start: number): { late?: number } {
  if (ctx.actor.kind !== 'staff' || start <= v.starts || can(ctx, 'visits.override', v.branch_id)) return {};
  const { fee } = cancelOutcome({ policy, startsAt: v.starts, now: ctx.now, quoteTotal: v.quote_total, depositVerified: 0, reason: 'client' });
  return fee > 0 ? { late: fee } : {};
}
/** The largest fee that such a move left open. The argument is a column, never input. */
export const movedFee = (visitColumn: string) => `COALESCE((SELECT MAX(json_extract(detail, '$.late')) FROM visit_events WHERE visit_id = ${visitColumn} AND kind = 'moved'), 0)`;
/** The fee nobody pays when staff cancel now for this reason, given the fee that is due now and one left open by a move. */
export const lostFee = (reason: 'client' | 'salon' | 'no_show', due: number, moved: number): number =>
  reason === 'salon' ? Math.max(due, moved) : reason === 'client' && due === 0 ? moved : 0;

/**
 * When the salon cancels, the client owes nothing. Late, that forgoes a fee, so someone who may waive fees has to agree.
 * Whoever holds that permission agrees by cancelling. For anyone else the visit is cancelled and the money waits.
 */
export async function forgone(ctx: Ctx, v: { id: string; branch_id: string }, fee: number): Promise<{ waits: boolean; write: Statement[] }> {
  if (fee <= 0) return { waits: false, write: [] };
  const waits = !can(ctx, 'visits.override', v.branch_id);
  return {
    waits,
    write: [
      insert('fee_waivers', {
        visit_id: v.id,
        branch_id: v.branch_id,
        fee,
        requested_by: ctx.actor.id,
        requested_at: ctx.now,
        state: waits ? 'pending' : 'approved',
        decided_by: waits ? null : ctx.actor.id,
        decided_at: waits ? null : ctx.now,
      }),
      ...(waits ? await tellApprovers(ctx, 'visits.override', { kind: 'waiver_waits', key: `waiver_waits:${v.id}`, branchId: v.branch_id, visitId: v.id }) : []),
    ],
  };
}
export const waiverOpen = (visitId: string) => sql`EXISTS (SELECT 1 FROM fee_waivers WHERE visit_id = ${visitId} AND state = 'pending')`;

/** Cancel or mark as a no-show. Money kept from a deposit always goes to a review queue first. */
export async function closeVisit(
  ctx: Ctx,
  v: VisitRow,
  how: { reason: 'client' | 'salon' | 'no_show'; exempt: boolean; note: string; version: number; why?: CancelWhy | undefined },
): Promise<Pick<Command, 'write' | 'events'> & { outcome: ReturnType<typeof cancelOutcome>; waits: boolean; forgone: number }> {
  const { rules } = await acceptedPolicy(ctx, v);
  const to = how.reason === 'no_show' ? 'no_show' : 'cancelled';
  if (to === 'no_show' && !canMarkNoShow(rules, v.starts, ctx.now)) throw conflict('grace_period');
  if (!['confirmed', 'arrived', 'held'].includes(v.state) || (to === 'no_show' && v.state !== 'confirmed')) throw conflict('invalid_transition');
  // Only a client's own cancellation of an agreed visit has a reason of theirs.
  const why = how.reason === 'client' && v.state !== 'held' ? (how.why ?? null) : null;
  const held = await depositHeld(ctx, v.id);
  const terms = { policy: rules, startsAt: v.starts, now: ctx.now, quoteTotal: v.quote_total, depositVerified: held };
  const outcome = cancelOutcome({ ...terms, reason: how.reason, exempt: how.exempt });
  // A client who cancels online follows the time they see. Staff answer for a move that they made.
  const moved = ctx.actor.kind === 'staff' && !how.exempt ? ((await ctx.db.one<{ fee: number }>({ sql: `SELECT ${movedFee('?')} AS fee`, args: [v.id] }))?.fee ?? 0) : 0;
  const lost = lostFee(how.reason, cancelOutcome({ ...terms, reason: 'client' }).fee, moved);
  const waiver = await forgone(ctx, v, lost);
  if (waiver.waits) outcome.refundable = 0;
  const deposit = (kind: 'released' | 'withheld', amount: number) =>
    amount > 0 ? [insert('deposit_events', { id: newId('dep'), visit_id: v.id, kind, amount, actor: ctx.actor.id })] : [];
  return {
    outcome,
    waits: waiver.waits,
    forgone: lost,
    events: [visitEvent(to === 'no_show' ? 'visit.no_show' : 'visit.cancelled', v, v.version + 1, { by: how.reason, starts: v.starts })],
    write: [
      guard('stale_version', sql`(SELECT version FROM visits WHERE id = ${v.id}) = ${how.version}`),
      heldGuard(v.id, held),
      sql`UPDATE visits SET state = ${to}, closed_at = ${ctx.now}, close_reason = ${how.reason}, cancel_why = ${why}, version = version + 1 WHERE id = ${v.id}`,
      ...deposit('released', outcome.refundable),
      ...deposit('withheld', outcome.withheld),
      ...waiver.write,
      // A prepaid visit goes back to the package unless it was a late or missed one with a fee.
      sql`UPDATE package_uses SET state = ${outcome.fee > 0 ? 'used' : 'released'}, decided_at = ${ctx.now} WHERE visit_id = ${v.id} AND state = 'reserved' AND NOT ${waiver.waits ? 1 : 0}`,
      sql`UPDATE interventions SET state = 'resolved', resolved_at = ${ctx.now}, resolved_by = ${ctx.actor.id}, note = ${to} WHERE visit_id = ${v.id} AND state = 'open'`,
      history(ctx, v.id, to, { reason: how.reason, fee: outcome.fee, exempt: how.exempt ? 1 : 0, note: how.note, ...(lost ? { forgone: lost } : {}) }),
    ],
  };
}

export function localDay(v: { starts: number }, zone: string): string {
  return toLocal(v.starts, zone).date;
}
