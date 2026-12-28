import { get, send } from './api.ts';

/** Where the service worker finds the words of an alert, because it cannot read the chosen language itself. */
const WORDS = ['alerts-1', '/alert.json'] as const;

const bytes = (key: string) => Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const worker = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager;

/**
 * Have the server alert this device while the app is closed. False where the browser or the server cannot, and alerts
 * then only come while the app is open in the background.
 */
export async function connectPush(words: { title: string; body: string; path: string }): Promise<boolean> {
  try {
    const push = await worker();
    if (!push) return false;
    const { key, endpoint } = await get<{ key: string | null; endpoint: string | null }>('/v1/me/alerts');
    if (!key) return false;
    await (await caches.open(WORDS[0])).put(WORDS[1], Response.json(words));
    const wanted = bytes(key);
    let device = await push.getSubscription();
    const held = device && new Uint8Array(device.options.applicationServerKey ?? new ArrayBuffer(0));
    // An address made for another key can never be used again.
    if (device && held?.join() !== wanted.join()) {
      await device.unsubscribe();
      device = null;
    }
    device ??= await push.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
    if (device.endpoint !== endpoint) await send('PUT', '/v1/me/alerts', { endpoint: device.endpoint });
    return true;
  } catch {
    // Refused by the browser, its push service or the line. It is tried again when the app opens next.
    return false;
  }
}

export async function disconnectPush(): Promise<void> {
  // Each step works without the other, so a lost line cannot keep the alerts coming.
  await Promise.allSettled([worker().then(async (push) => (await push?.getSubscription())?.unsubscribe()), send('POST', '/v1/me/alerts/off')]);
}
