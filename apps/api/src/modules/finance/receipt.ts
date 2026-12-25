import * as z from 'zod';
import { sql } from '../../core/db.ts';
import { ApiError } from '../../core/errors.ts';
import { type App, id, read } from '../../core/router.ts';
import { clientVisit } from '../visits.ts';
import type { InvoiceRow } from './collect.ts';
import { receiptView } from './views.ts';

export function receiptRoutes(app: App): void {
  read(app, {
    path: '/v1/visits/:id/receipt',
    tag: 'visits',
    summary: 'The receipt of a visit for its own client: lines, tax, deposit, tips and balance, and nothing from the treatment',
    access: 'guest',
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const v = await clientVisit(ctx, params.id);
      const inv = await ctx.db.one<InvoiceRow>(sql`SELECT * FROM invoices WHERE visit_id = ${v.id} AND state <> 'void' AND state IN ('issued','partially_paid','settled')`);
      if (!inv) throw new ApiError(404, 'receipt_not_ready');
      const { snapshot, ...receipt } = await receiptView(ctx, inv);
      // Who worked on the visit and who took the payment stay inside the salon.
      return { ...receipt, snapshot: snapshot && { ...snapshot, people: {}, cashier: '' } };
    },
  });
}
