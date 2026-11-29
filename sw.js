// Offline cache: app shell is cache-first; API calls always go to the network.
const C = 'bolkhata-v2-2';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'src/app.js', 'src/commands.js', 'src/parser.js', 'src/lexicon.js', 'src/numbers.js', 'src/translit.js', 'src/ledger.js', 'src/categories.js', 'src/calendar.js', 'src/i18n.js', 'src/icons.js', 'src/stt.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request).then((res) => { const copy = res.clone(); caches.open(C).then((c) => c.put(e.request, copy)); return res; })));
});
