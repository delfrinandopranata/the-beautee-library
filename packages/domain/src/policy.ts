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

/** How many minutes late a client can say they will be, and how long before the start they can say it. */
export const LATE_MINUTES = [5, 10, 15, 20, 30] as const;
const LATE_NOTICE = 2 * 3600;

/** The delays that still make sense now: close to the visit, and with an arrival that is yet to come. */
export function lateChoices(startsAt: number, now: number): number[] {
  return now < startsAt - LATE_NOTICE ? [] : LATE_MINUTES.filter((m) => startsAt + m * 60 > now);
}

/** What a client can choose when asked why they cancel. Illness is left out on purpose: it would be a record about health. */
export const CANCEL_WHY = ['time', 'price', 'elsewhere', 'personal'] as const;
export type CancelWhy = (typeof CANCEL_WHY)[number];

/** How a client came to know the salon. */
export const FOUND_BY = ['friend', 'social', 'maps', 'passing', 'other'] as const;
export type FoundBy = (typeof FOUND_BY)[number];

/** A client is asked whether they are coming from two days before, until saying how late they will be takes its place. */
export function asksComing(startsAt: number, now: number): boolean {
  return now >= startsAt - 48 * 3600 && now < startsAt - LATE_NOTICE;
}

export function canMarkNoShow(policy: BookingPolicy, startsAt: number, now: number): boolean {
  return now >= startsAt + policy.graceMinutes * 60;
}
