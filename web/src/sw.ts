// The service worker: keeps a copy of the app itself, so it opens offline.
// Data never passes through here, the app keeps that in its own database.
export {};
declare const self: ServiceWorkerGlobalScope;

// Filled in by build.mjs.
declare const ASSETS: string[];
declare const VERSION: string;

const CACHE = `butterbean-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || /^\/(api|auth)\/|^\/healthz$/.test(url.pathname)) return;
  const key = request.mode === "navigate" ? "/" : url.pathname;
  event.respondWith(
    (async () => (await (await caches.open(CACHE)).match(key)) ?? fetch(request))(),
  );
});
