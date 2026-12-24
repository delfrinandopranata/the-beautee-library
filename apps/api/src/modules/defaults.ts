import type { BookingPolicy } from '@tbl/domain';
import { insertMany, type Statement } from '../core/db.ts';

export const FEATURES = ['online_booking', 'walk_ins', 'deposits', 'photos', 'marketing', 'integrations', 'stored_value'] as const;
export type Feature = (typeof FEATURES)[number];

/** A new outlet starts closed to everything except walk-ins handled by staff. No sample data is added. */
export function seedBranch(branchId: string): Statement[] {
  return insertMany(
    'branch_features',
    ['branch_id', 'feature', 'enabled'],
    FEATURES.map((f) => [branchId, f, f === 'walk_ins' ? 1 : 0]),
  );
}

/** Starting point shown in the policy editor. Nothing applies until a manager publishes it. */
export const SUGGESTED_POLICY: BookingPolicy = {
  freeCancelMinutes: 1440,
  lateCancelFeeBps: 0,
  noShowFeeBps: 0,
  graceMinutes: 15,
  depositBps: 0,
  depositThreshold: 0,
};
