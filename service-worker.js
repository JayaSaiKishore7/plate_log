/* Plate Log – service worker (makes the app open with no internet).

   ┌──────────────────────────────────────────────────────────────────────┐
   │  EVERY TIME you push a change to GitHub, change VERSION below        │
   │  (v3 → v4 → v5 …). That is how phones notice there's an update:     │
   │  they show "New version ready — tap to update".                     │
   │  If you forget, phones keep running the old version.                │
   └──────────────────────────────────────────────────────────────────────┘

   How it works:
   - On install, every app file is downloaded into a cache named after VERSION.
   - The app is then always served from that cache (instant, works offline).
   - A new VERSION installs in the background and waits; the app shows the
     update toast, and tapping it switches to the new version and reloads.
   - Fonts and the label-scanner files (from CDNs) are cached the first time
     they are used, in a separate cache that survives updates.
   All paths are relative, so it works at https://<you>.github.io/plate_log/. */
const VERSION = 'plate-log-v3';
const APP_CACHE = VERSION + '-app';
const CDN_CACHE = 'plate-log-cdn';

const APP_FILES = [
  './', 'index.html', 'styles.css', 'calc.js', 'app.js', 'manifest.webmanifest',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'
];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's normal HTTP cache, so we really get the newest files
  event.waitUntil(caches.open(APP_CACHE).then(c => c.addAll(APP_FILES.map(u => new Request(u, { cache: 'reload' })))));
  // No skipWaiting() here: the new version waits until you tap the update toast.
});

// The page sends this when you tap "New version ready — tap to update"
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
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

  // Your data file is never cached (it's only read once, on first launch).
  if (url.pathname.endsWith('plate-log-data.json')) return;

  if (url.origin === self.location.origin) {
    event.respondWith(fromAppCache(req));
    return;
  }
  // Google Fonts, Tesseract.js script / worker / engine / language data
  if (/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|unpkg\.com|tessdata/.test(url.hostname + url.pathname)) {
    event.respondWith(cacheFirst(req));
  }
});

// App files: from this version's cache; network only for things not cached (e.g. splash images).
async function fromAppCache(req) {
  const cache = await caches.open(APP_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  try {
    return await fetch(req);
  } catch (e) {
    // Offline and not cached: for page loads, fall back to the app itself.
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CDN_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
  return res;
}
