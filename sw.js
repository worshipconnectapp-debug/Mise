// Mise offline support: keep the app's own files so it opens without a connection.
const CACHE = 'mise-v17';
const DATA = 'mise-data'; // the use-by list the app leaves for daily reminders; kept across updates
const SHELL = ['./', 'index.html', 'support.js', 'receipt.js', 'react.production.min.js', 'react-dom.production.min.js',
  'ds/organic/styles.css', 'ds/organic/_ds_bundle.js', 'vendor/zxing-0.21.3.min.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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

// Daily use-by heads-up. Android runs this in the background for installed apps (about once or twice a day).
const dayStr = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
async function remindUseBy() {
  const c = await caches.open(DATA);
  const r = await c.match('reminders.json');
  if (!r) return;
  const d = await r.json();
  if (!d || !d.on || !Array.isArray(d.items)) return;
  const now = new Date(), today = dayStr(now);
  const last = await c.match('last-remind');
  if (last && (await last.text()) === today) return;
  const tom = new Date(now); tom.setDate(tom.getDate() + 1);
  const old = new Date(now); old.setDate(old.getDate() - 2);
  const due = d.items.filter((i) => i.day <= dayStr(tom) && i.day >= dayStr(old)).sort((a, b) => (a.day < b.day ? -1 : 1));
  if (!due.length) return;
  const todayN = due.filter((i) => i.day <= today).length;
  const names = due.slice(0, 4).map((i) => i.name).join(', ') + (due.length > 4 ? ' and ' + (due.length - 4) + ' more' : '');
  await self.registration.showNotification(todayN ? 'Use today: ' + names : 'Use by tomorrow: ' + names, {
    body: 'Tap to see what to cook with them.', tag: 'mise-useby', icon: 'icons/icon-192.png',
  });
  await c.put('last-remind', new Response(today));
  if (self.navigator.setAppBadge) self.navigator.setAppBadge(due.length).catch(() => {});
}
self.addEventListener('periodicsync', (e) => { if (e.tag === 'mise-useby') e.waitUntil(remindUseBy()); });
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow('./'))));
});
