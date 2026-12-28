import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import type { Bilingual } from '@/lib/i18n';
import type { FormQuestion } from './questions.tsx';

export interface Offer {
  id: string;
  kind: string;
  title: Bilingual;
  priceDelta: number;
  minutesDelta: number;
  materials: { name: string; unit: 'ml' | 'g' | 'pc'; qty: number }[];
  note: string;
  state: 'proposed' | 'accepted' | 'declined' | 'superseded';
  at: number;
  decidedAt: number | null;
}
export interface Aftercare {
  itemId: string;
  serviceId: string;
  staffId: string | null;
  optionIds: string[];
  title: Bilingual;
  text: Bilingual;
  rebook: { from: number; to: number; days: number; date: string } | null;
}
export interface ClientForm {
  key: string;
  title: Bilingual;
  templateId: string;
  status: 'todo' | 'sent' | 'done';
  again: boolean;
  questions: FormQuestion[];
}
export interface ClientConsent {
  purpose: 'private_photo' | 'portfolio' | 'marketing';
  granted: boolean | null;
  at: number | null;
  document: string;
  text: Bilingual;
}
export interface ClientCare {
  visitId: string;
  timeZone: string;
  code: string;
  state: string;
  version: number;
  services: Bilingual[];
  forms: ClientForm[];
  consents: ClientConsent[];
  changes: Offer[];
  aftercare: Aftercare[];
  /** The outlet, as the booking page names it in its address. */
  branch: string;
  homeNote: string;
}

export const clientCareKey = (base: string) => ['client-care', base];
export function useClientCare(base: string) {
  return useQuery({
    queryKey: clientCareKey(base),
    queryFn: () => get<ClientCare>(base),
    // An offer made in the chair shows up without reloading.
    refetchInterval: (q) => (['arrived', 'in_service'].includes(q.state.data?.state ?? '') ? 30_000 : false),
  });
}
