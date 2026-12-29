import { useQuery } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { get } from '@/lib/api';
import { useBranch } from '@/lib/session';

export interface OutletValues {
  name: string;
  address: string;
  city: string;
  mapUrl: string;
  phone: string;
  whatsapp: string;
  email: string;
  directionsId: string;
  directionsEn: string;
  accessId: string;
  accessEn: string;
  slotMinutes: number;
  leadMinutes: number;
  horizonDays: number;
  transitionMinutes: number;
  holdSeconds: number;
  taxBps: number;
  taxInclusive: boolean;
  receiptFooterId: string;
  receiptFooterEn: string;
  status: 'draft' | 'open' | 'closed';
  version: number;
}
export interface Rules {
  freeCancelMinutes: number;
  lateCancelFeeBps: number;
  noShowFeeBps: number;
  graceMinutes: number;
  depositBps: number;
  depositThreshold: number;
}
export interface Terms {
  id: string;
  number: number;
  effectiveAt: number;
  rules: Rules;
  termsId: string;
  termsEn: string;
}
export const FEATURES = ['online_booking', 'walk_ins', 'deposits', 'stored_value', 'marketing', 'photos', 'integrations'] as const;
export type Feature = (typeof FEATURES)[number];
export interface Outlet {
  id: string;
  slug: string;
  timeZone: string;
  settings: OutletValues;
  hours: { weekday: number; opens: number; closes: number }[];
  closures: { id: string; dateFrom: string; dateTo: string; reasonId: string; reasonEn: string }[];
  features: Record<Feature, boolean>;
  policies: Terms[];
  suggestedPolicy: Rules;
  serviceBps: number;
  /** The message on the website. Null when there never was one, without words when it was taken away. */
  notice: { textId: string; textEn: string; from: string; to: string; version: number } | null;
  questions: { items: Question[]; version: number };
}
export interface Question {
  questionId: string;
  questionEn: string;
  answerId: string;
  answerEn: string;
}
export const STEPS = ['contact', 'hours', 'terms', 'services', 'places', 'people', 'accounts', 'online', 'wording', 'recovery'] as const;
export type Step = (typeof STEPS)[number];
export interface Launch {
  status: OutletValues['status'];
  slug: string;
  missingPlaces: string[];
  unmanned: { id: string; en: string }[];
  steps: Record<Step, boolean>;
  confirmed: { step: Step; who: string; at: number }[];
}

export function useOutlet() {
  const b = useBranch();
  return useQuery({ queryKey: ['outlet', b.id], queryFn: () => get<Outlet>(`/v1/branches/${b.id}/settings`) });
}
export function useLaunch() {
  const b = useBranch();
  return useQuery({ queryKey: ['outlet', b.id, 'launch'], queryFn: () => get<Launch>(`/v1/branches/${b.id}/launch`) });
}
/** Everything that shows outlet settings, including the header and the rules that other screens follow. */
export function useOutletKeys() {
  const b = useBranch();
  return [['outlet', b.id], ['session'], ['finance-settings'], ['catalog']];
}
export const onSubmit = (run: () => void) => (e: FormEvent) => {
  e.preventDefault();
  run();
};
