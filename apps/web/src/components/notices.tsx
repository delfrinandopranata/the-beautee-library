import type { Locale } from '@tbl/i18n';
import { homeZone } from '@/lib/currency';
import { type Bilingual, isKey, translate, useI18n } from '@/lib/i18n';

export interface Notice {
  id: string;
  kind: string;
  params: Record<string, string | number | null>;
  at: number;
  unread: boolean;
  visitId: string | null;
  branchId: string | null;
  code: string | null;
  starts: number | null;
  service: Bilingual | null;
  branch: string | null;
  timeZone: string | null;
  client: string | null;
}

/**
 * Fill `notice.<kind>` (in the app), `message.<kind>` (to send by hand) or `handoff.<kind>` (what the desk still has to send). Every kind can use {when},
 * {service}, {branch}, {code}, {client}, its own numbers, and {amount} and {expires} already written out.
 */
export function useNoticeText() {
  const i18n = useI18n();
  return (n: Notice, scope: 'notice' | 'message' | 'handoff' = 'notice', locale: Locale = i18n.locale): string => {
    const zone = n.timeZone ?? homeZone();
    const key = [`${scope}.${n.kind}`, `notice.${n.kind}`].find(isKey);
    // Messages use the client's language, which may differ from the screen.
    const day = (at: number) =>
      new Intl.DateTimeFormat(locale === 'en' ? 'en-ID' : 'id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: zone }).format(new Date(at * 1000));
    const when = (at: number) => `${day(at)}, ${i18n.time(at, zone)} ${i18n.zone(zone)}`;
    const own = Object.fromEntries(Object.entries(n.params).flatMap(([k, v]) => (v === null ? [] : [[k, v]])));
    const params: Record<string, string | number> = {
      ...own,
      when: n.starts ? when(n.starts) : '',
      service: n.service ? n.service[locale] || n.service.id : '',
      branch: n.branch ?? '',
      code: n.code ?? '',
      client: n.client ?? translate(locale, 'notice.someone'),
      ...(typeof own.amount === 'number' ? { amount: i18n.money(own.amount) } : {}),
      ...(typeof own.expires === 'number' ? { expires: when(own.expires) } : {}),
    };
    return translate(locale, key ?? 'notice.other', params);
  };
}
