import { type Query, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { ApiFailure } from '@/lib/api';

function subscribe(fn: () => void) {
  addEventListener('online', fn);
  addEventListener('offline', fn);
  return () => {
    removeEventListener('online', fn);
    removeEventListener('offline', fn);
  };
}
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

/** Badges that refresh in the background say nothing about the page. */
const background = (q: Query) => q.queryKey[0] === 'session' || q.queryKey[0] === 'notices' || q.queryKey[2] === 'count';
const failing = (e: unknown) => e instanceof ApiFailure && (e.status === 0 || e.status >= 500);
/** On the page, still showing an earlier answer because the last question for a new one failed on the way or on the server. */
const outdated = (q: Query) => q.isActive() && q.state.data !== undefined && failing(q.state.error) && !background(q);

/** Since when the page shows old information, and a way to ask again. Lists such as the queue refresh by themselves, so nobody would notice. */
export function useOutdated(): { since: number | null; retry(): Promise<void> } {
  const queries = useQueryClient();
  const cache = queries.getQueryCache();
  const since = useSyncExternalStore(
    useCallback((fn) => cache.subscribe(fn), [cache]),
    () => {
      const old = cache.getAll().filter(outdated);
      return old.length ? Math.floor(Math.min(...old.map((q) => q.state.dataUpdatedAt)) / 1000) : null;
    },
  );
  return { since, retry: () => queries.refetchQueries({ predicate: outdated }) };
}

const updates = new EventTarget();
let waiting: ServiceWorker | null = null;

/** A new version waits until the person agrees, so it never replaces a form in progress. */
export function registerWorker(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  addEventListener('load', async () => {
    const reg = await navigator.serviceWorker.register('/sw.js').catch(() => null);
    if (!reg) return;
    const offer = (w: ServiceWorker | null) => {
      if (!w || !navigator.serviceWorker.controller) return;
      waiting = w;
      updates.dispatchEvent(new Event('ready'));
    };
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => w.state === 'installed' && offer(w));
    });
    setInterval(() => void reg.update().catch(() => {}), 30 * 60_000);
  });
}

export const useUpdate = () =>
  useSyncExternalStore(
    (fn) => {
      updates.addEventListener('ready', fn);
      return () => updates.removeEventListener('ready', fn);
    },
    () => waiting !== null,
  );

export function applyUpdate(): void {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting?.postMessage('activate');
}
