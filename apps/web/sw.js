// Service worker. The build replaces the two placeholders below.
// Only the app's own files and the public menu are kept on the device. Everything else, such as
// visits, accounts, availability and staff pages, always comes from the network.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const SHELL = `shell-${VERSION}`;
const MENU = 'menu-1';
const PUBLIC_DATA = ['/v1/catalog', '/v1/reviews'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== SHELL && name !== MENU) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

// The page asks the person first, then sends this.
self.addEventListener('message', (event) => {
  if (event.data === 'activate') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname.startsWith('/s/') || url.pathname.startsWith('/v1/')) return;
    event.respondWith(fetch(request).catch(async () => (await caches.match('/')) ?? Response.error()));
  } else if (PUBLIC_DATA.includes(url.pathname)) {
    event.respondWith(publicData(request));
  } else if (/^\/(assets|fonts|brand|media)\//.test(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});

async function publicData(request) {
  const cache = await caches.open(MENU);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) await cache.put(request.url, fresh.clone());
    return fresh;
  } catch {
    return (await cache.match(request.url)) ?? Response.error();
  }
}

// Pressing an alert returns to the app where the person left it, or opens the page of the notice.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window' });
      await (open ? open.focus() : self.clients.openWindow(event.notification.data ?? '/'));
    })(),
  );
});
