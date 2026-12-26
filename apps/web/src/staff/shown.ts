import type { QueryKey } from '@tanstack/react-query';
import { useState } from 'react';

/** The most rows the server gives for one list. */
export const MOST_SHOWN = 500;

export interface Shown {
  n: number;
  grow(): void;
}

/** How many rows of a list are asked for. `of` names the list, and another list starts short again. */
export function useShown(first = 50, of = ''): Shown {
  const [asked, setAsked] = useState({ of, n: first });
  const n = asked.of === of ? asked.n : first;
  return { n, grow: () => setAsked({ of, n: Math.min(MOST_SHOWN, n * 2) }) };
}

/** Key of a list with that many rows. While the longer one loads, the shorter one of the same list stays on screen. */
export function longer(key: QueryKey, n: number) {
  const same = (q: { queryKey: QueryKey } | undefined) => q !== undefined && JSON.stringify(q.queryKey.slice(0, -1)) === JSON.stringify(key);
  return {
    queryKey: [...key, n],
    placeholderData: <T>(before: T | undefined, q: { queryKey: QueryKey } | undefined) => (same(q) ? before : undefined),
  };
}
