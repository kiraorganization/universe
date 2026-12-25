import { proxiedUrl } from './arabicChapters';

/**
 * MangaTime (mangatime.org) is the Arabic source: its own public tRPC API serves
 * series, chapters and page images, all reached through our allowlisted proxy.
 * Nothing is invented here — every number, title and page comes from the source.
 */
const MT = 'https://mangatime.org';

/** The owner's pinned works, by the slug the source uses for each of them. */
export const MT_PINNED: Record<string, string> = {
  '69e218ec-93eb-4025-ae39-33d47b1160e0': 'magic-emperor',
  '8892dc05-867f-4fff-823b-47210a6746bb': 'villain-is-here',
  'c2989387-6b0e-49df-90bc-0385fefbcda5': 'murim-psychopath',
  'ca3692c0-2abe-4fba-91f4-1c76611539c6': 'the-eternal-supreme',
  'df5f8e3d-64a1-4287-8f08-4a732e9cb757': 'myst-might-mayhem',
};

const TIMEOUT_MS = 15000;

async function trpc<T>(procedure: string, input: Record<string, unknown>): Promise<T> {
  const url = `${MT}/api/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const res = await fetch(proxiedUrl(url), { headers: { accept: 'application/json' }, signal: controller.signal })
    .finally(() => clearTimeout(timer));
  if (!res.ok) throw new Error(`mangatime ${res.status}`);
  const body = (await res.json()) as { result?: { data?: { json?: T } } };
  const data = body.result?.data?.json;
  if (data === undefined) throw new Error('mangatime empty');
  return data;
}

export interface MtSeries {
  id: string;
  slug: string;
  title?: string;
  nameAr?: string;
  nameEn?: string;
  coverUrl?: string;
  type?: string;
  status?: string;
}

export interface MtChapter {
  id: string;
  number: number;
  title?: string;
  pageCount?: number;
  language?: string;
  isPremium?: boolean;
  isUnlocked?: boolean;
}

/** The source's own popular list, used to fill the shelf with real Arabic works. */
export async function mtPopular(limit = 24): Promise<MtSeries[]> {
  const data = await trpc<{ series?: MtSeries[] }>('content.getPopular', { limit });
  return (data.series ?? []).filter((row) => Boolean(row?.slug));
}

export async function mtSearch(query: string): Promise<MtSeries[]> {
  const data = await trpc<{ results?: Array<{ series?: MtSeries }> }>('content.search', { query });
  return (data.results ?? []).map((row) => row.series).filter((s): s is MtSeries => Boolean(s?.slug));
}

export async function mtSeriesBySlug(slug: string): Promise<MtSeries | null> {
  try {
    return await trpc<MtSeries>('content.getSeriesBySlug', { slug });
  } catch {
    return null;
  }
}

/** Every chapter, exactly as the source numbers them, including locked ones. */
export async function mtChapters(slug: string): Promise<MtChapter[]> {
  const series = await mtSeriesBySlug(slug);
  if (!series?.id) return [];
  const data = await trpc<{ chapters?: MtChapter[] }>('content.getChapters', {
    seriesId: series.id,
    limit: -1,
    includeUnavailable: true,
  });
  const rows = (data.chapters ?? []).filter((c) => typeof c.number === 'number');
  return rows.sort((a, b) => a.number - b.number);
}

export interface MtPages {
  pages: string[];
  language: string;
  pageCount: number;
  title?: string;
}

/** The image URLs of one chapter, without downloading them. */
export async function mtPages(slug: string, chapterNumber: number): Promise<MtPages> {
  const data = await trpc<{
    pages?: string[];
    language?: string;
    pageCount?: number;
    title?: string;
    pageDimensions?: Array<{ w?: number; h?: number }>;
  }>('content.getChapterPagesWeb', { seriesSlug: slug, chapterNumber });
  const allPages = (data.pages ?? []).filter((url) => typeof url === 'string' && url.startsWith('http'));
  // The source slips magazine adverts into chapters. An advert is a landscape
  // slice of a page width, while a real page - or a double spread - is tall.
  const dims = data.pageDimensions ?? [];
  const pages = allPages.filter((_url, index) => {
    const size = dims[index];
    if (!size || !size.w || !size.h) return true;
    return !(size.w > size.h && size.h < 1200);
  });
  // The source puts the series artwork in front of some chapters. It is the work's
  // cover, not a page of it, so it is dropped before anything is shown.
  const cover = await mtSeriesBySlug(slug).then((row) => row?.coverUrl).catch(() => undefined);
  const name = (url: string) => url.split('/').pop()?.split('?')[0] ?? url;
  const coverName = cover ? name(cover) : null;
  const real = coverName ? pages.filter((url) => name(url) !== coverName) : pages;
  const finalPages = real.length ? real : pages;
  if (!finalPages.length) throw new Error('empty-chapter');
  return {
    pages: finalPages,
    language: data.language ?? 'ar',
    pageCount: finalPages.length,
    title: data.title,
  };
}
