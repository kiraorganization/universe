import { proxiedUrl } from './arabicChapters';

/**
 * Manga Arabi (mangarabi.com) renders its work page on the server, so the whole
 * chapter list is readable from there. Its reader pages hand out signed image
 * links that carry a short-lived token, which means a chapter has to be asked for
 * again before its pages can be shown; the token is never reused from a stale
 * list.
 */
const MR = 'https://mangarabi.com';
const TIMEOUT_MS = 15000;

export interface MangarabiChapter {
  number: number;
  title: string;
}

/** The work the owner reads here, by the slug its own pages use. */
export const MANGARABI_GREATEST_ESTATE = 'the-greatest-estate-designer';

async function loadText(path: string): Promise<string> {
  const res = await fetch(proxiedUrl(`${MR}${path}`), {
    headers: { accept: 'text/html' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`mangarabi ${res.status}`);
  return await res.text();
}

const numbersIn = (html: string, slug: string) => {
  const found = new Set<number>();
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const match of html.matchAll(new RegExp(`/read/${escaped}/chapter-(\\d+(?:\\.\\d+)?)`, 'g'))) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > 0) found.add(value);
  }
  return found;
};

/**
 * Every chapter the source lists. The work page draws its list in pages of a
 * hundred, so the next page is followed while it still adds numbers; the count
 * the page states in its own heading is used to know when the list is complete.
 */
export async function mangarabiChapters(slug: string): Promise<MangarabiChapter[]> {
  const first = await loadText(`/manga/${slug}`);
  const numbers = numbersIn(first, slug);
  const stated = Number((first.match(/الفصول\s*\(?\s*(\d{1,5})\s*\)?/u) ?? [])[1] ?? 0);
  for (let page = 2; page <= 20; page += 1) {
    if (stated && numbers.size >= stated) break;
    let html: string;
    try {
      html = await loadText(`/manga/${slug}?page=${page}`);
    } catch {
      break;
    }
    const before = numbers.size;
    for (const value of numbersIn(html, slug)) numbers.add(value);
    if (numbers.size === before) break;
  }
  if (!numbers.size) throw new Error('no-chapters');
  return [...numbers]
    .sort((a, b) => a - b)
    .map((number) => ({ number, title: `الفصل ${number}` }));
}

/**
 * The pages of one chapter. The signed links live in the reader page itself, so
 * the page is fetched and its images are read in order; a chapter that answers
 * with no images is reported as unavailable rather than shown as an empty reader.
 */
export async function mangarabiPages(slug: string, chapter: number): Promise<string[]> {
  const html = await loadText(`/read/${slug}/chapter-${chapter}`);
  const pages: string[] = [];
  const seen = new Set<string>();
  const pattern = /https:\/\/reader-cdn\.mangarabi\.com\/reader\/[^"'\\\s)]+/g;
  for (const hit of html.match(pattern) ?? []) {
    const url = hit.replace(/\\\//g, '/').replace(/&amp;/g, '&');
    const key = url.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    pages.push(url);
  }
  if (pages.length < 2) throw new Error('text-chapter');
  return pages;
}
