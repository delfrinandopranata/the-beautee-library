import { allocate, bps, commission } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { sql } from '../../core/db.ts';

export interface Share {
  staffId: string;
  weight: number;
}

export interface CommissionRule {
  id: string;
  applies: 'service' | 'product';
  refId: string | null;
  staffId: string | null;
  rateBps: number;
  effectiveFrom: string;
  /** From this day on the person or item has no rate of its own. */
  ended: 0 | 1;
}

/** Rules in force on a date, the latest version first. */
export function rulesOn(ctx: Ctx, branchId: string, date: string): Promise<CommissionRule[]> {
  return ctx.db.all<CommissionRule>(sql`
    SELECT id, applies, ref_id AS refId, staff_id AS staffId, rate_bps AS rateBps, effective_from AS effectiveFrom, ended FROM commission_rules
    WHERE branch_id = ${branchId} AND effective_from <= ${date} ORDER BY effective_from DESC, created_at DESC, rowid DESC LIMIT 1000`);
}

/** The most specific rule wins: person and item, then person, then item, then the outlet's own rate. One that ended counts as none. */
export function rateFor(rules: readonly CommissionRule[], applies: 'service' | 'product', refId: string, staffId: string): number {
  const mine = rules.filter((r) => r.applies === applies);
  for (const [person, item] of [
    [staffId, refId],
    [staffId, null],
    [null, refId],
    [null, null],
  ]) {
    const latest = mine.find((r) => r.staffId === person && r.refId === item);
    if (latest && !latest.ended) return latest.rateBps;
  }
  return 0;
}

export interface Earned {
  staffId: string;
  amount: number;
  rate: number;
  basis: number;
}

/**
 * Commission on the net sales value of one line. With one rate the pool is worked out first and then
 * split, so the shares add up to the agreed pool. Leftover units follow the stable order of ids.
 */
export function commissionOn(rules: readonly CommissionRule[], line: { applies: 'service' | 'product'; refId: string; earned: number; staff: readonly Share[] }): Earned[] {
  const people = line.staff.filter((s) => s.weight > 0).sort((a, b) => (a.staffId < b.staffId ? -1 : 1));
  if (!people.length || line.earned <= 0) return [];
  const weights = people.map((p) => p.weight);
  const rates = people.map((p) => rateFor(rules, line.applies, line.refId, p.staffId));
  const basis = allocate(line.earned, weights);
  const same = rates.every((r) => r === rates[0]);
  const amounts = same ? commission(line.earned, rates[0] ?? 0, weights) : basis.map((b, i) => bps(b, rates[i] ?? 0));
  return people.map((p, i) => ({ staffId: p.staffId, amount: amounts[i] ?? 0, rate: rates[i] ?? 0, basis: basis[i] ?? 0 })).filter((e) => e.amount > 0);
}
