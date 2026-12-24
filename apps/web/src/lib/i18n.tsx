import { formatIdr, toLocal, zoneLabel } from '@tbl/domain';
import type { Locale, MessageKey } from '@tbl/i18n';
import { format } from '@tbl/i18n/format';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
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
  setLocale(locale: Locale): Promise<void>;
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

type Dictionary = Record<string, string>;
const dictionaries: Partial<Record<Locale, Dictionary>> = {};
const tags = { id: 'id-ID', en: 'en-ID' } as const;

/** Only the language in use is downloaded. */
export async function loadLocale(locale: Locale): Promise<void> {
  dictionaries[locale] ??= (locale === 'en' ? await import('virtual:messages/en') : await import('virtual:messages/id')).default;
}

export const isKey = (key: string): key is MessageKey => Object.hasOwn(dictionaries.id ?? dictionaries.en ?? {}, key);

/** For messages written in the client's language instead of the reader's. */
export function useBothLanguages(): boolean {
  const [ready, set] = useState(Boolean(dictionaries.id && dictionaries.en));
  useEffect(() => {
    void Promise.all([loadLocale('id'), loadLocale('en')]).then(() => set(true));
  }, []);
  return ready;
}

export const translate = (locale: Locale, key: string, params?: Record<string, string | number>) => format(dictionaries[locale]?.[key] ?? key, params);

function errorText(locale: Locale, code: string, requestId: string): string {
  const key = `error.${code}`;
  return dictionaries[locale]?.[key] ? translate(locale, key, { requestId }) : translate(locale, 'error.unknown', { requestId: requestId || code });
}

const STYLES = {
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  medium: { weekday: 'short', day: 'numeric', month: 'short' },
  short: { day: 'numeric', month: 'short' },
  weekday: { weekday: 'long' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export function firstLocale(): Locale {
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
  const setLocale = useCallback(async (l: Locale) => {
    try {
      await loadLocale(l);
    } catch {
      // Offline without the other language: stay in the current one.
      return;
    }
    remember('locale', l);
    document.documentElement.lang = l;
    setApiLocale(l);
    set(l);
  }, []);
  const value = useMemo<I18n>(() => {
    const tag = tags[locale];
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
