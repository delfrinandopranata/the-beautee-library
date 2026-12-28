import { toLocal, zoneOffset } from '@tbl/domain';
import * as z from 'zod';
import type { Ctx } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { insertMany, type SqlValue, type Statement, sql } from '../core/db.ts';
import { type Delivery, every, type OutboxEvent, onEvent } from '../core/jobs.ts';
import { type App, id, read } from '../core/router.ts';
import { getBranch } from './branches.ts';
import { formsToFill, readiness } from './care/readiness.ts';
import { notice } from './notices.ts';
import { clientVisit, freedHolds, type VisitRow } from './visits.ts';

const DAY_BEFORE = 86_400;
const SOON = 2 * 3600;

interface ClientRow {
  id: string;
  user_id: string | null;
  contact: 'whatsapp' | 'phone' | 'email' | 'inbox' | 'none';
  merged_into: string | null;
  anonymized_at: number | null;
}

/**
 * Leave a message for a client: in their inbox when they have an account, and on the desk's list to
 * pass on by hand when they chose WhatsApp, phone or email. Contact choices are read at this moment.
 */
export async function tellClient(
  ctx: Ctx,
  clientId: string | null,
  n: { kind: string; key: string; branchId: string | null; visitId?: string | null; params?: Record<string, SqlValue>; byHand?: boolean },
): Promise<Statement[]> {
  const c = clientId ? await ctx.db.one<ClientRow>(sql`SELECT id, user_id, contact, merged_into, anonymized_at FROM clients WHERE id = ${clientId}`) : null;
  if (!c || c.anonymized_at || c.merged_into) return [];
  const spec = { kind: n.kind, branchId: n.branchId, visitId: n.visitId ?? null, params: n.params ?? {} };
  return [
    ...(c.user_id ? [notice(ctx, { audience: 'client', clientId: c.id, userId: c.user_id }, { ...spec, key: `${n.key}:inbox` })] : []),
    ...(n.byHand && n.branchId && ['whatsapp', 'phone', 'email'].includes(c.contact) ? [notice(ctx, { audience: 'desk', clientId: c.id }, { ...spec, key: `${n.key}:desk` })] : []),
  ];
}

/**
 * The practitioners booked for a visit, when they have an account. A visit may change hands before the news of the booking
 * went out. Both then say the same to whoever has it now, so the second is left out.
 */
async function tellTeam(ctx: Ctx, event: OutboxEvent, v: VisitRow, kind: string | ((staffId: string) => string | null)): Promise<Statement[]> {
  if (v.ends < ctx.now) return [];
  const people = await ctx.db.all<{ id: string; user_id: string; last: string | null }>(
    sql`SELECT DISTINCT s.id, s.user_id, (SELECT n.kind || ':' || COALESCE(json_extract(n.params, '$.starts'), '') FROM notifications n
        WHERE n.user_id = s.user_id AND n.created_at > ${ctx.now - 86_400} AND n.visit_id = ${v.id} AND n.audience = 'staff' ORDER BY n.id DESC LIMIT 1) AS last
      FROM visit_items i JOIN staff s ON s.id = i.staff_id WHERE i.visit_id = ${v.id} AND s.user_id IS NOT NULL AND s.status = 'active'`,
  );
  return people.flatMap((p) => {
    const which = typeof kind === 'string' ? kind : kind(p.id);
    return which && !(which === 'team_visit_new' && p.last === `team_visit_new:${v.starts}`)
      ? [
          notice(
            ctx,
            { audience: 'staff', userId: p.user_id },
            { kind: which, key: `${event.id}:team:${p.user_id}`, branchId: v.branch_id, visitId: v.id, params: { starts: v.starts } },
          ),
        ]
      : [];
  });
}

const names = (list: unknown) => (typeof list === 'string' && list ? list.split(',') : []);

/** Whoever no longer does a visit, unless it came back to them. They are told the time they had it at. */
async function tellLeft(ctx: Ctx, event: OutboxEvent, v: VisitRow): Promise<Statement[]> {
  const left = names(event.payload.left);
  const starts = Number(event.payload.from ?? v.starts);
  if (left.length === 0 || starts < ctx.now) return [];
  const people = await ctx.db.all<{ user_id: string }>(
    sql`SELECT user_id FROM staff WHERE id IN (SELECT value FROM json_each(${JSON.stringify(left)})) AND user_id IS NOT NULL AND status = 'active'
      AND id NOT IN (SELECT staff_id FROM visit_items WHERE visit_id = ${v.id} AND staff_id IS NOT NULL)`,
  );
  return people.map((p) =>
    notice(
      ctx,
      { audience: 'staff', userId: p.user_id },
      { kind: 'team_visit_given', key: `${event.id}:left:${p.user_id}`, branchId: v.branch_id, visitId: v.id, params: { starts } },
    ),
  );
}

/** Everyone in the team whom a change of hands concerns: who takes the visit over, who keeps it and who gives it away. */
export async function tellHands(ctx: Ctx, event: OutboxEvent, v: VisitRow, stayed: string | null): Promise<Statement[]> {
  const joined = names(event.payload.joined);
  return [...(await tellTeam(ctx, event, v, (staffId) => (joined.includes(staffId) ? 'team_visit_new' : stayed))), ...(await tellLeft(ctx, event, v))];
}

const theVisit = (ctx: Ctx, event: OutboxEvent) => ctx.db.one<VisitRow>(sql`SELECT * FROM visits WHERE id = ${event.payload.visitId ?? null}`);

/** Older reminders of the same visit stop here. Keys start with the visit, so the unique index finds them. */
function dropReminders(ctx: Ctx, visitId: string): Statement {
  return sql`UPDATE outbox SET state = 'superseded', done_at = ${ctx.now} WHERE dedupe > ${`visit.reminder:${visitId}:`} AND dedupe < ${`visit.reminder:${visitId};`} AND state = 'pending'`;
}

function planReminders(ctx: Ctx, event: OutboxEvent, v: VisitRow): Statement[] {
  const plan = [
    { kind: 'day', at: v.starts - DAY_BEFORE },
    { kind: 'soon', at: v.starts - SOON },
  ].filter((r) => r.at > ctx.now + 600);
  return [
    dropReminders(ctx, v.id),
    ...insertMany(
      'outbox',
      ['id', 'topic', 'branch_id', 'payload', 'dedupe', 'due_at', 'request_id'],
      plan.map((r) => [
        newId('evt'),
        'visit.reminder',
        v.branch_id,
        JSON.stringify({ visitId: v.id, starts: v.starts, kind: r.kind }),
        `visit.reminder:${v.id}:${event.id}:${r.kind}`,
        r.at,
        event.requestId,
      ]),
    ),
  ];
}

const gone: Delivery = { suppress: 'visit_gone' };

onEvent('visit.confirmed', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (v?.state !== 'confirmed') return { suppress: 'not_confirmed' };
  // A guest has no inbox, so the desk passes the link on. For a series the first message covers them all.
  const c = await ctx.db.one<{ user_id: string | null }>(sql`SELECT user_id FROM clients WHERE id = ${v.client_id}`);
  const byHand = (v.source === 'reception' && !v.series_index) || (['online', 'waitlist'].includes(v.source) && !c?.user_id);
  return {
    write: [
      ...(await tellClient(ctx, v.client_id, {
        kind: 'visit_confirmed',
        key: event.id,
        branchId: v.branch_id,
        visitId: v.id,
        params: { starts: v.starts, forms: formsToFill(await readiness(ctx, v)) },
        byHand,
      })),
      ...(await tellTeam(ctx, event, v, 'team_visit_new')),
      ...planReminders(ctx, event, v),
    ],
  };
});

onEvent('visit.awaiting_deposit', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (v?.state !== 'held' || v.hold_expires <= ctx.now) return { suppress: 'hold_over' };
  // A guest has no inbox. Without the desk's message, closing the page would lose the way to pay.
  const c = await ctx.db.one<{ user_id: string | null }>(sql`SELECT user_id FROM clients WHERE id = ${v.client_id}`);
  return {
    write: await tellClient(ctx, v.client_id, {
      kind: 'visit_awaiting_deposit',
      key: event.id,
      branchId: v.branch_id,
      visitId: v.id,
      params: { starts: v.starts, amount: v.deposit_required, expires: v.hold_expires },
      byHand: !c?.user_id,
    }),
  };
});

onEvent('visit.moved', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (!v) return gone;
  // A later move or a cancellation has its own event, so this one only clears what is out of date.
  if (v.state !== 'confirmed' || v.starts !== event.payload.to) return { write: [dropReminders(ctx, v.id), ...(await tellLeft(ctx, event, v))] };
  const sameTime = event.payload.from === event.payload.to;
  return {
    write: [
      ...(sameTime
        ? []
        : await tellClient(ctx, v.client_id, {
            kind: 'visit_moved',
            key: event.id,
            branchId: v.branch_id,
            visitId: v.id,
            params: { starts: v.starts, from: event.payload.from ?? null },
            byHand: event.payload.by === 'staff',
          })),
      ...(await tellHands(ctx, event, v, sameTime ? null : 'team_visit_moved')),
      ...planReminders(ctx, event, v),
    ],
  };
});

onEvent('visit.cancelled', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (!v) return gone;
  return {
    write: [
      dropReminders(ctx, v.id),
      ...(await tellClient(ctx, v.client_id, {
        kind: 'visit_cancelled',
        key: event.id,
        branchId: v.branch_id,
        visitId: v.id,
        params: { starts: v.starts },
        byHand: event.payload.by === 'salon',
      })),
      // Nobody was told about a time that never became a visit.
      ...(v.confirmed_at ? await tellTeam(ctx, event, v, 'team_visit_cancelled') : []),
    ],
  };
});

onEvent('visit.no_show', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  return v ? { write: [dropReminders(ctx, v.id)] } : gone;
});

onEvent('visit.arrived', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (v?.state !== 'arrived') return { suppress: 'already_started' };
  return { write: [dropReminders(ctx, v.id), ...(await tellTeam(ctx, event, v, 'team_visit_arrived'))] };
});

/** The visit and the client's choice are checked again when the reminder is due, not when it was planned. */
onEvent('visit.reminder', async (ctx, event) => {
  const v = await theVisit(ctx, event);
  if (v?.state !== 'confirmed') return { suppress: 'not_confirmed' };
  if (v.starts !== event.payload.starts) return { suppress: 'moved' };
  if (v.starts <= ctx.now) return { suppress: 'too_late' };
  const c = await ctx.db.one<{ contact: string }>(sql`SELECT contact FROM clients WHERE id = ${v.client_id}`);
  if (!c || c.contact === 'none') return { suppress: 'client_declined' };
  const day = event.payload.kind === 'day';
  const write = await tellClient(ctx, v.client_id, {
    kind: day ? 'reminder_day' : 'reminder_soon',
    key: `reminder:${v.id}:${v.starts}:${event.id}`,
    branchId: v.branch_id,
    visitId: v.id,
    params: { starts: v.starts, ...(day ? { forms: formsToFill(await readiness(ctx, v)) } : {}) },
    byHand: day,
  });
  return write.length ? { write } : { suppress: 'no_channel' };
});

/**
 * Holds that ran out are closed, so lists and reports stop showing them. Their time was already free.
 * The database's own clock has the last word, as it has when a hold is confirmed, so a run dated ahead never closes a live hold.
 */
every('expire_holds', true, async (ctx) => {
  const rows = await ctx.db.all<{ id: string }>(sql`SELECT id FROM visits WHERE state = 'held' AND hold_expires < MIN(${ctx.now - 60}, unixepoch()) LIMIT 100`);
  if (!rows.length) return;
  const ids = JSON.stringify(rows.map((r) => r.id));
  await ctx.db.write([
    sql`UPDATE visits SET state = 'expired', closed_at = ${ctx.now}, version = version + 1 WHERE id IN (SELECT value FROM json_each(${ids})) AND state = 'held' AND hold_expires < ${ctx.now}`,
    ...insertMany(
      'visit_events',
      ['visit_id', 'at', 'actor', 'kind', 'detail'],
      rows.map((r) => [r.id, ctx.now, ctx.actor.id, 'expired', '{}']),
    ),
    // Someone from the waiting list who did not pay the deposit in time goes back to their place in line,
    // and the time goes on to the next person. The offer stays marked, so the same time is not offered to them again.
    sql`UPDATE waitlist SET state = 'waiting', version = version + 1 WHERE state = 'claimed' AND id IN (
      SELECT o.waitlist_id FROM waitlist_offers o JOIN visits v ON v.id = o.visit_id AND v.state = 'expired' WHERE v.id IN (SELECT value FROM json_each(${ids})))`,
    sql`INSERT INTO outbox (id, topic, branch_id, payload, dedupe, due_at, request_id)
      SELECT 'evt_' || lower(hex(randomblob(16))), 'waitlist.next', o.branch_id, json_object('from', o.starts, 'until', COALESCE(o.slot_until, o.starts + 60)), 'waitlist.next:' || o.id, ${ctx.now}, ${ctx.requestId}
      FROM waitlist_offers o JOIN visits v ON v.id = o.visit_id AND v.state = 'expired' WHERE v.id IN (SELECT value FROM json_each(${ids})) ON CONFLICT (dedupe) DO NOTHING`,
    freedHolds(
      ctx,
      rows.map((r) => r.id),
    ),
  ]);
});

// ---- Calendar file ----

const escaped = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** Lines longer than 75 octets continue on the next line after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let part = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 74) {
      out.push(part);
      part = ' ';
      size = 1;
    }
    part += ch;
    size += n;
  }
  return [...out, part].join('\r\n');
}
const stamp = (at: number, zone: string) => {
  const { date, minute } = toLocal(at, zone);
  return `${date.replaceAll('-', '')}T${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}00`;
};
const offset = (seconds: number) => {
  const m = Math.abs(seconds) / 60;
  return `${seconds < 0 ? '-' : '+'}${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`;
};

/** One event per visit. The identifier never changes and the sequence rises, so calendars update the entry they have. */
export function visitCalendar(v: {
  id: string;
  code: string;
  version: number;
  starts: number;
  ends: number;
  cancelled: boolean;
  now: number;
  zone: string;
  title: string;
  note: string;
  place: string;
}): string {
  const shift = offset(zoneOffset(v.starts, v.zone));
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Beautee Library//Visits//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    `TZID:${v.zone}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    `TZOFFSETFROM:${shift}`,
    `TZOFFSETTO:${shift}`,
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${v.id}@the-beautee-library`,
    `SEQUENCE:${v.version}`,
    `DTSTAMP:${new Date(v.now * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
    `DTSTART;TZID=${v.zone}:${stamp(v.starts, v.zone)}`,
    `DTEND;TZID=${v.zone}:${stamp(v.ends, v.zone)}`,
    `SUMMARY:${escaped(v.title)}`,
    `DESCRIPTION:${escaped(v.note)}`,
    ...(v.place ? [`LOCATION:${escaped(v.place)}`] : []),
    `STATUS:${v.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}

export function reminderRoutes(app: App): void {
  read(app, {
    path: '/v1/visits/:id/calendar',
    tag: 'visits',
    summary: 'Calendar file for the client. It holds the time, place and booking code only',
    access: 'guest',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const b = await getBranch(ctx, v.branch_id);
      const en = ctx.locale === 'en';
      return {
        name: `${v.code}.ics`,
        ics: visitCalendar({
          id: v.id,
          code: v.code,
          version: v.version,
          starts: v.starts,
          ends: v.ends,
          cancelled: ['cancelled', 'expired', 'no_show'].includes(v.state),
          now: ctx.now,
          zone: b.time_zone,
          title: `The Beautee Library ${b.name}`,
          note: en ? `Booking code ${v.code}. Open your visit page to change the time.` : `Kode pemesanan ${v.code}. Buka halaman kunjungan untuk mengubah jadwal.`,
          place: [b.name, b.address, b.city].filter(Boolean).join(', '),
        }),
      };
    },
  });
}
