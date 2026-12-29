import * as z from 'zod';
import { need } from '../core/context.ts';
import { guard, json, sql } from '../core/db.ts';
import { type App, id, lazy, obj, required, write } from '../core/router.ts';
import { getBranch } from './branches.ts';

/** More than this and nobody finds the answer they came for. */
const MOST = 15;
const item = lazy(() => obj({ questionId: required(120), questionEn: required(120), answerId: required(600), answerEn: required(600) }));
export type Question = z.output<ReturnType<typeof item>>;
export interface QuestionsRow {
  items: string;
  version: number;
}

export const questionsOf = (branchId: string) => sql`SELECT items, version FROM branch_questions WHERE branch_id = ${branchId}`;
export const listed = (rows: readonly QuestionsRow[]) => json<Question[]>(rows[0]?.items ?? '[]', []);

export function questionRoutes(app: App): void {
  write(app, {
    path: '/v1/branches/:branchId/questions',
    method: 'put',
    tag: 'outlets',
    summary: 'Replace the questions and answers that clients read on the website, in the order given',
    access: 'staff',
    params: () => z.object({ branchId: id }),
    body: () => obj({ items: z.array(item()).max(MOST), version: z.number().int().min(0) }),
    handler: async (ctx, { params: p, body }) => {
      need(ctx, 'branch.manage', p.branchId);
      await getBranch(ctx, p.branchId);
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`COALESCE((SELECT version FROM branch_questions WHERE branch_id = ${p.branchId}), 0) = ${body.version}`),
          sql`INSERT INTO branch_questions (branch_id, items, version) VALUES (${p.branchId}, ${JSON.stringify(body.items)}, 1)
              ON CONFLICT (branch_id) DO UPDATE SET items = excluded.items, version = version + 1`,
        ],
        audit: { action: 'branch.questions', target: p.branchId, branchId: p.branchId, detail: { questions: body.items.length } },
      };
    },
  });
}
