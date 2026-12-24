/** How ledger accounts add up to the figures an owner reads. Every account belongs to exactly one group. */
export const GROUPS = ['service', 'retail', 'other_income', 'goods', 'commission', 'other_direct', 'expenses'] as const;
export type Group = (typeof GROUPS)[number];

export function groupOf(code: string, type: string): Group | null {
  if (code === '4000') return 'service';
  if (code === '4100') return 'retail';
  if (type === 'revenue') return 'other_income';
  if (type !== 'expense') return null;
  if (['5000', '5100', '5400'].includes(code)) return 'goods';
  if (code === '5200') return 'commission';
  return code < '6000' ? 'other_direct' : 'expenses';
}
export const isCost = (g: Group) => !['service', 'retail', 'other_income'].includes(g);

export interface Sums {
  groups: Record<Group, number>;
  /** Service and product sales after discounts and returns. No tax, tips or unused deposits. */
  net: number;
  result: number;
}
export function addUp(rows: readonly { account: string; type: string; credit: number }[]): Sums {
  const groups = Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<Group, number>;
  let result = 0;
  for (const r of rows) {
    const g = groupOf(r.account, r.type);
    if (!g) continue;
    groups[g] += isCost(g) ? -r.credit : r.credit;
    result += r.credit;
  }
  return { groups, net: groups.service + groups.retail, result };
}
