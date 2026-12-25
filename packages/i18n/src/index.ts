import { format, type Locale } from './define.ts';
import { account } from './modules/account.ts';
import { audit } from './modules/audit.ts';
import { booking } from './modules/booking.ts';
import { care } from './modules/care.ts';
import { common } from './modules/common.ts';
import { crm } from './modules/crm.ts';
import { desk } from './modules/desk.ts';
import { errors } from './modules/errors.ts';
import { finance } from './modules/finance.ts';
import { insight } from './modules/insight.ts';
import { menu } from './modules/menu.ts';
import { notices } from './modules/notices.ts';
import { ops } from './modules/ops.ts';
import { people } from './modules/people.ts';
import { pos } from './modules/pos.ts';
import { privacy } from './modules/privacy.ts';
import { settings } from './modules/settings.ts';
import { site } from './modules/site.ts';
import { staff } from './modules/staff.ts';
import { stock } from './modules/stock.ts';
import { system } from './modules/system.ts';

export { format, LOCALES, type Locale } from './define.ts';

const id = {
  ...account.id,
  ...audit.id,
  ...booking.id,
  ...care.id,
  ...common.id,
  ...crm.id,
  ...desk.id,
  ...errors.id,
  ...finance.id,
  ...insight.id,
  ...menu.id,
  ...notices.id,
  ...ops.id,
  ...people.id,
  ...pos.id,
  ...privacy.id,
  ...site.id,
  ...settings.id,
  ...staff.id,
  ...stock.id,
  ...system.id,
};
const en: Record<keyof typeof id, string> = {
  ...account.en,
  ...audit.en,
  ...booking.en,
  ...care.en,
  ...common.en,
  ...crm.en,
  ...desk.en,
  ...errors.en,
  ...finance.en,
  ...insight.en,
  ...menu.en,
  ...notices.en,
  ...ops.en,
  ...people.en,
  ...pos.en,
  ...privacy.en,
  ...site.en,
  ...settings.en,
  ...staff.en,
  ...stock.en,
  ...system.en,
};

export type MessageKey = keyof typeof id;
export const messages: Record<Locale, Record<MessageKey, string>> = { id, en };

export function translate(locale: Locale, key: MessageKey, params?: Record<string, string | number>): string {
  return format(messages[locale][key] ?? key, params);
}

export function isKey(key: string): key is MessageKey {
  return Object.hasOwn(id, key);
}

/** Text for an API error code. Unknown codes fall back to a message that carries the request id. */
export function errorText(locale: Locale, code: string, requestId = ''): string {
  const key = `error.${code}`;
  return isKey(key) ? translate(locale, key, { requestId }) : translate(locale, 'error.unknown', { requestId: requestId || code });
}

const tags = { id: 'id-ID', en: 'en-ID' } as const;
export function localeTag(locale: Locale): string {
  return tags[locale];
}
