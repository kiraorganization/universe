/* KIRA Universe service worker: the app shell works offline, nothing else is cached. */
// The cache name carries the build number, so a new deploy starts clean and the
// previous build's cache is deleted on activate instead of lingering forever.
const CACHE_PREFIX = 'kira-universe';
const IMAGES = 'kira-universe-images';
let CACHE = CACHE_PREFIX;
async function nameCache() {
  try {
    const res = await fetch('./version.json', { cache: 'no-store' });
    const data = await res.json();
    if (data && data.build) CACHE = `${CACHE_PREFIX}-${data.build}`;
  } catch {
    // offline install: keep the generic name, activate still prunes older ones
  }
  return CACHE;
}
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    nameCache()
      .then((name) => caches.open(name))
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cover and page images come through our own proxy on another origin: they are
  // the slowest thing on the page, so they are kept and served from here next time.
  if (request.destination === 'image') {
    event.respondWith(
      caches.open(IMAGES).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            fetch(request).then((response) => {
              if (response.ok) cache.put(request, response.clone());
              return response;
            }),
        ),
      ),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // The published build number is always asked for live; a cached answer would
  // make an old copy believe it is current.
  if (/(\/|\/universe\/)(version\.json|manifest\.json|latest\.json)$/.test(url.pathname)) {
    event.respondWith(fetch(new Request(request.url, { cache: 'no-store' })));
    return;
  }

  // Published data (a section file, the chapter list, a cover list, a novel) is
  // asked for live first and only falls back to the cache when the network is
  // gone. Served cache-first, a data file would keep the previous deploy's copy
  // for as long as the cache lives: a work added today would stay invisible.
  if (url.pathname.endsWith('.json')) {
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    );
    return;
  }

  if (request.mode === 'navigate') {
    // no-store: the browser's own HTTP cache must not hand back an older build
    // after a deploy. The cache below is only the offline fallback.
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-store', credentials: 'same-origin' }))
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./'))),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
