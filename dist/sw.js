/* Karobar AI service worker: opens the app instantly and offline.
   VERSION changes with every build, so a new deploy replaces the old cache. */
const VERSION = '5ce15b5efa10';
const CACHE = 'karobar-' + VERSION;
const FILES = ['/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/favicon-48.png', '/header.png', '/logo.png', '/bot.png', '/wordmark.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('karobar-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  /* only our own files; Supabase, fonts and WhatsApp links go straight to the network */
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('/index.html').then(hit => hit || fetch(req)));
    return;
  }
  if (url.pathname === '/sw.js') return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
});
