if(self.location.origin!=='https://tennis230.pages.dev')throw new Error('Service workers disabled outside production');
const CACHE_NAME = '230match-v510129';
const CORE_ASSETS = [
  './', './index.html', './manifest.json',
  './icon-180.png?v=230match', './icon-192.png?v=230match', './icon-512.png?v=230match'
];
const STATIC_ASSET = /\.(?:js|mjs|css|png|jpe?g|webp|gif|svg|ico|woff2?|mp3)$/i;
const DYNAMIC_PATH = /^\/(?:api|naver|kakao)(?:\/|$)/i;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try { await (await caches.open(CACHE_NAME)).addAll(CORE_ASSETS); } catch {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('230match-v') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function canCache(response) {
  return response && response.ok && !response.redirected &&
    !/\b(?:private|no-store)\b/i.test(response.headers.get('Cache-Control') || '');
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Always leave account and API requests on the network, including their offline failures.
  if (url.origin !== self.location.origin || DYNAMIC_PATH.test(url.pathname) ||
      req.headers.has('authorization') || req.cache === 'no-store' || req.cache === 'no-cache') return;
  const page = req.mode === 'navigate' || url.pathname.endsWith('.html');
  const bootstrap = url.pathname === '/assets/js/bootstrap.js';
  if (!page && !bootstrap && url.pathname !== '/manifest.json' && !STATIC_ASSET.test(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    async function storedFetch(options) {
      const fresh = await fetch(req, options);
      if (canCache(fresh)) {
        try { await cache.put(req, fresh.clone()); } catch {}
      }
      return fresh;
    }
    if (page || bootstrap) {
      try { return await storedFetch({cache:'no-store'}); }
      catch {
        return (await cache.match(req)) ||
          (page && await cache.match('./index.html')) || Response.error();
      }
    }
    const previous = await cache.match(req);
    if (previous) return previous;
    try { return await storedFetch(); } catch { return Response.error(); }
  })());
});
