import { useEffect, useState } from 'react';
import { useSession } from '@/lib/session';

/**
 * Remembers a tab, filter or search while the app stays open, so going back from an entry returns to the same list.
 * It lives in memory only: nothing about a client is written to the device. After half an hour a list starts afresh.
 */
const kept = new Map<string, { value: unknown; at: number }>();
const LASTS = 30 * 60_000;

function recallHere<T>(key: string): T | undefined {
  const was = kept.get(key);
  return was && Date.now() - was.at < LASTS ? (was.value as T) : undefined;
}

/** Like useState, for what a person chose above a list. Each person and outlet has their own. */
export function useKept<T>(name: string, first: T) {
  const { session, branch } = useSession();
  const user = session?.user;
  const key = `${name}:${branch?.id}:${user?.kind === 'staff' ? user.id : ''}`;
  const [value, setValue] = useState<T>(() => recallHere<T>(key) ?? first);
  useEffect(() => {
    const keep = () => void kept.set(key, { value, at: Date.now() });
    keep();
    // The half hour counts from leaving the list.
    return keep;
  }, [key, value]);
  return [value, setValue] as const;
}
