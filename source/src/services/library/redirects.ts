/**
 * Old links keep working after a merge.
 *
 * When two copies of a work are merged, the removed copy's id is written to
 * `redirects.json` next to the card that survived. A link that still points at
 * the old id lands on the surviving card instead of an empty screen.
 */
let cache: Record<string, string> | null = null;

export async function loadRedirects(): Promise<Record<string, string>> {
  if (cache) return cache;
  try {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    const res = await fetch(`${base}/redirects.json`, { cache: 'no-store' });
    cache = res.ok ? ((await res.json()) as Record<string, string>) : {};
  } catch {
    cache = {};
  }
  return cache ?? {};
}

export async function resolveRedirect(id: string): Promise<string | null> {
  const map = await loadRedirects();
  return map[id] ?? null;
}
