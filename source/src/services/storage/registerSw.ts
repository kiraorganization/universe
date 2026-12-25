/** Broadcasts update progress so the shell can show a small bar. */
const announce = (state: 'checking' | 'updating' | 'done') => {
  try {
    window.dispatchEvent(new CustomEvent('kira:update', { detail: state }));
  } catch {
    /* no window (tests) */
  }
};

const CHECK_EVERY_MS = 60 * 1000;

/** Registers the offline service worker. A failure is logged locally, never shown as a broken UI. */
export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (import.meta.env.DEV) return;
  const start = () => {
    navigator.serviceWorker
      .register(new URL('sw.js', document.baseURI).href, { scope: './', updateViaCache: 'none' })
      .then((reg) => {
        const check = () => {
          announce('checking');
          void reg
            .update()
            .then(() => {
              // Nothing new to install means nothing to announce; otherwise the
              // bar would sit on the screen saying an update is on its way.
              if (!reg.installing && !reg.waiting) announce('done');
            })
            .catch(() => announce('done'));
        };
        check();
        window.setInterval(check, CHECK_EVERY_MS);
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          announce('updating');
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) announce('updating');
          });
        });
      })
      .catch((err) => console.warn('service worker registration failed', err));
  };
  // The bundle can run after the load event has already fired; registering then
  // matters, otherwise the worker never installs and no update can ever arrive.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

// A new worker taking over reloads the page once, so a deploy lands without the
// user closing the tab. IndexedDB is untouched by the worker, so nothing is lost.
// The very first install also fires this event; reloading then would throw away
// whatever the person was doing on their first visit, so it is ignored.
const controlledAtLoad =
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
if (controlledAtLoad) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    announce('done');
    window.location.reload();
  });
}

export async function swReady(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!reg?.active;
}

/**
 * The published build number, asked for live. The worker alone can be slow to
 * notice a deploy (a tab that never navigates keeps the old one), so the app
 * also asks what is published once a minute and reloads itself when the answer
 * changes. The address is kept, so the reader stays on the same chapter and page.
 */
let knownBuild: string | null = null;
let reloadingForBuild = false;
export function watchPublishedBuild(): void {
  if (typeof window === 'undefined' || import.meta.env.DEV) return;
  const url = new URL('version.json', document.baseURI).href;
  const read = async (): Promise<string | null> => {
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const body = (await res.json()) as { build?: string };
      return body.build ?? null;
    } catch {
      return null;
    }
  };
  const check = async () => {
    const build = await read();
    if (!build) return;
    if (!knownBuild) {
      knownBuild = build;
      return;
    }
    if (build === knownBuild || reloadingForBuild) return;
    reloadingForBuild = true;
    knownBuild = build;
    announce('updating');
    window.location.reload();
  };
  void check();
  window.setInterval(() => void check(), CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
}
