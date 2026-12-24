import { CURRENCIES, type Currency } from '@tbl/domain';
import { useSyncExternalStore } from 'react';
import { recall, remember } from './store.ts';

const saved = recall('currency');
let current: Currency = saved !== null && Object.hasOwn(CURRENCIES, saved) ? (saved as Currency) : 'IDR';
const listeners = new Set<() => void>();

/** The salon's currency, told by the server with the session and the menu. Kept so the next visit starts right. */
export function setCurrency(value: Currency): void {
  if (value === current || !Object.hasOwn(CURRENCIES, value)) return;
  current = value;
  remember('currency', value);
  for (const tell of listeners) tell();
}

export const useCurrency = (): Currency =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => current,
  );

/** For records that carry no outlet and so no time zone of their own. */
export const homeZone = (): string => CURRENCIES[current].zone;
