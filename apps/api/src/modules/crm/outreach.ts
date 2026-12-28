import { addDays, isLocalDate, toInstant, toLocal } from '@tbl/domain';
import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import { type Ctx, need } from '../../core/context.ts';
import { newId, seal, unseal } from '../../core/crypto.ts';
import { guard, type Statement, sql } from '../../core/db.ts';
import { ApiError } from '../../core/errors.ts';
import { betweenTurns, every, onEvent } from '../../core/jobs.ts';
import { type App, cut, id, lazy, minuteOfDay, money, obj, read, required, shown, write } from '../../core/router.ts';
import { consentWrites } from '../booking.ts';
import { getBranch } from '../branches.ts';
import { ATTRIBUTION_DAYS, compose, DAY, marketingOk } from './shared.ts';

export const KINDS = ['checkin', 'rebooking', 'missed_visit', 'birthday'] as const;
type Kind = (typeof KINDS)[number];

/** Suggested wording shown in the editor. Nothing is sent until a manager switches a rule on. */
const SUGGESTED: Record<Kind, { days: number; id: string; en: string }> = {
  checkin: {
    days: 1,
    id: 'Terima kasih sudah datang. Bagaimana hasilnya? Kalau ada yang kurang pas, beri tahu kami.',
    en: 'Thank you for coming in. How is it settling? If anything is not quite right, please tell us.',
  },
  rebooking: { days: 0, id: 'Sudah waktunya perawatan berikutnya. Mau kami carikan jadwal?', en: 'It is about time for your next visit. Shall we find you a time?' },
  missed_visit: { days: 1, id: 'Kemarin kita belum sempat bertemu. Mau pilih jadwal lain?', en: 'We missed you. Would you like to choose another time?' },
  birthday: { days: 0, id: 'Selamat ulang tahun dari kami semua. Semoga harimu menyenangkan.', en: 'Happy birthday from all of us. Have a lovely day.' },
};

interface Settings {
  quiet_from: number;
  quiet_to: number;
  gap_days: number;
  referral_reward: number;
  referral_min_sale: number;
  referral_per_year: number;
  version: number;
}
const DEFAULTS: Settings = { quiet_from: 1200, quiet_to: 540, gap_days: 14, referral_reward: 0, referral_min_sale: 0, referral_per_year: 10, version: 0 };
export async function outreachSettings(ctx: Ctx, branchId: string): Promise<Settings> {
  return (
    (await ctx.db.one<Settings>(
      sql`SELECT quiet_from, quiet_to, gap_days, referral_reward, referral_min_sale, referral_per_year, version FROM outreach_settings WHERE branch_id = ${branchId}`,
    )) ?? DEFAULTS
  );
}

/** When a message may leave: now, or at the end of the quiet hours. */
export function afterQuiet(now: number, zone: string, from: number, to: number): number {
  if (from === to) return now;
  const { date, minute } = toLocal(now, zone);
  const quiet = from < to ? minute >= from && minute < to : minute >= from || minute < to;
  if (!quiet) return now;
  return toInstant(from > to && minute >= from ? addDays(date, 1) : date, to, zone);
}

/** A private link that can do one thing: stop optional messages. It carries no name and needs no sign-in. */
export async function optOutLink(ctx: Ctx, clientId: string): Promise<string> {
  return `${new URL(ctx.req.url).origin}/privacy#stop=${await seal(ctx.env.SESSION_PEPPER, 'optout', { c: clientId })}`;
}

/** Things that hold a message back whoever sends it. They expect the message as `o` and its campaign as `p`. */
const openCase = "EXISTS (SELECT 1 FROM cases k WHERE k.client_id = o.client_id AND k.state <> 'resolved')";
const marketingOn = "EXISTS (SELECT 1 FROM branch_features f WHERE f.branch_id = o.branch_id AND f.feature = 'marketing' AND f.enabled = 1)";
const codeGone = (now: number): Statement =>
  sql`(m.id IS NOT NULL AND (m.state <> 'active' OR m.ends_at <= ${now}
    OR (m.max_uses IS NOT NULL AND (SELECT COUNT(*) FROM promo_uses u WHERE u.promotion_id = m.id AND u.released_at IS NULL) >= m.max_uses)))`;
const bookedAgain = (now: number): Statement =>
  sql`(COALESCE(p.kind, o.kind) IN ('checkin','rebooking','missed_visit') AND EXISTS (SELECT 1 FROM visits v WHERE v.client_id = o.client_id AND v.starts > ${now} AND v.state = 'confirmed'))`;

/** Messages someone at the desk can still pass on. Days can pass after the queue, so the reasons to hold back are checked again. */
export const byHand = (branchId: string, now: number): Statement =>
  compose(
    sql`FROM outreach o JOIN clients c ON c.id = o.client_id JOIN branches b ON b.id = o.branch_id LEFT JOIN campaigns p ON p.id = o.campaign_id LEFT JOIN promotions m ON m.id = p.promotion_id
        LEFT JOIN followup_rules r ON r.branch_id = o.branch_id AND r.kind = o.kind
      WHERE o.branch_id = ${branchId} AND o.state = 'ready' AND c.anonymized_at IS NULL AND c.contact NOT IN ('none','inbox') AND `,
    marketingOk('o.client_id'),
    ` AND ${marketingOn} AND (o.campaign_id IS NOT NULL OR r.enabled = 1) AND NOT ${openCase} AND NOT `,
    bookedAgain(now),
    ' AND NOT ',
    codeGone(now),
  );

/** What the message is about. A campaign has its own purpose, a follow-up is named after its rule. */
const ABOUT = 'COALESCE(p.kind, o.kind)';
/** What the client had at the visit that a follow-up is about, written the way the booking page reads its address. */
const PICKS = `(SELECT group_concat('&pick=' || i.service_id || '.' || COALESCE(i.preferred_staff_id, '') || COALESCE((SELECT group_concat('.' || j.value, '') FROM json_each(i.options) j), ''), '')
  FROM (SELECT * FROM visit_items WHERE visit_id = o.visit_id ORDER BY seq LIMIT 5) i)`;
/** Everything below the greeting that depends on the code and the outlet. */
const EXTRAS = `${ABOUT} AS about, ${PICKS} AS picks, b.slug, b.time_zone, m.code, m.ends_at AS code_ends`;
interface Extras {
  about: string;
  picks: string | null;
  slug: string;
  time_zone: string;
  code: string | null;
  code_ends: number | null;
}
/** The booking page with the outlet and, after a visit, the same services filled in. A check-in asks for no booking. */
const bookPath = (e: Extras): string | null => (e.about === 'checkin' ? null : `/book?branch=${encodeURIComponent(e.slug)}${e.picks ?? ''}`);
function codeLine(locale: 'id' | 'en', e: Extras): string {
  if (!e.code) return '';
  const until = new Intl.DateTimeFormat(locale === 'en' ? 'en-ID' : 'id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: e.time_zone }).format(
    new Date(((e.code_ends ?? 0) - 1) * 1000),
  );
  return locale === 'en' ? `Code: ${e.code}, until ${until}` : `Kode: ${e.code}, sampai ${until}`;
}

export const stopWaiting = (clientId: string, reason: string): Statement =>
  sql`UPDATE outreach SET state = 'stopped', reason = ${reason} WHERE client_id = ${clientId} AND state IN ('waiting','ready')`;

async function optOutClient(ctx: Ctx, token: string): Promise<{ id: string; granted: number }> {
  const v = await unseal<{ c: string }>(ctx.env.SESSION_PEPPER, 'optout', token);
  const row = v
    ? await ctx.db.one<{ id: string; granted: number }>(
        compose(
          'SELECT c.id, ',
          marketingOk('c.id'),
          sql` AS granted FROM clients c WHERE c.anonymized_at IS NULL AND c.id = (SELECT COALESCE(merged_into, id) FROM clients WHERE id = ${v.c})`,
        ),
      )
    : null;
  if (!row) throw new ApiError(404, 'link_invalid');
  return row;
}

/** How far back the settings page counts what the rules brought. */
const RESULT_DAYS = 90;
const at = lazy(() => z.object({ branchId: id }));
const token = lazy(() => z.string().min(20).max(400));

export function outreachRoutes(app: App): void {
  read(app, {
    path: '/v1/opt-out/check',
    post: true,
    tag: 'privacy',
    summary: 'Whether an opt-out link is valid and messages are still on',
    access: 'guest',
    body: () => obj({ token: token() }),
    handler: async (ctx, { body }) => {
      await throttle(ctx, 'optout', ctx.ip, 60, 900);
      return { on: (await optOutClient(ctx, body.token)).granted === 1 };
    },
  });

  write(app, {
    path: '/v1/opt-out',
    tag: 'privacy',
    summary: 'Stop optional messages with a private link, without signing in. Booking messages are not affected',
    access: 'guest',
    body: () => obj({ token: token() }),
    handler: async (ctx, { body }) => {
      const c = await optOutClient(ctx, body.token);
      return {
        body: { on: false },
        write: [...consentWrites(ctx, c.id, null, [{ purpose: 'marketing', granted: false, document: 'opt-out link' }]), stopWaiting(c.id, 'opted_out')],
        audit: { action: 'consent.withdraw', target: c.id, detail: { purpose: 'marketing', how: 'link' } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/outreach/settings',
    tag: 'marketing',
    summary: 'Quiet hours, spacing, follow-up rules and referral rewards',
    access: 'staff',
    params: at,
    handler: async (ctx, { params }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const [s, rules, feature, results] = await Promise.all([
        outreachSettings(ctx, params.branchId),
        ctx.db.all<{ kind: Kind; enabled: number; days: number; message_id: string; message_en: string }>(
          sql`SELECT kind, enabled, days, message_id, message_en FROM followup_rules WHERE branch_id = ${params.branchId}`,
        ),
        ctx.db.all<{ feature: string }>(sql`SELECT feature FROM branch_features WHERE branch_id = ${params.branchId} AND enabled = 1 AND feature IN ('marketing','stored_value')`),
        ctx.db.all<{ kind: string; sent: number; booked: number }>(sql`
          SELECT o.kind, COUNT(*) AS sent, SUM(EXISTS (SELECT 1 FROM visits v WHERE v.client_id = o.client_id AND v.branch_id = o.branch_id AND v.created_at > o.sent_at
              AND v.created_at <= o.sent_at + ${ATTRIBUTION_DAYS * DAY} AND v.state IN ('confirmed','arrived','in_service','completed'))) AS booked
          FROM outreach o WHERE o.branch_id = ${params.branchId} AND o.state = 'sent' AND o.campaign_id IS NULL AND o.sent_at > ${ctx.now - RESULT_DAYS * DAY} GROUP BY o.kind`),
      ]);
      return {
        version: s.version,
        quietFrom: s.quiet_from,
        quietTo: s.quiet_to,
        gapDays: s.gap_days,
        referral: { reward: s.referral_reward, minSale: s.referral_min_sale, perYear: s.referral_per_year },
        marketingOn: feature.some((f) => f.feature === 'marketing'),
        storedValueOn: feature.some((f) => f.feature === 'stored_value'),
        results,
        resultDays: RESULT_DAYS,
        attributionDays: ATTRIBUTION_DAYS,
        rules: KINDS.map((kind) => {
          const r = rules.find((x) => x.kind === kind);
          const d = SUGGESTED[kind];
          return {
            kind,
            enabled: r?.enabled === 1,
            days: r?.days ?? d.days,
            messageId: r?.message_id ?? d.id,
            messageEn: r?.message_en ?? d.en,
          };
        }),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/outreach/settings',
    method: 'put',
    tag: 'marketing',
    summary: 'Save quiet hours, spacing, follow-up rules and referral rewards',
    access: 'staff',
    params: at,
    body: () =>
      obj({
        version: z.number().int().min(0),
        quietFrom: minuteOfDay.max(1439),
        quietTo: minuteOfDay.max(1439),
        gapDays: z.number().int().min(1).max(365),
        referral: obj({ reward: money.max(10_000_000), minSale: money, perYear: z.number().int().min(1).max(100) }),
        rules: z
          .array(obj({ kind: z.enum(KINDS), enabled: z.boolean(), days: z.number().int().min(0).max(60), messageId: required(400), messageEn: required(400) }))
          .max(KINDS.length),
      }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'marketing.manage', params.branchId);
      const b = params.branchId;
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`COALESCE((SELECT version FROM outreach_settings WHERE branch_id = ${b}),0) = ${body.version}`),
          sql`INSERT INTO outreach_settings (branch_id, quiet_from, quiet_to, gap_days, referral_reward, referral_min_sale, referral_per_year, version)
              VALUES (${b}, ${body.quietFrom}, ${body.quietTo}, ${body.gapDays}, ${body.referral.reward}, ${body.referral.minSale}, ${body.referral.perYear}, 1)
              ON CONFLICT (branch_id) DO UPDATE SET quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, gap_days = excluded.gap_days,
                referral_reward = excluded.referral_reward, referral_min_sale = excluded.referral_min_sale, referral_per_year = excluded.referral_per_year, version = version + 1`,
          ...body.rules.map(
            (
              r,
            ) => sql`INSERT INTO followup_rules (branch_id, kind, enabled, days, message_id, message_en) VALUES (${b}, ${r.kind}, ${r.enabled ? 1 : 0}, ${r.days}, ${r.messageId}, ${r.messageEn})
              ON CONFLICT (branch_id, kind) DO UPDATE SET enabled = excluded.enabled, days = excluded.days, message_id = excluded.message_id, message_en = excluded.message_en`,
          ),
        ],
        audit: { action: 'outreach.settings', target: b, branchId: b, detail: { enabled: body.rules.filter((r) => r.enabled).map((r) => r.kind), gapDays: body.gapDays } },
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/outreach/by-hand',
    tag: 'marketing',
    summary: 'Messages for clients without an account, for the desk to pass on by hand. Anyone who opted out is left out',
    access: 'staff',
    params: at,
    query: () => z.object({ shown: shown(50) }),
    handler: async (ctx, { params, query }) => {
      need(ctx, 'clients.write', params.branchId);
      const found = await ctx.db.all<
        Extras & {
          id: string;
          kind: string;
          clientId: string;
          name: string;
          phone: string;
          email: string;
          contact: string;
          locale: 'id' | 'en';
          readyAt: number;
          message_id: string | null;
          message_en: string | null;
        }
      >(
        compose(
          sql`SELECT o.id, o.kind, c.id AS clientId, c.name, c.phone, c.email, c.contact, c.locale, o.ready_at AS readyAt,
              COALESCE(p.message_id, r.message_id) AS message_id, COALESCE(p.message_en, r.message_en) AS message_en, `,
          `${EXTRAS} `,
          byHand(params.branchId, ctx.now),
          sql` ORDER BY o.ready_at, o.id LIMIT ${query.shown + 1}`,
        ),
      );
      const { rows, more } = cut(found, query.shown);
      const [s, b] = await Promise.all([outreachSettings(ctx, params.branchId), getBranch(ctx, params.branchId)]);
      const quietUntil = afterQuiet(ctx.now, b.time_zone, s.quiet_from, s.quiet_to);
      return {
        // The app holds its own messages back during quiet hours. Whoever sends by hand is told to do the same.
        quietUntil: quietUntil > ctx.now ? quietUntil : null,
        more,
        items: await Promise.all(
          rows.map(async (r) => ({
            id: r.id,
            kind: r.kind,
            clientId: r.clientId,
            name: r.name,
            phone: r.phone,
            email: r.email,
            contact: r.contact,
            readyAt: r.readyAt,
            text: handText(r.locale, r.name, (r.locale === 'en' ? r.message_en : r.message_id) ?? '', r, new URL(ctx.req.url).origin, await optOutLink(ctx, r.clientId)),
          })),
        ),
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/outreach/:id/done',
    tag: 'marketing',
    summary: 'Record that a message was passed on, or that it will not be',
    access: 'staff',
    params: () => z.object({ branchId: id, id }),
    body: () => obj({ sent: z.boolean() }),
    handler: async (ctx, { params, body }) => {
      need(ctx, 'clients.write', params.branchId);
      const mine = sql`SELECT 1 FROM outreach WHERE id = ${params.id} AND branch_id = ${params.branchId}`;
      return {
        body: { ok: true },
        write: [
          guard('not_found', compose('EXISTS (', mine, ')')),
          guard('already_done', compose('EXISTS (', mine, " AND state = 'ready')")),
          ...(body.sent ? [guard('consent_missing', compose('EXISTS (', mine, ` AND ${marketingOk('outreach.client_id')})`))] : []),
          body.sent
            ? sql`UPDATE outreach SET state = 'sent', sent_at = ${ctx.now}, sent_by = ${ctx.actor.id} WHERE id = ${params.id}`
            : sql`UPDATE outreach SET state = 'stopped', reason = 'skipped', sent_by = ${ctx.actor.id} WHERE id = ${params.id}`,
        ],
        audit: { action: body.sent ? 'outreach.passed_on' : 'outreach.skipped', target: params.id, branchId: params.branchId },
      };
    },
  });
}

function handText(locale: 'id' | 'en', name: string, message: string, e: Extras, origin: string, link: string): string {
  const hello = locale === 'en' ? `Hello ${name},` : `Halo ${name},`;
  const code = codeLine(locale, e);
  const path = bookPath(e);
  const book = path && `${locale === 'en' ? 'Choose a time' : 'Pilih jadwal'}: ${origin}${path}`;
  const stop = locale === 'en' ? `To stop messages like this: ${link}` : `Untuk berhenti menerima pesan seperti ini: ${link}`;
  return `${[hello, message, code, book].filter(Boolean).join('\n')}\n\n${stop}`;
}

// ---- Follow-up after visits ----
/** Queue a follow-up once, and only for someone who had already agreed. */
const queue = (o: { branchId: string; clientId: string; kind: Kind; visitId: string | null; dedupe: string; due: number; now: number }): Statement =>
  compose(
    sql`INSERT INTO outreach (id, branch_id, client_id, kind, visit_id, dedupe, due_at, created_at)
        SELECT ${newId('otr')}, r.branch_id, c.id, r.kind, ${o.visitId}, ${o.dedupe}, ${o.due} + r.days * 86400, ${o.now}
        FROM followup_rules r JOIN clients c ON c.id = ${o.clientId}
        WHERE r.branch_id = ${o.branchId} AND r.kind = ${o.kind} AND r.enabled = 1 AND NOT EXISTS (SELECT 1 FROM outreach WHERE dedupe = ${o.dedupe}) AND `,
    marketingOk('c.id'),
  );

/** The reminder to come back follows the time that the practitioner chose. One that already went out stays as it is. */
export function moveReturn(ctx: Ctx, v: { id: string; branch_id: string; client_id: string }, done: number, days: number | null): Statement[] {
  const dedupe = `rebooking:${v.id}`;
  if (days === null) return [sql`DELETE FROM outreach WHERE dedupe = ${dedupe} AND state = 'waiting'`];
  const due = done + days * DAY;
  return [
    sql`UPDATE outreach SET due_at = ${due} + COALESCE((SELECT days FROM followup_rules WHERE branch_id = ${v.branch_id} AND kind = 'rebooking'), 0) * 86400 WHERE dedupe = ${dedupe} AND state = 'waiting'`,
    queue({ branchId: v.branch_id, clientId: v.client_id, visitId: v.id, now: ctx.now, kind: 'rebooking', dedupe, due }),
  ];
}

onEvent('visit.completed', async (ctx, event) => {
  const v = await ctx.db.one<{ id: string; branch_id: string; client_id: string | null; done: number; rebook: number | null }>(sql`
    SELECT v.id, v.branch_id, v.client_id, COALESCE(v.completed_at, ${ctx.now}) AS done,
      COALESCE(v.return_days, (SELECT MIN(sv.rebook_days) FROM visit_items i JOIN service_versions sv ON sv.id = i.service_version_id WHERE i.visit_id = v.id)) AS rebook
    FROM visits v WHERE v.id = ${event.payload.visitId ?? ''} AND v.state = 'completed'`);
  if (!v?.client_id) return { suppress: 'no_client' };
  const common = { branchId: v.branch_id, clientId: v.client_id, visitId: v.id, now: ctx.now };
  return {
    write: [
      queue({ ...common, kind: 'checkin', dedupe: `checkin:${v.id}`, due: v.done }),
      ...(v.rebook ? [queue({ ...common, kind: 'rebooking', dedupe: `rebooking:${v.id}`, due: v.done + v.rebook * DAY })] : []),
    ],
  };
});

onEvent('visit.no_show', async (ctx, event) => {
  const v = await ctx.db.one<{ id: string; branch_id: string; client_id: string | null }>(
    sql`SELECT id, branch_id, client_id FROM visits WHERE id = ${event.payload.visitId ?? ''} AND state = 'no_show'`,
  );
  if (!v?.client_id) return { suppress: 'no_client' };
  return { write: [queue({ branchId: v.branch_id, clientId: v.client_id, visitId: v.id, now: ctx.now, kind: 'missed_visit', dedupe: `missed:${v.id}`, due: ctx.now })] };
});

/** A new booking answers the question a follow-up would ask. */
onEvent('visit.confirmed', async (ctx, event) => ({
  write: [
    sql`UPDATE outreach SET state = 'stopped', reason = 'booked_again' WHERE state IN ('waiting','ready') AND kind IN ('checkin','rebooking','missed_visit')
        AND client_id = (SELECT client_id FROM visits WHERE id = ${event.payload.visitId ?? ''} AND state = 'confirmed' AND starts > ${ctx.now}) AND visit_id <> ${event.payload.visitId ?? ''}`,
  ],
}));

every('birthdays', false, async (ctx) => {
  const branches = await ctx.db.all<{ id: string; time_zone: string }>(sql`
    SELECT b.id, b.time_zone FROM followup_rules r JOIN branches b ON b.id = r.branch_id JOIN branch_features f ON f.branch_id = b.id AND f.feature = 'marketing' AND f.enabled = 1
    WHERE r.kind = 'birthday' AND r.enabled = 1 LIMIT 20`);
  await ctx.db.write(
    branches.map((b) => {
      const { date } = toLocal(ctx.now, b.time_zone);
      const [year, month, day] = date.split('-').map(Number) as [number, number, number];
      // Someone born on 29 February is greeted a day early in the years without one.
      const leapDay = month === 2 && day === 28 && !isLocalDate(`${year}-02-29`);
      return compose(
        sql`INSERT INTO outreach (id, branch_id, client_id, kind, dedupe, due_at, created_at)
          SELECT 'otr_' || lower(hex(randomblob(16))), ${b.id}, d.client_id, 'birthday', 'birthday:' || d.client_id || ${`:${year}`}, ${ctx.now}, ${ctx.now} FROM birthday_consents d
          WHERE ((d.month = ${month} AND d.day = ${day}) OR (${leapDay ? 1 : 0} = 1 AND d.month = 2 AND d.day = 29)) AND d.granted = 1
            AND NOT EXISTS (SELECT 1 FROM birthday_consents n WHERE n.client_id = d.client_id AND (n.at, n.rowid) > (d.at, d.rowid))
            AND EXISTS (SELECT 1 FROM visits v WHERE v.branch_id = ${b.id} AND v.state = 'completed' AND v.client_id = d.client_id)
            AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.dedupe = 'birthday:' || d.client_id || ${`:${year}`}) AND `,
        marketingOk('d.client_id'),
        ' LIMIT 100',
      );
    }),
  );
});

// ---- Dispatch ----
interface Due extends Extras {
  id: string;
  branch_id: string;
  client_id: string;
  visit_id: string | null;
  campaign_id: string | null;
  quiet_from: number | null;
  quiet_to: number | null;
  gap: number;
  marketing_on: number;
  consent: number;
  gone: number;
  user_id: string | null;
  contact: string;
  reachable: number;
  locale: 'id' | 'en';
  open_case: number;
  booked: number;
  last: number | null;
  campaign_state: string | null;
  rule_on: number | null;
  message_id: string | null;
  message_en: string | null;
  code_gone: number;
}

/** Why a message must not leave, or null when it may. Checked at the moment it would go out. */
function blocked(d: Due, now: number): string | null {
  if (d.gone) return 'client_removed';
  if (!d.consent) return 'opted_out';
  if (!d.marketing_on) return 'marketing_off';
  if (d.campaign_id ? !['sending', 'scheduled'].includes(d.campaign_state ?? '') : !d.rule_on) return 'switched_off';
  if (d.open_case) return 'open_complaint';
  if (d.booked) return 'booked_again';
  if (d.code_gone) return 'code_ended';
  if (d.last !== null && d.last > now - d.gap * DAY) return 'recent_message';
  if (!d.user_id && (!d.reachable || ['none', 'inbox'].includes(d.contact))) return 'no_channel';
  return null;
}

// Fits well inside the 10 ms of one scheduled run, see docs/reference/CLOUDFLARE.md. One run is four round trips, however many messages.
const BATCH = 40;
/** Follow-ups and greetings go first. They belong to a day, while a large campaign can take several. */
export async function sendDue(ctx: Ctx): Promise<void> {
  const rows = await ctx.db.all<Due>(
    compose(
      sql`SELECT o.id, o.branch_id, o.client_id, o.visit_id, o.campaign_id, s.quiet_from, s.quiet_to,
        MAX(COALESCE(s.gap_days, ${DEFAULTS.gap_days}), COALESCE(p.min_gap_days, 0)) AS gap,
        `,
      `${marketingOn} AS marketing_on, `,
      marketingOk('o.client_id'),
      sql` AS consent, (c.anonymized_at IS NOT NULL OR c.merged_into IS NOT NULL) AS gone, c.user_id, c.contact, (c.phone <> '' OR c.email <> '') AS reachable, c.locale, `,
      `${openCase} AS open_case, `,
      bookedAgain(ctx.now),
      ' AS booked, ',
      codeGone(ctx.now),
      ` AS code_gone, ${EXTRAS}, `,
      sql`        (SELECT MAX(COALESCE(x.sent_at, x.ready_at)) FROM outreach x WHERE x.client_id = o.client_id AND x.state IN ('sent','ready')) AS last,
        p.state AS campaign_state, r.enabled AS rule_on, COALESCE(p.message_id, r.message_id) AS message_id, COALESCE(p.message_en, r.message_en) AS message_en
      FROM outreach o JOIN branches b ON b.id = o.branch_id JOIN clients c ON c.id = o.client_id
        LEFT JOIN outreach_settings s ON s.branch_id = o.branch_id LEFT JOIN campaigns p ON p.id = o.campaign_id LEFT JOIN promotions m ON m.id = p.promotion_id
        LEFT JOIN followup_rules r ON r.branch_id = o.branch_id AND r.kind = o.kind
      WHERE o.state = 'waiting' AND o.due_at <= ${ctx.now} ORDER BY o.campaign_id IS NOT NULL, o.due_at LIMIT ${BATCH}`,
    ),
  );
  const parts: Statement[] = [];
  const served = new Set<string>();
  for (const d of rows) {
    // Two messages for one person in the same run count against the spacing too.
    const why = served.has(d.client_id) ? 'recent_message' : blocked(d, ctx.now);
    if (why) {
      parts.push(sql`UPDATE outreach SET state = 'stopped', reason = ${why} WHERE id = ${d.id} AND state = 'waiting'`);
      continue;
    }
    const when = afterQuiet(ctx.now, d.time_zone, d.quiet_from ?? DEFAULTS.quiet_from, d.quiet_to ?? DEFAULTS.quiet_to);
    if (when > ctx.now) {
      parts.push(sql`UPDATE outreach SET due_at = ${when} WHERE id = ${d.id} AND state = 'waiting'`);
      continue;
    }
    served.add(d.client_id);
    if (d.user_id) {
      const text = (d.locale === 'en' ? d.message_en : d.message_id) ?? '';
      const message = [text, codeLine(d.locale, d)].filter(Boolean).join('\n');
      const book = bookPath(d);
      // A check-in opens the visit it asks about, where the client can answer.
      const visit = d.about === 'checkin' ? d.visit_id : null;
      parts.push(
        compose(sql`UPDATE outreach SET state = 'sent', sent_at = ${ctx.now}, sent_by = 'system' WHERE id = ${d.id} AND state = 'waiting' AND `, marketingOk('outreach.client_id')),
        sql`INSERT INTO notifications (id, event_id, audience, client_id, branch_id, visit_id, kind, params, created_at)
            SELECT ${newId('ntc')}, ${`outreach:${d.id}`}, 'client', ${d.client_id}, ${d.branch_id}, ${visit}, 'outreach', ${JSON.stringify({ message, ...(book ? { book } : {}) })}, ${ctx.now}
            WHERE EXISTS (SELECT 1 FROM outreach WHERE id = ${d.id} AND state = 'sent') AND NOT EXISTS (SELECT 1 FROM notifications WHERE event_id = ${`outreach:${d.id}`})`,
      );
    } else {
      parts.push(compose(sql`UPDATE outreach SET state = 'ready', ready_at = ${ctx.now} WHERE id = ${d.id} AND state = 'waiting' AND `, marketingOk('outreach.client_id')));
    }
  }
  await ctx.db.write(parts);
}
every('outreach.send', false, sendDue);
betweenTurns('outreach.send', sendDue);
