import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import { auditStatements, type Command } from '../../core/command.ts';
import { type Ctx, client } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { guard, insert, type Statement, sql } from '../../core/db.ts';
import { invalid, notFound } from '../../core/errors.ts';
import { type App, id, obj, read, text, version, write } from '../../core/router.ts';
import { consentWrites } from '../booking.ts';
import { CONSENT_TEXT, decideConsent, documentId, OPTIONAL_PURPOSES } from '../care/consents.ts';
import { stopWaiting } from '../crm/outreach.ts';
import { unpublish } from '../crm/reviews.ts';
import { DAY } from '../crm/shared.ts';
import { settled, tellManagers } from '../notices.ts';
import { exportOf } from './export.ts';

/** The salon's own target for answering, not a statement about any law. */
export const ANSWER_DAYS = 14;
export const KINDS = ['access', 'correction', 'deletion'] as const;

/** The exact words that go with a birthday. A new wording needs a new number. */
export const BIRTHDAY_TEXT = {
  document: 'birthday:1',
  id: 'Salon boleh menyimpan tanggal dan bulan lahir saya untuk mengirim ucapan ulang tahun, dan tidak untuk hal lain. Tahun lahir tidak disimpan.',
  en: 'The salon may keep the day and month of my birthday to send a birthday greeting, and for nothing else. The year is not stored.',
};

/** The news that goes to the managers when a client asks for something. */
export const askedKey = (requestId: string) => `privacy:${requestId}`;

/** One open request of a kind at a time. The outlet of the latest visit takes care of it, and its managers hear of it. */
export async function requestWrites(ctx: Ctx, requestId: string, clientId: string, kind: (typeof KINDS)[number], detail: string, branchId: string | null) {
  const outlet =
    branchId ??
    (
      await ctx.db.one<{ id: string | null }>(
        sql`SELECT COALESCE((SELECT branch_id FROM visits WHERE client_id = ${clientId} ORDER BY starts DESC LIMIT 1), (SELECT id FROM branches WHERE status = 'open' ORDER BY created_at LIMIT 1)) AS id`,
      )
    )?.id ??
    null;
  const self = ctx.actor.kind === 'staff' ? ctx.actor.userId : null;
  return [
    guard('request_open', sql`NOT EXISTS (SELECT 1 FROM privacy_requests WHERE client_id = ${clientId} AND kind = ${kind} AND state IN ('open','verified'))`),
    sql`INSERT INTO privacy_requests (id, client_id, kind, detail, due_at, created_at, branch_id) VALUES (${requestId}, ${clientId}, ${kind}, ${detail}, ${ctx.now + ANSWER_DAYS * DAY}, ${ctx.now}, ${outlet})`,
    ...(outlet ? await tellManagers(ctx, { kind: `privacy_${kind}`, key: askedKey(requestId), branchId: outlet, params: { requestId } }, self) : []),
  ];
}

export function privacyCenterRoutes(app: App): void {
  read(app, {
    path: '/v1/me/privacy',
    tag: 'privacy',
    summary: 'The client’s choices with their history, their requests and how long things are kept',
    access: 'client',
    handler: async (ctx) => {
      const me = client(ctx).clientId;
      const [choices, birthday, requests, rules] = (await ctx.db.many([
        sql`SELECT purpose, granted, at FROM consents WHERE client_id = ${me} AND purpose <> 'terms' ORDER BY at DESC, rowid DESC LIMIT 100`,
        sql`SELECT granted, month, day FROM birthday_consents WHERE client_id = ${me} ORDER BY at DESC, rowid DESC LIMIT 1`,
        sql`SELECT id, kind, detail, state, outcome, due_at AS dueAt, created_at AS createdAt, done_at AS doneAt, version FROM privacy_requests WHERE client_id = ${me} ORDER BY created_at DESC LIMIT 20`,
        sql`SELECT subject, days FROM retention_rules ORDER BY subject`,
      ])) as [
        { purpose: string; granted: number; at: number }[],
        { granted: number; month: number | null; day: number | null }[],
        { id: string; kind: string; detail: string; state: string; outcome: string; dueAt: number; createdAt: number; doneAt: number | null; version: number }[],
        { subject: string; days: number }[],
      ];
      const purposes = [...OPTIONAL_PURPOSES, 'testimonial'] as const;
      const b = birthday[0];
      return {
        choices: purposes.map((purpose) => {
          const history = choices.filter((c) => c.purpose === purpose).map((c) => ({ granted: c.granted === 1, at: c.at }));
          const words = purpose === 'testimonial' ? null : CONSENT_TEXT[purpose];
          return {
            purpose,
            granted: history[0]?.granted ?? false,
            history,
            document: purpose === 'testimonial' ? null : documentId(purpose),
            text: words ? { id: words.id, en: words.en } : null,
          };
        }),
        birthday: { given: b?.granted === 1, month: b?.month ?? null, day: b?.day ?? null, text: { id: BIRTHDAY_TEXT.id, en: BIRTHDAY_TEXT.en }, document: BIRTHDAY_TEXT.document },
        requests,
        answerDays: ANSWER_DAYS,
        retention: rules,
      };
    },
  });

  read(app, {
    path: '/v1/me/export',
    tag: 'privacy',
    summary: 'Everything stored about the client, without details of other guests',
    access: 'client',
    handler: async (ctx) => {
      const me = client(ctx).clientId;
      await throttle(ctx, 'export', me, 10, 3600);
      const data = await exportOf(ctx, me);
      await ctx.db.write(auditStatements(ctx, [{ action: 'privacy.export', target: me }]));
      return data;
    },
  });

  write(app, {
    path: '/v1/me/privacy/choices',
    tag: 'privacy',
    summary: 'Give or withdraw one permission. Visit reminders are not affected',
    access: 'client',
    body: () => obj({ purpose: z.enum([...OPTIONAL_PURPOSES, 'testimonial']), granted: z.boolean(), document: z.string().max(60).default('') }),
    handler: async (ctx, { body }): Promise<Command> => {
      const me = client(ctx).clientId;
      if (body.purpose === 'testimonial') {
        // Publishing is agreed to per review, next to the text itself. Here it can only be taken back.
        if (body.granted) throw invalid();
        return {
          status: 201,
          body: { purpose: body.purpose, granted: false, at: ctx.now },
          write: [...consentWrites(ctx, me, null, [{ purpose: 'testimonial', granted: false, document: 'testimonial:withdrawn' }]), { ...unpublish('client_id', me), args: [me] }],
          audit: { action: 'consent.withdraw', target: me, detail: { purpose: 'testimonial' } },
        };
      }
      const done = decideConsent(ctx, { clientId: me, visitId: null, branchId: null }, { purpose: body.purpose, granted: body.granted, document: body.document });
      const stop: Statement[] = body.purpose === 'marketing' && !body.granted ? [stopWaiting(me, 'opted_out')] : [];
      return { ...done, write: [...done.write, ...stop] };
    },
  });

  write(app, {
    path: '/v1/me/birthday',
    method: 'put',
    tag: 'privacy',
    summary: 'Give the day and month for a birthday greeting, or take them back',
    access: 'client',
    body: () => obj({ birthday: z.object({ month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) }).nullable(), document: z.string().max(60).default('') }),
    handler: async (ctx, { body }) => {
      const me = client(ctx).clientId;
      const b = body.birthday;
      if (b && (body.document !== BIRTHDAY_TEXT.document || b.day > new Date(Date.UTC(2024, b.month, 0)).getUTCDate())) throw invalid('invalid_date');
      return {
        body: { given: b !== null },
        write: [
          // Only the newest date is kept. Earlier rows remain as proof of the choice without it.
          sql`UPDATE birthday_consents SET month = NULL, day = NULL WHERE client_id = ${me}`,
          insert('birthday_consents', {
            id: newId('bdc'),
            client_id: me,
            granted: b ? 1 : 0,
            month: b?.month ?? null,
            day: b?.day ?? null,
            document: `${BIRTHDAY_TEXT.document}\n${BIRTHDAY_TEXT[ctx.locale]}`,
            actor: ctx.actor.id,
            origin_client_id: me,
            at: ctx.now,
          }),
          ...(b ? [] : [sql`UPDATE outreach SET state = 'stopped', reason = 'opted_out' WHERE client_id = ${me} AND kind = 'birthday' AND state IN ('waiting','ready')`]),
        ],
        audit: { action: b ? 'consent.grant' : 'consent.withdraw', target: me, detail: { purpose: 'birthday' } },
      };
    },
  });

  write(app, {
    path: '/v1/me/privacy/requests',
    tag: 'privacy',
    summary: 'Ask the salon to correct or delete data, or to go through it together',
    access: 'client',
    body: () => obj({ kind: z.enum(KINDS), detail: text(1000) }),
    handler: async (ctx, { body }) => {
      const me = client(ctx).clientId;
      if (body.kind === 'correction' && body.detail.length < 5) throw invalid('detail_required');
      const requestId = newId('prq');
      return {
        status: 201,
        body: { id: requestId, dueAt: ctx.now + ANSWER_DAYS * DAY },
        write: await requestWrites(ctx, requestId, me, body.kind, body.detail, null),
        audit: { action: 'privacy.request', target: me, detail: { kind: body.kind, request: requestId } },
      };
    },
  });

  write(app, {
    path: '/v1/me/privacy/requests/:id/cancel',
    tag: 'privacy',
    summary: 'Take back an open request',
    access: 'client',
    params: () => z.object({ id }),
    body: () => obj({ version }),
    handler: async (ctx, { params, body }) => {
      const me = client(ctx).clientId;
      const row = await ctx.db.one<{ id: string }>(sql`SELECT id FROM privacy_requests WHERE id = ${params.id} AND client_id = ${me}`);
      if (!row) throw notFound();
      return {
        body: { id: row.id, state: 'declined' },
        write: [
          guard('stale_version', sql`(SELECT version FROM privacy_requests WHERE id = ${row.id} AND state IN ('open','verified')) = ${body.version}`),
          sql`UPDATE privacy_requests SET state = 'declined', outcome = 'taken_back', done_at = ${ctx.now}, version = version + 1 WHERE id = ${row.id}`,
          settled(ctx, askedKey(row.id)),
        ],
        audit: { action: 'privacy.request_cancel', target: me, detail: { request: row.id } },
      };
    },
  });
}
