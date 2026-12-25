/**
 * The server's own proxy, as a last resort.
 *
 * A page or a picture that the browser cannot fetch itself (CORS on the source,
 * a host that refuses the browser) can be fetched by our service instead. It is
 * never the first choice: a direct load is faster and keeps the cache simple. It
 * only steps in when the direct attempt has failed, and it stays quiet while the
 * endpoint is not deployed yet.
 */
const BASE = 'https://manflah-api.smartalarm-kira.workers.dev';
const TIMEOUT_MS = 15000;

/** Remembered after the first refusal, so a missing endpoint is asked once. */
let available: boolean | null = null;

export const serverProxyState = () => available;

/** A source page, read by the server. */
export async function fetchThroughServer(url: string): Promise<string> {
  if (available === false) throw new Error('server-proxy-off');
  const res = await fetch(`${BASE}/fetch?url=${encodeURIComponent(url)}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    if (res.status === 404) available = false;
    throw new Error(`server-fetch ${res.status}`);
  }
  available = true;
  return res.text();
}

/**
 * A picture, fetched by the server with the page it belongs to as its referrer.
 * A source that only serves pictures to its own pages answers here.
 */
export function imageThroughServer(url: string, referrer?: string): string {
  const ref = referrer ? `&ref=${encodeURIComponent(referrer)}` : '';
  return `${BASE}/img?url=${encodeURIComponent(url)}${ref}`;
}
