import { addDays, toLocal } from '@tbl/domain';
import type { Ctx } from '../../core/context.ts';
import { newId } from '../../core/crypto.ts';
import { type Statement, sql } from '../../core/db.ts';
import type { BranchRow } from '../branches.ts';
import { notice, settled } from '../notices.ts';
import type { Rosters } from './cover.ts';
import { entriesOn } from './hours.ts';

const later = (a: string, b: string): string => (a > b ? a : b);

/** The hours of one date as a text to compare. A date without entries and one marked as off are both free. */
export function hoursOf(r: Rosters, staffId: string, branchId: string, date: string): string {
  return entriesOn(r.rules, r.exceptions, staffId, branchId, date)
    .rows.filter((e) => e.kind !== 'off')
    .map((e) => `${e.starts}-${e.ends}-${e.kind}`)
    .sort()
    .join();
}

/** Tell the people whose own hours really change, from today on. Later news about the same days replaces what they have not read yet. */
export async function tellHours(
  ctx: Ctx,
  b: BranchRow,
  staffIds: readonly string[],
  before: Rosters,
  after: Rosters,
  about: { kind: 'shift_day' | 'shift_week' | 'shift_usual'; from: string; to: string },
  dates: readonly string[],
): Promise<Statement[]> {
  const today = toLocal(ctx.now, b.time_zone).date;
  const coming = dates.filter((d) => d >= today);
  const changed = staffIds.filter((s) => coming.some((d) => hoursOf(before, s, b.id, d) !== hoursOf(after, s, b.id, d)));
  if (changed.length === 0) return [];
  const me = ctx.actor.kind === 'staff' ? ctx.actor.userId : null;
  const people = await ctx.db.all<{ id: string; userId: string }>(
    sql`SELECT s.id, s.user_id AS userId FROM staff s JOIN users u ON u.id = s.user_id AND u.status = 'active'
      WHERE s.id IN (SELECT value FROM json_each(${JSON.stringify(changed)})) AND s.status = 'active' AND s.user_id IS NOT ${me}`,
  );
  const from = later(about.from, today);
  return people.flatMap((p) => {
    const key = `${about.kind}:${p.id}:${b.id}:${about.from}`;
    return [
      settled(ctx, key),
      notice(ctx, { audience: 'staff', userId: p.userId }, { kind: about.kind, key: `${key}:${newId('nws')}`, branchId: b.id, params: { from, to: later(about.to, from) } }),
    ];
  });
}

/** The first two weeks of a new usual week that are still to come. They show every weekday, whatever differs on single dates. */
export function fortnight(ctx: Ctx, b: BranchRow, from: string): string[] {
  const first = later(from, toLocal(ctx.now, b.time_zone).date);
  return Array.from({ length: 14 }, (_, i) => addDays(first, i));
}
