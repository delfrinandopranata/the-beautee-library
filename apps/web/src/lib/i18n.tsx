import { type Currency, formatMoney, internationalPhone, toLocal, zoneLabel } from '@tbl/domain';
import type { Locale, MessageKey } from '@tbl/i18n';
import { format } from '@tbl/i18n/format';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiFailure, setApiLocale } from './api.ts';
import { useCurrency } from './currency.ts';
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
  /** An amount in rupiah or sen, written in the salon's currency. */
  money(amount: number): string;
  currency: Currency;
  /** The form of a phone number that WhatsApp expects. */
  dial(phone: string): string;
  priceRange(min: number, max: number): string;
  number(n: number): string;
  /** All dates are formatted in the outlet's zone, never the device's. The medium style adds the year to a day more than half a year away. */
  date(instant: number, zone: string, style?: DateStyle): string;
  time(instant: number, zone: string): string;
  zone(zone: string): string;
  localDate(date: string, style?: DateStyle): string;
  problem(error: unknown): string;
}

type DateStyle = 'full' | 'medium' | 'short' | 'weekday' | 'dayname';

const Context = createContext<I18n | null>(null);

type Dictionary = Record<string, string>;
const dictionaries: Partial<Record<Locale, Dictionary>> = {};
export const tags = { id: 'id-ID', en: 'en-ID' } as const;

const site = { id: () => import('virtual:messages/id/site'), en: () => import('virtual:messages/en/site') };
const team = { id: () => import('virtual:messages/id/team'), en: () => import('virtual:messages/en/team') };
/** Set once a screen of the team opens. From then on each language comes with the team's texts too. */
let withTeam = false;
const complete = new Set<Locale>();
let changed = () => {};

/** Only the language in use is downloaded, and guests do not download the texts of the team's screens. */
export async function loadLocale(locale: Locale): Promise<void> {
  dictionaries[locale] ??= (await site[locale]()).default;
  if (!withTeam || complete.has(locale)) return;
  dictionaries[locale] = { ...dictionaries[locale], ...(await team[locale]()).default };
  complete.add(locale);
}

/** Load the texts of the team's screens, for every language already in use. */
export async function loadTeamTexts(): Promise<void> {
  withTeam = true;
  await Promise.all((Object.keys(dictionaries) as Locale[]).map(loadLocale));
}

/** A text that was wrongly left out for guests is fetched and shown, rather than its key. */
function lookUp(locale: Locale, key: string): string | undefined {
  const text = dictionaries[locale]?.[key];
  if (text === undefined && !withTeam)
    void loadTeamTexts().then(
      () => changed(),
      () => {},
    );
  return text;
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

export const translate = (locale: Locale, key: string, params?: Record<string, string | number>) => format(lookUp(locale, key) ?? key, params);

/** Malaysian shops know the national code as DuitNow QR. It has the same format as QRIS. */
const local = (text: string, currency: Currency) => (currency === 'MYR' ? text.replaceAll('QRIS', 'DuitNow QR') : text);

function errorText(locale: Locale, code: string, requestId: string): string {
  const key = `error.${code}`;
  return dictionaries[locale]?.[key] ? translate(locale, key, { requestId }) : translate(locale, 'error.unknown', { requestId: requestId || code });
}

const STYLES = {
  full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  medium: { weekday: 'short', day: 'numeric', month: 'short' },
  short: { day: 'numeric', month: 'short' },
  weekday: { weekday: 'long' },
  dayname: { weekday: 'short' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

const HALF_A_YEAR = 182 * 86_400_000;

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
  const [texts, more] = useState(0);
  const currency = useCurrency();
  useEffect(() => {
    changed = () => more((n) => n + 1);
    return () => {
      changed = () => {};
    };
  }, []);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: new texts must reach every screen that already asked for one.
  const value = useMemo<I18n>(() => {
    const tag = tags[locale];
    const t: T = (key, params) => local(translate(locale, key, params), currency);
    const money = (n: number) => formatMoney(n, currency);
    const onDay = (date: string, style: keyof typeof STYLES) => {
      const day = new Date(`${date}T00:00:00Z`);
      // Without its year, a day long ago or far ahead reads like one of these weeks.
      const far = style === 'medium' && Math.abs(day.getTime() - Date.now()) > HALF_A_YEAR;
      return new Intl.DateTimeFormat(tag, { ...STYLES[style], ...(far ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(day);
    };
    return {
      locale,
      setLocale,
      t,
      pick: (v) => (v ? v[locale] || v[locale === 'id' ? 'en' : 'id'] : ''),
      currency,
      money,
      dial: (phone) => internationalPhone(phone, currency),
      priceRange: (min, max) => (min === max ? money(min) : `${money(min)}–${money(max)}`),
      number: (n) => new Intl.NumberFormat(currency === 'MYR' ? 'en-MY' : tag).format(n),
      date: (instant, zone, style = 'medium') => onDay(toLocal(instant, zone).date, style),
      time: (instant, zone) => {
        const m = toLocal(instant, zone).minute;
        return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      },
      zone: zoneLabel,
      localDate: (date, style = 'medium') => onDay(date, style),
      problem: (e) => local(e instanceof ApiFailure ? errorText(locale, e.code, e.requestId) : translate(locale, 'error.internal_error'), currency),
    };
  }, [locale, setLocale, texts, currency]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Context);
  if (!v) throw new Error('I18nProvider is missing');
  return v;
}
