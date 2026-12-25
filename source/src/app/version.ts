/**
 * The build the page is running. It is stamped at build time, shown in the
 * settings screen and the footer, and compared with the published one so an old
 * copy on a phone announces itself instead of quietly staying old.
 */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

export const VERSION_URL = `${import.meta.env.BASE_URL}version.json`;

export async function publishedBuild(): Promise<string | null> {
  try {
    const res = await fetch(`${VERSION_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { build?: string };
    return body.build ?? null;
  } catch {
    return null;
  }
}
