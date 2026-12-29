import * as z from 'zod';
import { need } from '../core/context.ts';
import { guard, sql } from '../core/db.ts';
import { invalid } from '../core/errors.ts';
import { type App, id, localDate, obj, text, write } from '../core/router.ts';
import { getBranch } from './branches.ts';

export interface NoticeRow {
  textId: string;
  textEn: string;
  from: string;
  to: string;
  version: number;
}
export const noticeOf = (branchId: string) =>
  sql`SELECT text_id AS textId, text_en AS textEn, date_from AS "from", date_to AS "to", version FROM branch_notices WHERE branch_id = ${branchId}`;
/** What clients read today, by the calendar of the outlet. */
export const noticeOn = (rows: readonly NoticeRow[], today: string) => {
  const n = rows[0];
  return n?.textId && n.from <= today && n.to >= today ? { id: n.textId, en: n.textEn } : null;
};

export function siteNoticeRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/notice',
    method: 'put',
    tag: 'outlets',
    summary: 'Set the message on the website from its first to its last day. Without words there is none',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () =>
      obj({ textId: text(300), textEn: text(300), from: localDate, to: localDate, version: z.number().int().min(0) }).refine((n) => !n.textId === !n.textEn, {
        path: ['textEn'],
        message: 'required',
      }),
    handler: async (ctx, { params: p, body: n }) => {
      need(ctx, 'branch.manage', p.branchId);
      if (n.from > n.to) throw invalid('invalid_date');
      await getBranch(ctx, p.branchId);
      return {
        body: { version: n.version + 1 },
        write: [
          guard('stale_version', sql`COALESCE((SELECT version FROM branch_notices WHERE branch_id = ${p.branchId}), 0) = ${n.version}`),
          sql`INSERT INTO branch_notices (branch_id, text_id, text_en, date_from, date_to) VALUES (${p.branchId}, ${n.textId}, ${n.textEn}, ${n.from}, ${n.to})
              ON CONFLICT (branch_id) DO UPDATE SET text_id = excluded.text_id, text_en = excluded.text_en, date_from = excluded.date_from, date_to = excluded.date_to, version = version + 1`,
        ],
        audit: { action: n.textId ? 'branch.notice' : 'branch.notice_removed', target: p.branchId, branchId: p.branchId, detail: n.textId ? { from: n.from, to: n.to } : {} },
      };
    },
  });
}
