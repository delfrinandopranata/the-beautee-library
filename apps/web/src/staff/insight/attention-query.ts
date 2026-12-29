import { get } from '@/lib/api';

/** Where each kind of open work is handled. */
export const PLACES = {
  leave: '/team/attendance',
  hours: '/team/attendance',
  closing: '/team/till',
  refunds: '/team/refunds',
  refunds_send: '/team/refunds',
  drawer: '/team/drawer',
  expenses: '/team/expenses',
  settlements: '/team/settlements',
  journals: '/team/ledger',
  adjustments: '/team/payouts',
  payouts_lock: '/team/payouts',
  payouts_pay: '/team/payouts',
  orders: '/team/purchases',
  counts: '/team/counts',
  faults: '/team/equipment',
  checks_due: '/team/equipment',
  expiry: '/team/expiry-dates',
  waivers: '/team/deposits',
  reviews: '/team/reviews',
  privacy: '/team/privacy',
  messages: '/team/follow-up',
} as const;
/** These open their list on the overview itself. */
export type Listed = 'visits_decide' | 'cases' | 'unbilled' | 'unpaid' | 'unverified';
export interface AttentionData {
  items: { kind: Listed | keyof typeof PLACES; n: number; since: number | null }[];
}

export const attentionQuery = (branchId: string) => ({
  queryKey: ['attention', branchId],
  queryFn: () => get<AttentionData>(`/v1/branches/${branchId}/reports/attention`),
});
