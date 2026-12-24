import { toLocal } from '@tbl/domain';
import * as z from 'zod';
import { type Ctx, can } from '../../core/context.ts';
import { type Guard, guard, type SqlValue, type Statement, sql } from '../../core/db.ts';
import { forbidden, invalid } from '../../core/errors.ts';
import type { Permission } from '../../core/permissions.ts';
import { id, lazy } from '../../core/router.ts';
import { type BranchRow, getBranch } from '../branches.ts';

export const branchParams = lazy(() => z.object({ branchId: id }));
export const itemParams = lazy(() => z.object({ branchId: id, id }));

/** Any one of these permissions is enough. */
export function needAny(ctx: Ctx, permissions: readonly Permission[], branchId: string): void {
  if (!permissions.some((p) => can(ctx, p, branchId))) throw forbidden();
}

/** Totals of a closed month carry forward, so nothing may be posted into it or any earlier month. */
export const periodGuard = (branchId: string, date: string): Guard =>
  guard('period_closed', sql`NOT EXISTS (SELECT 1 FROM periods WHERE branch_id = ${branchId} AND state = 'closed' AND month >= ${date.slice(0, 7)})`);

export const today = (ctx: Ctx, b: Pick<BranchRow, 'time_zone'>) => toLocal(ctx.now, b.time_zone).date;

export interface FinanceSettings {
  serviceBps: number;
  qrisPayload: string;
  qrisName: string;
  bankDetails: string;
  version: number;
}

export async function financeSettings(ctx: Ctx, branchId: string): Promise<FinanceSettings> {
  const row = await ctx.db.one<FinanceSettings>(sql`
    SELECT service_bps AS serviceBps, qris_payload AS qrisPayload, qris_name AS qrisName, bank_details AS bankDetails, version FROM finance_settings WHERE branch_id = ${branchId}`);
  return row ?? { serviceBps: 0, qrisPayload: '', qrisName: '', bankDetails: '', version: 0 };
}

/** The outlet, its finance settings and today's local date. */
export async function outlet(ctx: Ctx, branchId: string) {
  const [branch, settings] = await Promise.all([getBranch(ctx, branchId), financeSettings(ctx, branchId)]);
  return { branch, settings, date: today(ctx, branch) };
}

/**
 * The next number of a yearly series. The counter and the row that takes the number commit together,
 * so a failed attempt leaves no gap.
 */
export function numberWrites(branchId: string, prefix: 'INV' | 'CN', date: string, table: 'invoices' | 'refunds', rowId: string): Statement[] {
  const name = `${prefix}-${date.slice(0, 4)}`;
  return [
    sql`INSERT INTO counters (branch_id, name, value) VALUES (${branchId}, ${name}, 1) ON CONFLICT (branch_id, name) DO UPDATE SET value = value + 1`,
    {
      sql: `UPDATE ${table} SET number = ? || '-' || printf('%06d', (SELECT value FROM counters WHERE branch_id = ? AND name = ?)) WHERE id = ?`,
      args: [name, branchId, name, rowId],
    },
  ];
}

/** Terminals and merchant apps print references with spaces and mixed case. */
export function cleanReference(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/** A long number that passes the card checksum is a card number, which must never be stored. */
export function refuseCardNumber(value: string): void {
  if (!/^\d{13,19}$/.test(value)) return;
  let sum = 0;
  [...value].reverse().forEach((c, i) => {
    const n = Number(c) * (i % 2 === 1 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  if (sum % 10 === 0) throw invalid('card_number_refused');
}

export const list = (values: readonly SqlValue[]) => JSON.stringify(values);
export const reference = lazy(() =>
  z
    .string()
    .trim()
    .min(4)
    .max(80)
    .regex(/^[\w\s./-]+$/),
);

/** Staff who can be credited with work or a tip in an outlet. */
export function outletStaff(ctx: Ctx, branchId: string) {
  return ctx.db.all<{ id: string; name: string }>(
    sql`SELECT s.id, s.name FROM staff s JOIN assignments a ON a.resource_id = s.id WHERE a.branch_id = ${branchId} AND a.active = 1 AND s.status = 'active' ORDER BY s.name`,
  );
}
