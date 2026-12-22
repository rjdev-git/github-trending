// Service worker. v2: Avande palette refresh, cache bump forces re-caching.
// HTML and /api responses are network-first so online users always see fresh
// data; hashed /assets/* are cache-first because their URLs change per build.
// Old asset entries are pruned on activate so storage stays bounded across
// deploys (newest 20 kept).
// shortcut: icons are SVG only; some older browsers want PNG 192/512 icons.
const CACHE = 'gt-cache-v4';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add('/')));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(async () => {
        // Prune asset entries from older builds so cache growth is bounded.
        const cache = await caches.open(CACHE);
        const keys = await cache.keys();
        const stale = keys.filter((r) => new URL(r.url).pathname.startsWith('/assets/')).slice(0, -20);
        await Promise.all(stale.map((r) => cache.delete(r)));
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const request = e.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);

    if (request.mode === 'navigate') {
      try {
        const res = await fetch(request);
        // Only cache good responses; never let a 404/500 page become the
        // offline fallback.
        // shortcut: all navigations share the '/' cache key; revisit if a second SPA route ever exists
        if (res.ok) cache.put('/', res.clone());
        return res;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        const res = await fetch(request);
        // Only the first page of each list is kept for offline use: caching every
        // page and search a visitor opens would grow without limit.
        const firstPage = url.pathname === '/api/trending' && url.searchParams.get('page') === '1';
        if (res.ok && firstPage) cache.put(request, res.clone());
        return res;
      } catch {
        const cached = await caches.match(request);
        return cached || Response.error();
      }
    }

    const cached = await caches.match(request);
    if (cached) return cached;
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  })());
});
