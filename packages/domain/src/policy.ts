import { bps } from './money.ts';

/** Snapshot accepted by the client at confirmation. Never read the live policy for an old visit. */
export interface BookingPolicy {
  /** Free changes up to and including this many minutes before the start. */
  freeCancelMinutes: number;
  lateCancelFeeBps: number;
  noShowFeeBps: number;
  /** Minutes after the start before a visit can be marked as a no-show. */
  graceMinutes: number;
  depositBps: number;
  /** Deposits are only requested at or above this quote. */
  depositThreshold: number;
}

export type CancelReason = 'client' | 'salon' | 'no_show';

export interface CancelOutcome {
  late: boolean;
  fee: number;
  /** Part of the verified deposit the salon may keep. */
  withheld: number;
  refundable: number;
  /** Anything withheld is reviewed by a person before it is recognised. */
  needsReview: boolean;
}

/** The cutoff is inclusive: cancelling exactly at the boundary is still free. */
export function cancelOutcome(input: {
  policy: BookingPolicy;
  startsAt: number;
  now: number;
  quoteTotal: number;
  depositVerified: number;
  reason: CancelReason;
  exempt?: boolean;
}): CancelOutcome {
  const { policy, startsAt, now, quoteTotal, depositVerified, reason } = input;
  const late = reason === 'no_show' || now > startsAt - policy.freeCancelMinutes * 60;
  const free = reason === 'salon' || input.exempt || !late;
  const rate = free ? 0 : reason === 'no_show' ? policy.noShowFeeBps : policy.lateCancelFeeBps;
  const fee = bps(quoteTotal, rate);
  const withheld = Math.min(fee, depositVerified);
  return { late, fee, withheld, refundable: depositVerified - withheld, needsReview: withheld > 0 };
}

export function depositRequired(policy: BookingPolicy, quoteTotal: number): number {
  if (policy.depositBps === 0 || quoteTotal < policy.depositThreshold) return 0;
  return bps(quoteTotal, policy.depositBps);
}

export function canMarkNoShow(policy: BookingPolicy, startsAt: number, now: number): boolean {
  return now >= startsAt + policy.graceMinutes * 60;
}
