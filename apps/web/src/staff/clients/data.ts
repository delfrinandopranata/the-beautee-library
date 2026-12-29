import { useQuery } from '@tanstack/react-query';
import { type FoundBy, toLocal } from '@tbl/domain';
import type { VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { longer } from '../shown.ts';

export type Contact = 'whatsapp' | 'email' | 'phone' | 'inbox' | 'none';
export const CONTACTS: readonly Contact[] = ['whatsapp', 'email', 'phone', 'inbox', 'none'];
export type VisitSource = 'online' | 'reception' | 'walk_in' | 'waitlist' | 'corrective';

export interface ClientRow {
  id: string;
  name: string;
  phone: string;
  visits: number;
  last: number | null;
  next: number | null;
  due: number | null;
  tags: string[];
  marketing: boolean;
}
export interface Profile {
  id: string;
  name: string;
  phone: string;
  email: string;
  locale: 'id' | 'en';
  contact: Contact;
  source: string;
  foundBy: FoundBy | 'unsaid' | null;
  createdAt: number;
  version: number;
  anonymized: boolean;
  account: boolean;
  timeZone: string;
  marketing: { granted: boolean; at: number } | null;
  /** There are older ones than these. */
  more: { visits: boolean; notes: boolean };
  visits: { id: string; code: string; state: VisitState; starts: number; source: VisitSource; completedAt: number | null; items: Bilingual[]; staff: string | null }[];
  completed: number;
  /** Visits the client did not turn up for. */
  missed: number;
  rebookDue: number | null;
  tags: string[];
  notes: { id: string; body: string; at: number; author: string | null }[];
  preferences: { key: string; value: string }[];
  merges: { id: string; at: number; reason: string; actor: string | null; moved: Record<string, number> }[];
  held: boolean;
  requests: { kind: RequestKind; state: string; dueAt: number }[];
  spend: { invoices: number; net: number; last: number | null } | null;
  may: { edit: boolean; merge: boolean; privacy: boolean };
}
export type RequestKind = 'access' | 'correction' | 'deletion';
export const REQUEST_KINDS: readonly RequestKind[] = ['access', 'correction', 'deletion'];

export interface PointsPolicy {
  id: string;
  earnPer: number;
  pointValue: number;
  validDays: number;
  maxShareBps: number;
  effectiveAt: number;
}
export interface Wallet {
  points: number;
  nextExpiry: number | null;
  history: { id: string; kind: 'earn' | 'redeem' | 'expire' | 'reverse'; amount: number; at: number; expiresAt: number | null }[];
  /** The history goes further back than what is shown. */
  more: boolean;
  policy: PointsPolicy | null;
  enabled: boolean;
}

/** Address of something that belongs to the outlet in use. */
export function useOutlet() {
  const b = useBranch();
  return { branch: b, at: (path: string) => `/v1/branches/${b.id}/${path}` };
}

export function useProfile(id: string, shown = 50) {
  const { branch, at } = useOutlet();
  return useQuery({ ...longer(['client', branch.id, id], shown), queryFn: () => get<Profile>(at(`clients/${id}?shown=${shown}`)), staleTime: 60_000 });
}
export function useTags() {
  const { branch, at } = useOutlet();
  return useQuery({ queryKey: ['client-tags', branch.id], queryFn: () => get<{ items: { tag: string; clients: number }[] }>(at('client-tags')) });
}

/** A day at the outlet. The year is added when it is not this year. */
export function useDay() {
  const { date } = useI18n();
  const zone = useBranch().timeZone;
  const year = (at: number) => toLocal(at, zone).date.slice(0, 4);
  return (at: number) => (year(at) === year(Math.floor(Date.now() / 1000)) ? date(at, zone, 'medium') : `${date(at, zone, 'short')} ${year(at)}`);
}
