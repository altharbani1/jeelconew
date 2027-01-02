/* JEELCO Finance service worker (C-15): app-shell assets only.
   Financial data and API responses are NEVER cached: Supabase and
   Netlify-function requests always go to the network. */
// Bump on every shell-affecting fix: activate() deletes older caches and
// skipWaiting/clients.claim hand control to this worker, which fires
// controllerchange in open tabs so index.tsx can offer the update
// instead of a tab silently staying on the previous bundle.
const CACHE = 'jeelco-finance-shell-v2';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['/icon.svg', '/manifest.webmanifest'])));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;          // Supabase/Meta: network only
  if (url.pathname.startsWith('/.netlify/')) return;          // functions: network only
  if (request.mode === 'navigate') {
    // Network-first so a new deploy is picked up; cached shell offline.
    event.respondWith(fetch(request)
      .then(response => {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put('/', copy));
        return response;
      })
      .catch(() => caches.match('/')));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname === '/icon.svg') {
    // Hashed assets are immutable: cache-first.
    event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy));
      return response;
    })));
  }
});
