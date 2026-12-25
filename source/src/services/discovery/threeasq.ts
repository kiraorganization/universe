import { HOSTING_BASE_URL } from '../hosting/sync';

/**
 * The Arabic source we read from (human translation). Nothing of it is copied
 * here: the reader asks the source for the chapter's pages each time, through
 * our own proxy, and shows them in place.
 */
const PROXY = `${HOSTING_BASE_URL}/api/proxy?url=`;
export const proxiedSource = (url: string) => `${PROXY}${encodeURIComponent(url)}`;

export interface ThreeAsqChapter {
  slug: string;
  work: string;
  cover: string | null;
  chapter: string;
  url: string;
  date: string | null;
}

export async function threeAsqPages(chapterUrl: string): Promise<string[]> {
  const res = await fetch(proxiedSource(chapterUrl), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('source-unreachable');
  const html = await res.text();
  const pages: string[] = [];
  const tags = html.match(/<img[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/wp-manga-chapter-img/i.test(tag)) continue;
    const raw = tag.match(/data-src="([^"]+)"/i) ?? tag.match(/src="([^"]+)"/i);
    const url = raw?.[1]?.trim();
    if (url && /^https?:\/\//i.test(url) && !pages.includes(url)) pages.push(url);
  }
  if (pages.length < 2) throw new Error('cover-only');
  return pages;
}

/** The newest chapters of the source, with the work each one belongs to. */
export interface LatestFeed {
  generatedAt: string;
  items: ThreeAsqChapter[];
  works: Record<string, { work: string; cover: string | null; chapters: { chapter: string; url: string; date: string | null }[] }>;
}

let cached: LatestFeed | null = null;

export async function loadLatestFeed(): Promise<LatestFeed> {
  if (cached) return cached;
  const res = await fetch(`${import.meta.env.BASE_URL}latest.json`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error('feed-unavailable');
  const data = (await res.json()) as LatestFeed;
  cached = data;
  return data;
}

export function latestWorkId(slug: string): string {
  return `thre3asq-${slug}`;
}
