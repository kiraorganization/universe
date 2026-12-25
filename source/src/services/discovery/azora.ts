import { proxiedUrl } from './arabicChapters';

/**
 * Azora Manga (azorafly.com) is a human-translated Arabic source. Its pages are
 * server-rendered: the series page lists every chapter link and a chapter page
 * carries its page images in the HTML, so both are read through our own proxy
 * without any scripting on their side.
 */
const AZ = 'https://azorafly.com';
const AZ_API = 'https://api.azorafly.com';

/** The owner's pinned works, by the slug Azora uses for each. */
export const AZ_PINNED: Record<string, string> = {
  'df5f8e3d-64a1-4287-8f08-4a732e9cb757': 'myst-might-mayhem',
  'c2989387-6b0e-49df-90bc-0385fefbcda5': 'murim-psychopath',
  '8892dc05-867f-4fff-823b-47210a6746bb': 'i-am-the-fated-villain',
};

const TIMEOUT_MS = 15000;

/** Every source call is bounded: a request that never answers must not hang a screen. */
async function loadText(path: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(proxiedUrl(`${AZ}${path}`), { headers: { accept: 'text/html' }, signal: controller.signal });
    if (!res.ok) throw new Error(`azora ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function load(path: string): Promise<Document> {
  return new DOMParser().parseFromString(await loadText(path), 'text/html');
}

export interface AzoraChapter {
  number: number;
  title: string;
  pages: number;
}

/** Every chapter the source lists, in source numbering, ascending. */
/** The source's own id for a series, which its chapter API is keyed by. */
function postIdFrom(html: string, slug: string): number | undefined {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match =
    html.match(new RegExp(`post:(?:\\$R\\[\\d+\\]=)?\\{id:(\\d+),slug:"${escaped}"`)) ??
    html.match(new RegExp(`"postId":(\\d+)[^}]{0,200}"slug":"${escaped}"`));
  return match ? Number(match[1]) : undefined;
}

export async function azoraChapters(slug: string): Promise<AzoraChapter[]> {
  // The page ships its whole chapter list inside the framework payload, while the
  // rendered links only cover the first screen. The source also answers a plain
  // JSON question for the same list, which is the complete one, so it is asked
  // first and the payload is the fallback when that answer is unavailable.
  const html = await loadText(`/series/${slug}`);
  const postId = postIdFrom(html, slug);
  if (postId) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const res = await fetch(proxiedUrl(`${AZ_API}/api/chapters?postId=${postId}`), {
        headers: { accept: 'application/json' },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const body = (await res.json()) as { post?: { chapters?: Array<{ number?: number; title?: string }> } };
        const rows = (body.post?.chapters ?? [])
          .map((row) => ({ number: Number(row.number), title: (row.title ?? '').trim() }))
          .filter((row) => Number.isFinite(row.number) && row.number > 0);
        if (rows.length) {
          const seen = new Set<number>();
          return rows
            .filter((row) => (seen.has(row.number) ? false : seen.add(row.number)))
            .sort((a, b) => a.number - b.number)
            .map((row) => ({ number: row.number, title: row.title || `الفصل ${row.number}`, pages: 0 }));
        }
      }
    } catch {
      /* the JSON answer failed; the page payload below still carries the list */
    }
  }
  const numbers = new Set<number>();
  for (const match of html.matchAll(new RegExp(`slug:"chapter-(\\d+(?:\\.\\d+)?)"`, 'g'))) {
    numbers.add(Number(match[1]));
  }
  for (const match of html.matchAll(new RegExp(`/series/${slug}/chapter-(\\d+(?:\\.\\d+)?)`, 'g'))) {
    numbers.add(Number(match[1]));
  }
  if (!numbers.size) throw new Error('no-chapters');
  return [...numbers]
    .sort((a, b) => a - b)
    .map((number) => ({ number, title: `الفصل ${number}`, pages: 0 }));
}

/** Where the chapter itself lives, for a source that only serves pages to its own reader. */
export function azoraChapterUrl(slug: string, chapter: number): string {
  return `${AZ}/series/${slug}/chapter-${chapter}`;
}

/** The page images of one chapter, in reading order. */
/**
 * The artwork the source itself shows for a series. The series page carries it as
 * its social image, so a novel that has no cover anywhere else still gets the
 * publisher's own artwork instead of an empty frame.
 */
export async function azoraSeriesCover(slug: string): Promise<string | undefined> {
  try {
    const html = await loadText(`/series/${slug}`);
    // The page preloads the portrait artwork the shelf needs; the social image is
    // a wide banner, so it is only the fallback when no portrait exists.
    const portrait = html.match(/rel=["']preload["'][^>]*as=["']image["'][^>]*href=["']([^"']*storage\.azorafly\.com[^"']+)["']/i);
    const match =
      (portrait ? [portrait[1], portrait[1]] : null) ||
      html.match(/property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
      html.match(/content=["']([^"']+)["']\s+property=["']og:image["']/i);
    const url = match?.[1];
    if (!url) return undefined;
    return url.startsWith('http') ? url : `${AZ}${url.startsWith('/') ? '' : '/'}${url}`;
  } catch {
    return undefined;
  }
}

export async function azoraPages(slug: string, chapter: number): Promise<string[]> {
  const doc = await load(`/series/${slug}/chapter-${chapter}`);
  // A novel's chapter page is text; the only image on it is the series artwork.
  // Counting that artwork as "page 1/1" is how a reader ends up showing a cover
  // and nothing else, so covers are excluded before anything is returned.
  const cover = await azoraSeriesCover(slug).catch(() => undefined);
  const coverName = cover?.split('/').pop();
  const found = new Set<string>();
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') ?? img.getAttribute('data-src') ?? '';
    if (!src.startsWith('http')) return;
    // A chapter's pages live under the source's storage; only its cover and its
    // featured images are excluded, not everything outside /upload/series/.
    if (!/storage\.azorafly\.com|\/upload\//.test(src)) return;
    // The source serves the same page through an image optimiser that our proxy
    // does not carry; the file itself is on the source's own storage.
    const clean = src.includes('storage.azorafly.com/')
      ? `https://storage.azorafly.com/${src.split('storage.azorafly.com/')[1].split('?')[0]}`
      : src;
    if (/\/upload\/series\/featured\//.test(src)) return;
    if (cover && (src === cover || (coverName && src.includes(coverName)))) return;
    if (!/page[-_]?\d|_0\d|\.(jpg|jpeg|png|webp)(\?|$)/i.test(src)) return;
    found.add(clean);
  });
  const pages = [...found];
  if (pages.length < 2) throw new Error('text-chapter');
  return pages;
}
