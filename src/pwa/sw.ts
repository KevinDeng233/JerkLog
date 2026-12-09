/// <reference lib="webworker" />
import { PrecacheController } from 'workbox-precaching';
import { appNavigation, publicResource, cachePrefix } from './policy';
declare const self: ServiceWorkerGlobalScope;
const scope = new URL(self.registration.scope);
const prefix = cachePrefix(scope.pathname);
const precache = new PrecacheController({
  cacheName: prefix + __APP_BUILD__,
  fallbackToNetwork: false,
});
const entries = self.__WB_MANIFEST.map((entry) =>
  typeof entry === 'string'
    ? { url: entry, revision: null }
    : { ...entry, revision: null },
);
for (const entry of entries) {
  if (
    !publicResource(
      new URL(typeof entry === 'string' ? entry : entry.url, scope),
      scope,
    )
  )
    throw new Error('Unexpected non-public precache resource');
}
precache.addToCacheList(entries);
const urls = [...precache.getURLsToCacheKeys().keys()];
const cacheName = precache.strategy.cacheName;
async function scopedClients() {
  return (
    await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  ).filter(
    (client) =>
      new URL(client.url).origin === scope.origin &&
      new URL(client.url).pathname.startsWith(scope.pathname),
  );
}
async function ready() {
  const cache = await caches.open(cacheName);
  return (
    await Promise.all(
      urls.map((url) => cache.match(precache.getCacheKeyForURL(url)!)),
    )
  ).every(Boolean);
}
self.addEventListener('install', (event) => {
  event.waitUntil(precache.install(event));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await precache.activate(event);
      const prior = (await caches.keys()).some(
        (name) => name.startsWith(prefix) && name !== cacheName,
      );
      // First installation only. An update never claims/reloads existing tabs.
      if (!prior) await self.clients.claim();
    })(),
  );
});
self.addEventListener('message', (event) => {
  const source = event.source;
  if (!source || !('id' in source) || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil(
    (async () => {
      const clients = await scopedClients();
      const caller = clients.find((client) => client.id === source.id);
      if (!caller) return;
      const complete = await ready();
      if (event.data?.type === 'STATUS') {
        port.postMessage({
          build: __APP_BUILD__,
          ready: complete,
          clients: clients.length,
        });
      } else if (
        event.data?.type === 'ACTIVATE' &&
        event.data?.confirmed === true
      ) {
        if (!complete || clients.length !== 1) {
          port.postMessage({ ok: false });
          return;
        }
        port.postMessage({ ok: true });
        await self.skipWaiting();
      } else if (
        event.data?.type === 'TRIM' &&
        event.data?.build === __APP_BUILD__
      ) {
        // Other pages may still run the old code: keep its public assets until closed.
        if (
          complete &&
          clients.length === 1 &&
          !self.registration.waiting &&
          !self.registration.installing
        )
          for (const name of await caches.keys())
            if (name.startsWith(prefix) && name !== cacheName)
              await caches.delete(name);
        port.postMessage({ ok: true });
      }
    })().catch(() => {
      port.postMessage({ ok: false });
    }),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && appNavigation(url, scope)) {
    event.respondWith(
      (async () =>
        (await precache.matchPrecache(new URL('index.html', scope).href)) ??
        fetch(request))(),
    );
  } else if (publicResource(url, scope)) {
    event.respondWith(
      (async () => {
        const current = await precache.matchPrecache(url.href);
        if (current) return current;
        // Exact old hashed assets only; no runtime cache writes or private responses.
        if (url.pathname.startsWith(scope.pathname + 'assets/'))
          for (const name of await caches.keys())
            if (name.startsWith(prefix)) {
              const old = await (await caches.open(name)).match(url.href);
              if (old) return old;
            }
        return fetch(request);
      })(),
    );
  }
});
