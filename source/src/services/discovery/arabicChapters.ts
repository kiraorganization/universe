import { db, getSetting, newId, setSetting } from '../../database/db';
import { saveMedia } from '../storage/media';
import { HOSTING_BASE_URL } from '../hosting/sync';
import type { Chapter, Page, Work } from '../../types';

/**
 * Arabic chapters from MangaDex, reached through our own Worker proxy.
 * MangaDex refuses some networks directly and its image host blocks browser
 * CORS, so every call goes through the allowlisted proxy the app already owns.
 * Nothing is invented: chapter numbers, titles and pages come from the source.
 */

const PROXY = `${HOSTING_BASE_URL}/api/proxy?url=`;

/**
 * Picture hosts that the browser loads by itself.
 *
 * The proxy exists for hosts that refuse the browser or block CORS. A cover on
 * an image CDN needs neither, and sending it through the proxy only adds a hop
 * and a host the proxy may not allow — which is how covers ended up broken. The
 * picture is asked for directly and drawn by the <img> tag.
 */
const DIRECT_IMAGE_HOSTS = [
  's4.anilist.co',
  'img.anili.st',
  'covers.openlibrary.org',
  'books.google.com',
  'm.media-amazon.com',
  'i.gr-assets.com',
  'images-na.ssl-images-amazon.com',
];

const isDirectImage = (url: string) => {
  try {
    const host = new URL(url).host;
    return DIRECT_IMAGE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
};

/**
 * A cover is fetched by the media endpoint the service owns: it answers in about
 * a second, and from its cache in a fraction of that. The older proxy took ten to
 * seventeen seconds for the same picture, which is why a catalogue stayed grey.
 */
const MEDIA = 'https://manflah-api.smartalarm-kira.workers.dev/img?url=';
const proxied = (url: string) => {
  if (isDirectImage(url)) return url;
  if (/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url)) return `${MEDIA}${encodeURIComponent(url)}`;
  return `${PROXY}${encodeURIComponent(url)}`;
};

/**
 * Every source call goes through our own proxy. A 429 or a 5xx is retried a
 * couple of times with a growing wait; anything else is returned as-is so the
 * caller can say what went wrong.
 */
async function proxiedFetch(url: string, attempts = 3): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < attempts; i += 1) {
    let res: Response;
    try {
      res = await fetch(proxied(url));
    } catch (err) {
      if (i === attempts - 1) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1200 * (i + 1)));
      continue;
    }
    if (res.status !== 429 && res.status < 500) return res;
    last = res;
    if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 1200 * (i + 1)));
  }
  return last as Response;
}

/** The public URL of one page, always through our own proxy. */
export const proxiedUrl = (url: string) => proxied(url);

export interface ChapterSource {
  baseUrl: string;
  hash: string;
  files: string[];
  /** Which rendition the files belong to: `data-saver` is the lighter copy. */
  dir?: string;
}

/**
 * Where a chapter's pages live, without downloading any of them.
 *
 * MangaDex serves every page twice: the original and a lighter `data-saver`
 * copy. The reader asks for the light one, because a page opens several times
 * faster on a phone and the artwork still reads fine; a chapter whose saver copy
 * is missing falls back to the original.
 */
/**
 * The pages of one MangaDex chapter. Full quality is the default: the saver copy
 * is a smaller, visibly softer file, so it is only used when the reader asked for
 * it in the settings.
 */
export async function getChapterSource(chapterId: string, preferSaver = false): Promise<ChapterSource> {
  const res = await proxiedFetch(`https://api.mangadex.org/at-home/server/${chapterId}`);
  if (!res.ok) throw new Error(`at-home ${res.status}`);
  const body = (await res.json()) as {
    baseUrl: string;
    chapter: { hash: string; data?: string[]; dataSaver?: string[] };
  };
  const saver = preferSaver ? body.chapter?.dataSaver ?? [] : [];
  const files = saver.length ? saver : body.chapter?.data ?? [];
  if (!files.length) throw new Error('empty-chapter');
  return { baseUrl: body.baseUrl, hash: body.chapter.hash, files, dir: saver.length ? 'data-saver' : 'data' };
}

/** The languages this work is actually translated into on the source. */
export async function availableLanguages(mangaId: string): Promise<string[]> {
  const res = await proxiedFetch(`https://api.mangadex.org/manga/${mangaId}`);
  if (!res.ok) throw new Error(`mangadex ${res.status}`);
  const body = (await res.json()) as {
    data?: { attributes?: { availableTranslatedLanguages?: string[] } };
  };
  return (body.data?.attributes?.availableTranslatedLanguages ?? []).filter(Boolean);
}

export interface RemoteChapter {
  id: string;
  number?: number;
  /** What the screen shows when two chapters share a number. */
  label?: string;
  title: string;
  pages: number;
  lang: string;
}

interface FeedRow {
  id: string;
  attributes: {
    chapter?: string | null;
    title?: string | null;
    pages?: number;
    translatedLanguage?: string;
    externalUrl?: string | null;
  };
}

/**
 * A chapter that lives on the publisher's own site has no pages on MangaDex:
 * its at-home answer is empty, so it must never reach the list as a chapter the
 * reader can open.
 */
const readable = (row: FeedRow) => !row.attributes.externalUrl && (row.attributes.pages ?? 0) > 0;

/** One request per work: the answer is cached on the device and shared by every caller. */
const CHAPTER_CACHE_TTL = 6 * 60 * 60 * 1000;
const inFlight = new Map<string, Promise<RemoteChapter[]>>();
const cacheKey = (mangaId: string, lang: string, limit: number) => `chapters.${mangaId}.${lang}.${limit}`;

interface CachedList {
  at: number;
  rows: RemoteChapter[];
}

export async function listChapters(
  mangaId: string,
  lang = 'ar',
  limit = 24,
  options: { force?: boolean } = {},
): Promise<RemoteChapter[]> {
  const key = cacheKey(mangaId, lang, limit);
  if (!options.force) {
    const cached = await getSetting<CachedList | null>(key, null).catch(() => null);
    if (cached && Array.isArray(cached.rows) && Date.now() - cached.at < CHAPTER_CACHE_TTL) return cached.rows;
    const running = inFlight.get(key);
    if (running) return running;
  }
  const run = (async () => {
    const url =
      `https://api.mangadex.org/manga/${mangaId}/feed?limit=${limit}` +
      `&translatedLanguage%5B%5D=${encodeURIComponent(lang)}` +
      `&order%5Bchapter%5D=asc&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&contentRating%5B%5D=erotica`;
    const res = await proxiedFetch(url);
    if (!res.ok) throw new Error(`mangadex ${res.status}`);
    const body = (await res.json()) as { data?: FeedRow[] };
    const rows = (body.data ?? []).filter(readable).map((row) => ({
      id: row.id,
      number: Number(row.attributes.chapter) || undefined,
      title: row.attributes.title?.trim() || `فصل ${row.attributes.chapter ?? ''}`.trim(),
      pages: row.attributes.pages ?? 0,
      lang: row.attributes.translatedLanguage ?? lang,
    }));
    // A source can carry two different uploads under one chapter number. They are
    // both real, so neither is dropped; each gets a suffix so the list never shows
    // two rows that look identical.
    const byNumber = new Map<number, RemoteChapter[]>();
    for (const row of rows) {
      if (row.number === undefined) continue;
      const group = byNumber.get(row.number) ?? [];
      group.push(row);
      byNumber.set(row.number, group);
    }
    for (const [number, group] of byNumber) {
      if (group.length < 2) continue;
      group.forEach((row, index) => {
        row.label = `${number}${String.fromCharCode(97 + index)}`;
      });
    }
    // A cache write that fails must never break the list the reader is waiting for.
    await setSetting(key, { at: Date.now(), rows } satisfies CachedList).catch(() => undefined);
    return rows;
  })();
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

export interface ImportResult {
  chapterId: string;
  pages: number;
  failed: number;
}

/**
 * Downloads a chapter into local storage. The first pages land before this
 * returns, so the reader opens at once; the rest keep downloading in the
 * background and the chapter page count settles when they finish.
 */
export async function importChapter(work: Work, remote: RemoteChapter, firstBatch = 3): Promise<ImportResult> {
  const serverRes = await proxiedFetch(`https://api.mangadex.org/at-home/server/${remote.id}`);
  if (!serverRes.ok) throw new Error(`at-home ${serverRes.status}`);
  const server = (await serverRes.json()) as { baseUrl: string; chapter: { hash: string; data: string[] } };
  const files = server.chapter.data ?? [];
  if (!files.length) throw new Error('empty-chapter');

  const existing = await db.chapters.where('workId').equals(work.id).toArray();
  const chapter: Chapter = {
    id: newId('chapter'),
    workId: work.id,
    index: existing.length,
    title: remote.title,
    number: remote.number,
    pageCount: files.length,
    createdAt: Date.now(),
    origin: 'import',
    sourceId: 'mangadex',
    sourceRef: remote.id,
  };
  await db.chapters.put(chapter);

  const writePage = async (index: number): Promise<boolean> => {
    try {
      const res = await proxiedFetch(`${server.baseUrl}/data/${server.chapter.hash}/${files[index]}`);
      if (!res.ok) throw new Error(`page ${res.status}`);
      const blob = await res.blob();
      if (!blob.size) throw new Error('empty-page');
      const media = await saveMedia(blob, 'page', files[index], 0, 0);
      const page: Page = {
        id: newId('page'),
        chapterId: chapter.id,
        workId: work.id,
        index,
        mediaId: media.id,
        width: 0,
        height: 0,
        byteSize: blob.size,
        checksum: '',
        status: 'ok',
        sourceName: files[index],
      };
      await db.pages.put(page);
      return true;
    } catch {
      return false;
    }
  };

  let done = 0;
  let failed = 0;
  const head = Math.min(firstBatch, files.length);
  for (let i = 0; i < head; i += 1) {
    if (await writePage(i)) done += 1;
    else failed += 1;
  }
  await db.chapters.update(chapter.id, { pageCount: done });
  if (!done) throw new Error('no-pages');

  // The rest continues in the background; the reader is already open.
  void (async () => {
    let total = done;
    for (let i = head; i < files.length; i += 1) {
      if (await writePage(i)) total += 1;
      await db.chapters.update(chapter.id, { pageCount: total });
    }
  })();

  return { chapterId: chapter.id, pages: done, failed };
}

/**
 * Finds the MangaDex record for a work the sections know only by name.
 *
 * The match has to be a name the record itself carries: a search that returns
 * "something like it" is how the wrong work gets attached to a page.
 */
const foldTitle = (value: string) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export async function findMangaDex(title: string): Promise<string | null> {
  const wanted = foldTitle(title);
  if (!wanted) return null;
  // A search returns what looks close; the record that carries the name in one of
  // its own titles is the only one that counts. The list is wide because the exact
  // record is often not the first result, and only a record with English uploads
  // is worth attaching.
  const url =
    `https://api.mangadex.org/manga?limit=15&title=${encodeURIComponent(title)}` +
    `&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&contentRating%5B%5D=erotica`;
  const res = await proxiedFetch(url);
  if (!res.ok) return null;
  const body = (await res.json()) as {
    data?: Array<{
      id: string;
      attributes: {
        title: Record<string, string>;
        altTitles: Array<Record<string, string>>;
        availableTranslatedLanguages?: string[];
      };
    }>;
  };
  let fallback: string | null = null;
  for (const row of body.data ?? []) {
    const names = [
      ...Object.values(row.attributes.title ?? {}),
      ...(row.attributes.altTitles ?? []).flatMap((entry) => Object.values(entry)),
    ];
    if (!names.some((name) => foldTitle(name) === wanted)) continue;
    if ((row.attributes.availableTranslatedLanguages ?? []).includes('en')) return row.id;
    fallback = fallback ?? row.id;
  }
  return fallback;
}

/** The page files of one MangaDex chapter, in order, for streaming in the reader. */
export async function mangadexPages(chapterId: string): Promise<string[]> {
  const res = await proxiedFetch(`https://api.mangadex.org/at-home/server/${chapterId}`);
  if (!res.ok) throw new Error(`at-home ${res.status}`);
  const server = (await res.json()) as { baseUrl: string; chapter: { hash: string; data?: string[] } };
  const files = server.chapter?.data ?? [];
  if (!files.length) throw new Error('empty-chapter');
  return files.map((file) => `${server.baseUrl}/data/${server.chapter.hash}/${file}`);
}
