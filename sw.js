// Mise offline support: keep the app's own files so it opens without a connection.
const CACHE = 'mise-v11';
const SHELL = ['./', 'index.html', 'support.js', 'receipt.js', 'react.production.min.js', 'react-dom.production.min.js',
  'ds/organic/styles.css', 'ds/organic/_ds_bundle.js', 'vendor/zxing-0.21.3.min.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('openfoodfacts.org')) return; // product lookups always go to the network
  const own = url.origin === self.location.origin;
  const fonts = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!own && !fonts) return;
  // Network first for the app's own files so updates arrive; cache when offline.
  // no-cache: always ask the server for the newest copy, so updates reach the home screen app at once.
  e.respondWith(fetch(req, own ? { cache: 'no-cache' } : undefined).then((res) => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined))));
});
