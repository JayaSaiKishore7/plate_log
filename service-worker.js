/* Plate Log – service worker (makes the app work offline).
   - App files are saved on install and served from the phone ("stale-while-revalidate":
     open instantly from cache, then quietly fetch the newest version for next launch).
   - Fonts and the label-scanner files from CDNs are cached the first time they're used.
   If you change the app and want phones to update faster, bump VERSION. */
const VERSION = 'plate-log-v1';
const APP_CACHE = VERSION + '-app';
const CDN_CACHE = 'plate-log-cdn';   // kept across versions (the scanner is ~10 MB)

const APP_FILES = [
  './', 'index.html', 'styles.css', 'calc.js', 'app.js', 'manifest.webmanifest',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(APP_CACHE).then(c => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== APP_CACHE && k !== CDN_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Your data file is never cached: it's only read once, on first launch.
  if (url.pathname.endsWith('plate-log-data.json')) return;

  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }
  // Google Fonts, Tesseract.js script / engine / language data
  if (/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|unpkg\.com|tessdata/.test(url.hostname + url.pathname)) {
    event.respondWith(cacheFirst(req));
  }
});

async function staleWhileRevalidate(req) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req).then(res => {
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  if (cached) return cached;
  const res = await network;
  if (res) return res;
  if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
  return Response.error();
}

async function cacheFirst(req) {
  const cache = await caches.open(CDN_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
  return res;
}
