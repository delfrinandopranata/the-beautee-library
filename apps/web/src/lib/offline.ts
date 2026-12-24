import { useSyncExternalStore } from 'react';

function subscribe(fn: () => void) {
  addEventListener('online', fn);
  addEventListener('offline', fn);
  return () => {
    removeEventListener('online', fn);
    removeEventListener('offline', fn);
  };
}
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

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
