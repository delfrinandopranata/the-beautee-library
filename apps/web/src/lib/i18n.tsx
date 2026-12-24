import { formatIdr, toLocal, zoneLabel } from '@tbl/domain';
import { errorText, type Locale, localeTag, type MessageKey, translate } from '@tbl/i18n';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { ApiFailure, setApiLocale } from './api.ts';
import { recall, remember } from './store.ts';

export type { MessageKey } from '@tbl/i18n';
export type T = (key: MessageKey, params?: Record<string, string | number>) => string;
/** Content stored in both languages. */
export interface Bilingual {
  id: string;
  en: string;
}

interface I18n {
  locale: Locale;
  setLocale(locale: Locale): void;
  t: T;
  /** Pick the current language and fall back to the other when one is empty. */
  pick(value: Bilingual | null | undefined): string;
  idr(amount: number): string;
  priceRange(min: number, max: number): string;
  number(n: number): string;
  /** All dates are formatted in the outlet's zone, never the device's. */
  date(instant: number, zone: string, style?: 'full' | 'medium' | 'short' | 'weekday'): string;
  time(instant: number, zone: string): string;
  zone(zone: string): string;
  localDate(date: string, style?: 'full' | 'medium' | 'short' | 'weekday'): string;
  problem(error: unknown): string;
}

const Context = createContext<I18n | null>(null);

const STYLES = {
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  medium: { weekday: 'short', day: 'numeric', month: 'short' },
  short: { day: 'numeric', month: 'short' },
  weekday: { weekday: 'long' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

function firstLocale(): Locale {
  const saved = recall('locale');
  if (saved === 'id' || saved === 'en') return saved;
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'id';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, set] = useState<Locale>(() => {
    const l = firstLocale();
    document.documentElement.lang = l;
    setApiLocale(l);
    return l;
  });
  const setLocale = useCallback((l: Locale) => {
    remember('locale', l);
    document.documentElement.lang = l;
    setApiLocale(l);
    set(l);
  }, []);
  const value = useMemo<I18n>(() => {
    const tag = localeTag(locale);
    const t: T = (key, params) => translate(locale, key, params);
    const onDay = (date: string, style: keyof typeof STYLES) => new Intl.DateTimeFormat(tag, { ...STYLES[style], timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
    return {
      locale,
      setLocale,
      t,
      pick: (v) => (v ? v[locale] || v[locale === 'id' ? 'en' : 'id'] : ''),
      idr: (n) => formatIdr(n, locale),
      priceRange: (min, max) => (min === max ? formatIdr(min, locale) : `${formatIdr(min, locale)}–${formatIdr(max, locale)}`),
      number: (n) => new Intl.NumberFormat(tag).format(n),
      date: (instant, zone, style = 'medium') => onDay(toLocal(instant, zone).date, style),
      time: (instant, zone) => {
        const m = toLocal(instant, zone).minute;
        return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      },
      zone: zoneLabel,
      localDate: (date, style = 'medium') => onDay(date, style),
      problem: (e) => (e instanceof ApiFailure ? errorText(locale, e.code, e.requestId) : translate(locale, 'error.internal_error')),
    };
  }, [locale, setLocale]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Context);
  if (!v) throw new Error('I18nProvider is missing');
  return v;
}
