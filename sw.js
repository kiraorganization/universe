/* KIRA Universe service worker: the app shell works offline, nothing else is cached. */
// The cache name carries the build number, so a new deploy starts clean and the
// previous build's cache is deleted on activate instead of lingering forever.
const CACHE_PREFIX = 'kira-universe';
const IMAGES = 'kira-universe-images';
// The build this worker was published with. The publish step rewrites it, so the
// file's own bytes change on every deploy: a browser only installs a new worker
// when this file differs, and a worker that never re-installs never rotates its
// cache or prunes the previous build's.
const BUILD = '20261226151319';
let CACHE = `${CACHE_PREFIX}-${BUILD}`;
async function nameCache() {
  try {
    const res = await fetch('./version.json', { cache: 'no-store' });
    const data = await res.json();
    if (data && data.build) CACHE = `${CACHE_PREFIX}-${data.build}`;
  } catch {
    // offline install: keep the name this worker was built with
  }
  return CACHE;
}

/**
 * Drop every cache that is not the one the live build answers with.
 *
 * The previous build's cache is what made a reader see yesterday's site: the
 * shell was cached under a name that no longer matched, and nothing removed it.
 */
async function prune() {
  const current = await nameCache();
  const keys = await caches.keys();
  await Promise.all(
    keys.filter((key) => key !== current && key !== IMAGES && key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key)),
  );
  return current;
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
    prune()
      .then(() => self.clients.claim())
      .then(() => self.clients.claim()),
  );
});

// A page that asks the worker to check for a new build gets an answer it can act
// on: the live build id, and every stale cache already gone.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'prune-caches') return;
  event.waitUntil(
    prune().then((current) => {
      if (event.source) event.source.postMessage({ type: 'pruned', build: current });
    }),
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
    // Every navigation is a chance to notice a new build and clear the old one.
    event.waitUntil(prune().catch(() => undefined));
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
