import { type QueryKey, useQuery } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { get } from '@/lib/api';
import type { Bilingual, MessageKey } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { longer } from '../shown.ts';

export type Channel = 'cash' | 'qris' | 'card' | 'transfer' | 'credit';
export interface Share {
  staffId: string;
  weight: number;
}
export interface CartLine {
  key: string;
  kind: 'product' | 'package' | 'membership' | 'gift';
  refId: string | null;
  qty: number;
  amount: number | null;
  staff: Share[];
}
export interface CartDiscount {
  id: string;
  lineKey: string | null;
  type: 'fixed' | 'percent';
  value: number;
  reason: string;
  approvedBy?: string | null;
}
export interface Cart {
  lines: CartLine[];
  splits: Record<string, Share[]>;
  discounts: CartDiscount[];
  promo: string | null;
  tips: { staffId: string; amount: number }[];
}
export type LineKind = 'service' | CartLine['kind'];
export interface DraftLine {
  key: string;
  kind: LineKind;
  prepaid: boolean;
  fromVisit: boolean;
  title: Bilingual;
  qty: number;
  unitPrice: number;
  amount: number;
  discount: number;
  net: number;
  staff: Share[];
}
interface TotalsBase {
  subtotal: number;
  discount: number;
  serviceCharge: number;
  serviceBps: number;
  tax: number;
  taxBps: number;
  taxInclusive: boolean;
  tip: number;
  total: number;
  prepaid: number;
  due: number;
}
interface Person {
  id: string;
  name: string;
}
export interface DraftSale {
  id: string;
  state: 'draft';
  version: number;
  timeZone: string;
  visit: { id: string; code: string; starts: number; state: string } | null;
  client: Person | null;
  /** Who pays for the whole group, when that was chosen at booking. */
  payer: Person | null;
  cart: Cart;
  lines: DraftLine[];
  totals: TotalsBase & { deposit: number };
  discounts: Record<string, number>;
  promo: { id: string; code: string; amount: number; title: Bilingual } | null;
  membership: { id: string; title: Bilingual; bps: number; amount: number } | null;
  blockers: string[];
  pendingDiscounts: string[];
}
export interface ReceiptLine {
  id: string;
  kind: LineKind;
  title: Bilingual;
  qty: number;
  unitPrice: number;
  amount: number;
  discount: number;
  net: number;
  prepaid: boolean;
  gross: number;
}
export interface Payment {
  id: string;
  channel: Channel;
  amount: number;
  /** Cash that was kept is the amount plus this. */
  rounding: number;
  reference: string | null;
  given: number | null;
  change: number | null;
  at: number;
  deposit: boolean;
}
export interface Receipt {
  id: string;
  number: string;
  state: 'issued' | 'partially_paid' | 'settled' | 'void';
  version: number;
  date: string;
  issuedAt: number;
  snapshot: {
    salon: string;
    branch: { name: string; address: string; city: string; phone: string; timeZone: string; footer: Bilingual };
    visitCode: string | null;
    cashier: string;
    people: Record<string, string>;
    promo: { code: string; amount: number } | null;
    membership: { title: Bilingual; bps: number; amount: number } | null;
  };
  lines: ReceiptLine[];
  totals: TotalsBase & { paid: number; refunded: number; writtenOff: number };
  payments: Payment[];
  refunds: { id: string; number: string; amount: number; rounding: number; at: number }[];
}
/** The ways a sale ends without being paid in full. */
export type Ending = 'void' | 'write_off';
export interface IssuedSale extends Receipt {
  client: Person | null;
  /** Who pays for the whole group, when that was chosen at booking. */
  payer: Person | null;
  visitId: string | null;
  /** Someone asked to cancel the sale or to give up the rest. `alone` when nobody else could approve that. */
  voidRequest: { kind: Ending; reason: string; mine: boolean; alone: boolean } | null;
  closed: { kind: Ending; reason: string | null; alone: boolean } | null;
  allPayments: (Payment & { state: 'pending' | 'verified' | 'failed' | 'disputed' | 'unmatched'; refundable: number })[];
  refundRequests: {
    id: string;
    number: string;
    amount: number;
    reason: string;
    state: 'pending' | 'succeeded' | 'failed';
    approved: boolean;
    mine: boolean;
    at: number;
    requestedBy: string | null;
  }[];
}
export type Sale = DraftSale | IssuedSale;

export interface Till {
  asOf: number;
  date: string;
  more: { ready: boolean; open: boolean; recent: boolean };
  ready: { id: string; code: string; starts: number; completedAt: number | null; total: number; client: string | null; payer: string | null }[];
  open: {
    id: string;
    number: string | null;
    state: 'draft' | 'issued' | 'partially_paid';
    at: number;
    total: number;
    client: string | null;
    payer: string | null;
    code: string | null;
    paid: number;
    waiting: boolean;
    closing: Ending | null;
  }[];
  recent: {
    id: string;
    number: string;
    state: 'settled' | 'void';
    total: number;
    writtenOff: number;
    at: number;
    client: string | null;
    payer: string | null;
    code: string | null;
  }[];
  refundRequests: number;
  drawer: { id: string; state: 'open' | 'counted'; opening: number; openedAt: number } | null;
  storedValue: boolean;
  qris: { payload: string; name: string };
  bankDetails: string;
}
export interface TillItems {
  products: { id: string; sku: string; barcode: string; name: string; price: number; available: number }[];
  packages: { id: string; nameId: string; nameEn: string; price: number; visits: number; validDays: number }[];
  memberships: { id: string; nameId: string; nameEn: string; price: number; periodDays: number }[];
  staff: Person[];
  storedValue: boolean;
}

/** Address of something in the outlet the team member works in. */
export function useOutletPath() {
  const { id } = useBranch();
  return (path: string) => `/v1/branches/${id}/${path}`;
}
export function useOutletQuery<T>(key: string, path = key, options: { enabled?: boolean; every?: number; shown?: number; group?: string } = {}) {
  const { id } = useBranch();
  const { shown: n, group } = options;
  const list = longer(['money', id, key], n ?? 0);
  return useQuery({
    queryKey: n ? list.queryKey : ['money', id, key],
    queryFn: () => get<T>(`/v1/branches/${id}/${path}${n ? `${path.includes('?') ? '&' : '?'}shown=${n}` : ''}`),
    enabled: options.enabled ?? true,
    // Within a group, such as one list with several filters, the last answer stays until the next one is here.
    placeholderData: <D>(before: D | undefined, q: { queryKey: QueryKey } | undefined) =>
      group && q?.queryKey[1] === id && String(q.queryKey[2]).startsWith(group) ? before : n ? list.placeholderData(before, q) : undefined,
    ...(options.every ? { refetchInterval: options.every } : {}),
  });
}
/** Money screens show the same facts from several sides, so a change refreshes all of them. */
export const useMoneyKeys = (): QueryKey[] => [['money', useBranch().id]];
export const useTill = (shown = 50) => useOutletQuery<Till>('till', 'till', { every: 60_000, shown });
export const useItems = (enabled = true) => useOutletQuery<TillItems>('items', 'till/items', { enabled });
export const saleKey = (branchId: string, saleId: string) => ['money', branchId, `sale:${saleId}`];

export const onSubmit = (run: () => void) => (e: FormEvent) => {
  e.preventDefault();
  e.stopPropagation();
  run();
};
/** Percent text for a rate in basis points, in either locale's decimal mark. */
export const percent = (bps: number, number: (n: number) => string) => `${number(bps / 100)}%`;
/** Basis points of a typed percentage, or null when it is not one. */
export function toBps(value: string): number | null {
  const clean = value.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  const bps = Math.round(Number(clean) * 100);
  return bps <= 10_000 ? bps : null;
}
export const errorKey = (code: string) => `error.${code}` as MessageKey;
export const CHANNEL_LABEL: Record<Channel, MessageKey> = { cash: 'pos.cash', qris: 'pos.qris', card: 'pos.card', transfer: 'pos.transfer', credit: 'pos.credit' };
