import { useQuery } from '@tanstack/react-query';
import type { Currency } from '@tbl/domain';
import { useSearchParams } from 'react-router';
import { get } from '@/lib/api';
import { setCurrency } from '@/lib/currency';
import { type Bilingual, type T, useI18n } from '@/lib/i18n';

export interface Option {
  id: string;
  groupKey: string | null;
  required: boolean;
  name: Bilingual;
  priceDelta: number;
  minutesDelta: number;
  excludes: string[];
}
export interface Service {
  id: string;
  slug: string;
  categoryId: string;
  name: Bilingual;
  summary: Bilingual;
  includes: Bilingual;
  prep: Bilingual;
  priceType: 'fixed' | 'range' | 'consultation';
  priceMin: number;
  priceMax: number;
  minutes: number;
  options: Option[];
}
export interface Specialist {
  id: string;
  slug: string;
  name: string;
  title: Bilingual;
  bio: Bilingual;
  languages: string[];
  specialties: string[];
  serviceIds: string[];
  weekdays: number[];
  photos: { id: string; altId: string; altEn: string }[];
}
export interface Outlet {
  id: string;
  currency: Currency;
  slug: string;
  name: string;
  timeZone: string;
  address: string;
  city: string;
  mapUrl: string;
  phone: string;
  whatsapp: string;
  email: string;
  directions: Bilingual;
  accessibility: Bilingual;
  horizonDays: number;
  hours: { weekday: number; opens: number; closes: number }[];
  closures: { dateFrom: string; dateTo: string; reasonId: string; reasonEn: string }[];
  onlineBooking: boolean;
  walkIns: boolean;
  taxInclusive: boolean;
  taxBps: number;
  /** Added to the bill, except where prices already hold everything. */
  serviceBps: number;
}
export interface Catalog {
  salon: string;
  branches: { id: string; slug: string; name: string; city: string; address: string }[];
  branch: Outlet | null;
  categories: { id: string; slug: string; name: Bilingual }[];
  services: Service[];
  specialists: Specialist[];
  /** The message of today. */
  notice: Bilingual | null;
  products: { id: string; name: string; unit: 'ml' | 'g' | 'pc'; size: number; price: number; available: boolean }[];
  questions: { question: Bilingual; answer: Bilingual }[];
  policy: { id: string; rules: { freeCancelMinutes: number; lateCancelFeeBps: number; noShowFeeBps: number; graceMinutes: number }; terms: Bilingual } | null;
}

async function loadCatalog(slug: string | null | undefined): Promise<Catalog> {
  const c = await get<Catalog>(`/v1/catalog${slug ? `?branch=${slug}` : ''}`);
  // Prices are shown the moment the menu arrives, which can be before the session does.
  if (c.branch) setCurrency(c.branch.currency);
  return c;
}

/** The published menu of the outlet named in ?branch, or of the first open outlet. */
export function useCatalog() {
  const [params] = useSearchParams();
  const asked = params.get('branch') ?? '';
  const slug = /^[a-z0-9-]{1,60}$/.test(asked) ? asked : '';
  return useQuery({
    queryKey: ['catalog', slug],
    queryFn: async ({ client }) => {
      const c = await loadCatalog(slug);
      // Without an outlet in the address the salon chooses one. Its name joins the address with the client's
      // first choice, and the page must not go blank to load the same menu again.
      if (!slug && c.branch) client.setQueryData(['catalog', c.branch.slug], c);
      return c;
    },
    staleTime: 60_000,
  });
}

/** The price in words the client can rely on: a range or a consultation is never shown as a final amount. */
export function usePrice() {
  const { t, money, priceRange } = useI18n();
  return (s: Pick<Service, 'priceType' | 'priceMin' | 'priceMax'>) =>
    s.priceType === 'consultation' ? (s.priceMin > 0 ? t('site.price_from', { price: money(s.priceMin) }) : t('site.price_consult')) : priceRange(s.priceMin, s.priceMax);
}

/** Prices that hold the tax hold the service charge as well, so only the others need a word about it. */
export function priceNotes(b: Pick<Outlet, 'taxBps' | 'taxInclusive' | 'serviceBps'>): { key: 'site.service_out' | 'site.tax_in' | 'site.tax_out'; rate: number }[] {
  return [
    ...(b.serviceBps > 0 && !b.taxInclusive ? [{ key: 'site.service_out' as const, rate: b.serviceBps / 100 }] : []),
    ...(b.taxBps > 0 ? [{ key: b.taxInclusive ? ('site.tax_in' as const) : ('site.tax_out' as const), rate: b.taxBps / 100 }] : []),
  ];
}

export function duration(t: T, minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return t('common.minutes', { n: m });
  return m ? t('site.hours_minutes', { h, m }) : t('site.hours_only', { h });
}

export const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}.${String(m % 60).padStart(2, '0')}`;
