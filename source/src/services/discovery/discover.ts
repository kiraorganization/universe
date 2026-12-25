import { db, getSetting, newId, setSetting } from '../../database/db';
import { mtPopular } from './mangatime';
import { azoraSeriesCover } from './azora';
import { LANGUAGE_KEY } from './language';
import { saveMedia } from '../storage/media';
import { HOSTING_BASE_URL } from '../hosting/sync';
import type { Category, Work } from '../../types';

/**
 * Discovery: the app fills an empty library from real public sources, and the
 * Explore page searches the same sources. Everything fetched is stored locally,
 * so the library keeps working offline afterwards. Nothing here is invented:
 * every title, cover and description comes from the source API.
 */

const ANILIST = 'https://graphql.anilist.co';
const MANGADEX = 'https://api.mangadex.org';
const STATE_KEY = 'discovery.state';
// MangaDex refuses some networks and its image host blocks browser CORS, so both
// the API and the covers go through our own allowlisted Worker proxy.
const PROXY = `${HOSTING_BASE_URL}/api/proxy?url=`;
const proxied = (url: string) => `${PROXY}${encodeURIComponent(url)}`;
const needsProxy = (url: string) => /mangadex\.(org|network)|mangatime\.org|azorafly\.com/.test(url);
const TIMEOUT_MS = 10000;

export interface DiscoveryState {
  status: 'idle' | 'loading' | 'done' | 'error';
  at?: number;
  added?: number;
  error?: string;
  sources?: string[];
}

export interface RemoteCard {
  externalId: string;
  source: 'anilist' | 'mangadex' | 'mangatime' | 'azora' | 'jikan';
  type: 'anime' | 'manga' | 'novel';
  title: string;
  titleAlt?: string;
  /** The source's own Arabic title, when it publishes one. */
  titleAr?: string;
  author?: string;
  description?: string;
  status?: string;
  coverUrl?: string;
  url?: string;
  genres?: string[];
  /** A YouTube video the source itself publishes for this work (official trailer). */
  trailerId?: string;
  /** How long the work is, so a person knows before opening a platform. */
  episodes?: number;
  seasonYear?: number;
  format?: string;
}

const CATEGORIES: Record<string, Omit<Category, 'id'>> = {
  action: { name: 'أكشن', nameEn: 'Action', color: '#7c4dff' },
  adventure: { name: 'مغامرة', nameEn: 'Adventure', color: '#26a69a' },
  comedy: { name: 'كوميدي', nameEn: 'Comedy', color: '#ffb300' },
  drama: { name: 'دراما', nameEn: 'Drama', color: '#ef5350' },
  fantasy: { name: 'فانتازيا', nameEn: 'Fantasy', color: '#ab47bc' },
  horror: { name: 'رعب', nameEn: 'Horror', color: '#8d6e63' },
  mystery: { name: 'غموض', nameEn: 'Mystery', color: '#5c6bc0' },
  romance: { name: 'رومانسي', nameEn: 'Romance', color: '#ec407a' },
  'sci-fi': { name: 'خيال علمي', nameEn: 'Sci-Fi', color: '#29b6f6' },
  'slice of life': { name: 'شريحة من الحياة', nameEn: 'Slice of Life', color: '#66bb6a' },
  supernatural: { name: 'خارق للطبيعة', nameEn: 'Supernatural', color: '#9575cd' },
  thriller: { name: 'إثارة', nameEn: 'Thriller', color: '#ff7043' },
  sports: { name: 'رياضة', nameEn: 'Sports', color: '#42a5f5' },
};

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function cleanText(value?: string): string | undefined {
  if (!value) return undefined;
  const text = value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    // Source descriptions carry markdown links and bold markers; the page shows
    // clean prose, not raw markup and URLs.
    .replace(/\[([^\]]*)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/\(https?:\/\/[^)]+\)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\*\*/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return text ? text.slice(0, 900) : undefined;
}

interface AniListMedia {
  id: number;
  title: { romaji?: string; english?: string };
  description?: string;
  status?: string;
  genres?: string[];
  siteUrl?: string;
  coverImage?: { extraLarge?: string; large?: string };
  staff?: { nodes?: Array<{ name?: { full?: string } }> };
  trailer?: { id?: string; site?: string };
  episodes?: number | null;
  format?: string | null;
  seasonYear?: number | null;
}

const ANILIST_FIELDS =
  'id title{romaji english} description(asHtml:false) status genres siteUrl coverImage{extraLarge large} staff(perPage:1){nodes{name{full}}} trailer{id site} episodes format seasonYear';

async function anilistOnce<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  return withTimeout(async (signal) => {
    const res = await fetch(ANILIST, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal,
    });
    if (!res.ok) throw new Error(`anilist ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (body.errors?.length) throw new Error(body.errors[0].message);
    if (!body.data) throw new Error('anilist empty');
    return body.data;
  });
}

/**
 * AniList answers a shared address with a 429 often enough that a single try
 * leaves the anime shelf empty for a whole session, so every query is retried
 * with a short backoff before the caller falls back to another source.
 */
async function anilist<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await anilistOnce<T>(query, variables);
    } catch (err) {
      last = err;
      const message = err instanceof Error ? err.message : String(err);
      // Only a rate limit or a server error heals by waiting. A dead connection
      // and a bad query do not, so they go straight to the fallback source.
      if (!/^anilist (429|5\d\d)/.test(message)) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

function fromAniList(row: AniListMedia, type: 'anime' | 'manga'): RemoteCard {
  return {
    externalId: String(row.id),
    source: 'anilist',
    type,
    title: row.title.english || row.title.romaji || 'Untitled',
    titleAlt: row.title.romaji,
    author: row.staff?.nodes?.[0]?.name?.full,
    description: cleanText(row.description),
    status: row.status,
    coverUrl: row.coverImage?.extraLarge || row.coverImage?.large,
    url: row.siteUrl,
    genres: row.genres,
    trailerId: row.trailer?.site === 'youtube' ? row.trailer?.id : undefined,
    episodes: row.episodes ?? undefined,
    seasonYear: row.seasonYear ?? undefined,
    format: row.format ?? undefined,
  };
}

export async function fetchAniListPopular(type: 'anime' | 'manga', perPage = 12): Promise<RemoteCard[]> {
  const mediaType = type === 'anime' ? 'ANIME' : 'MANGA';
  const data = await anilist<{ Page: { media: AniListMedia[] } }>(
    `query($type:MediaType,$perPage:Int){Page(page:1,perPage:$perPage){media(sort:POPULARITY_DESC,type:$type,isAdult:false){${ANILIST_FIELDS}}}}`,
    { type: mediaType, perPage },
  );
  return (data.Page?.media ?? []).map((row) => fromAniList(row, type));
}

interface JikanRow {
  mal_id: number;
  title?: string;
  title_english?: string;
  synopsis?: string;
  status?: string;
  url?: string;
  genres?: Array<{ name?: string }>;
  images?: { jpg?: { large_image_url?: string; image_url?: string } };
  authors?: Array<{ name?: string }>;
}

/**
 * A second public catalogue, so one source refusing a request can never leave a
 * whole tab empty.
 */
async function fetchJikanTop(type: 'anime' | 'manga', perPage = 12): Promise<RemoteCard[]> {
  const path = type === 'anime' ? 'top/anime' : 'top/manga';
  return withTimeout(async (signal) => {
    const res = await fetch(`https://api.jikan.moe/v4/${path}?limit=${perPage}&sfw=true`, {
      signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`jikan ${res.status}`);
    const body = (await res.json()) as { data?: JikanRow[] };
    return (body.data ?? []).map<RemoteCard>((row) => ({
      externalId: `jikan:${row.mal_id}`,
      source: 'jikan',
      type,
      title: row.title_english || row.title || 'Untitled',
      titleAlt: row.title,
      author: row.authors?.[0]?.name,
      description: cleanText(row.synopsis),
      status: row.status,
      coverUrl: row.images?.jpg?.large_image_url || row.images?.jpg?.image_url,
      url: row.url,
      genres: row.genres?.map((g) => g.name ?? '').filter(Boolean),
    }));
  });
}

const shelfCacheKey = (type: 'anime' | 'manga') => `shelf.cache.${type}.v1`;

export interface ShelfResult {
  cards: RemoteCard[];
  via: 'anilist' | 'jikan' | 'cache';
}

/**
 * The shelf a whole tab depends on: AniList first, then a second catalogue, then
 * the last list this device saw. A tab is never left empty while any of those
 * can answer, and a successful list is remembered for the next open.
 */
export async function fetchShelf(type: 'anime' | 'manga', perPage = 12): Promise<ShelfResult> {
  try {
    const cards = await fetchAniListPopular(type, perPage);
    if (cards.length) {
      await setSetting(shelfCacheKey(type), cards).catch(() => undefined);
      return { cards, via: 'anilist' };
    }
  } catch {
    // Fall through to the second catalogue.
  }
  try {
    const cards = await fetchJikanTop(type, perPage);
    if (cards.length) {
      await setSetting(shelfCacheKey(type), cards).catch(() => undefined);
      return { cards, via: 'jikan' };
    }
  } catch {
    // Fall through to the remembered list.
  }
  const cached = await getSetting<RemoteCard[]>(shelfCacheKey(type), []).catch(() => [] as RemoteCard[]);
  if (cached.length) return { cards: cached.slice(0, perPage), via: 'cache' };
  return { cards: [], via: 'cache' };
}

export async function searchAniList(type: 'anime' | 'manga', text: string): Promise<RemoteCard[]> {
  const mediaType = type === 'anime' ? 'ANIME' : 'MANGA';
  const data = await anilist<{ Page: { media: AniListMedia[] } }>(
    `query($search:String,$type:MediaType){Page(page:1,perPage:18){media(search:$search,type:$type,isAdult:false,sort:SEARCH_MATCH){${ANILIST_FIELDS}}}}`,
    { search: text, type: mediaType },
  );
  return (data.Page?.media ?? []).map((row) => fromAniList(row, type));
}

interface MangaDexManga {
  id: string;
  attributes: {
    title: Record<string, string>;
    altTitles?: Array<Record<string, string>>;
    description?: Record<string, string>;
    status?: string;
    tags?: Array<{ attributes?: { name?: Record<string, string> } }>;
  };
  relationships?: Array<{ type: string; attributes?: { fileName?: string } }>;
}

async function mangadex(path: string): Promise<MangaDexManga[]> {
  return withTimeout(async (signal) => {
    const res = await fetch(proxied(`${MANGADEX}${path}`), { signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`mangadex ${res.status}`);
    const body = (await res.json()) as { data?: MangaDexManga[] };
    return body.data ?? [];
  });
}

function fromMangaDex(row: MangaDexManga): RemoteCard {
  const englishAlt = row.attributes.altTitles
    ?.map((t) => t.en)
    .find((value): value is string => Boolean(value));
  const title =
    row.attributes.title.en ||
    englishAlt ||
    row.attributes.title.ja ||
    Object.values(row.attributes.title)[0] ||
    'Untitled';
  const alt = row.attributes.altTitles?.map((t) => Object.values(t)[0]).find(Boolean);
  const arabicTitle =
    row.attributes.title.ar?.trim() ||
    row.attributes.altTitles?.map((t) => t.ar?.trim()).find((value): value is string => Boolean(value));
  const cover = row.relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName;
  const description = row.attributes.description?.en;
  return {
    externalId: row.id,
    source: 'mangadex',
    type: 'manga',
    title,
    titleAlt: alt,
    titleAr: arabicTitle,
    description: cleanText(description),
    status: row.attributes.status,
    coverUrl: cover ? (cover.startsWith('http') ? cover : `https://uploads.mangadex.org/covers/${row.id}/${cover}`) : undefined,
    url: `https://mangadex.org/title/${row.id}`,
    genres: (row.attributes.tags ?? [])
      .map((t) => t.attributes?.name?.en)
      .filter((v): v is string => Boolean(v)),
  };
}

/**
 * Works the owner named for the starting shelf, pinned by their MangaDex id so a
 * changed popularity order can never drop them. Each id was checked against the
 * source: Magic Emperor (Demonic Emperor), I Am the Fated Villain, and Psychopath
 * in Murim. Titles come from the API at load time, never from this file.
 */
/**
 * The owner's own Arabic names for the works he pinned. They lead the shelf as
 * the main title, with the source title kept underneath.
 */
export const PINNED_ARABIC: Record<string, string> = {
  '69e218ec-93eb-4025-ae39-33d47b1160e0': 'إمبراطور السحر',
  '8892dc05-867f-4fff-823b-47210a6746bb': 'أنا الشرير المقدر',
  'c2989387-6b0e-49df-90bc-0385fefbcda5': 'مختل في عالم الموريم',
  'ca3692c0-2abe-4fba-91f4-1c76611539c6': 'الإمبراطور الأبدي',
  'df5f8e3d-64a1-4287-8f08-4a732e9cb757': 'شيطان المنجل',
};

/** The English name the owner wrote for each pinned work, kept as the second line. */
export const PINNED_ENGLISH: Record<string, string> = {
  '69e218ec-93eb-4025-ae39-33d47b1160e0': 'MAGIC EMPEROR',
  '8892dc05-867f-4fff-823b-47210a6746bb': 'I Am the Fated Villain',
  'c2989387-6b0e-49df-90bc-0385fefbcda5': 'Psychopath in Murim',
  'ca3692c0-2abe-4fba-91f4-1c76611539c6': 'The Eternal Supreme',
  'df5f8e3d-64a1-4287-8f08-4a732e9cb757': 'Myst, Might, Mayhem',
};

/** Arabic novels on Azora: separate works, never merged with the comic version. */
export const AZORA_NOVELS: Array<{ slug: string; titleAr: string; titleEn: string }> = [
  { slug: 'the-steward-demonic-emperor1', titleAr: 'إمبراطور السحر — رواية', titleEn: 'The Steward Demonic Emperor' },
  { slug: 'i-am-the-fated-villain', titleAr: 'أنا الشرير المقدر — رواية', titleEn: 'I Am the Fated Villain' },
  { slug: 'a-maid-with-a-child1', titleAr: 'خادمة ومعها طفل', titleEn: 'A Maid with a Child' },
  { slug: 'a-monodrama-for-carolyn-august', titleAr: 'مونودراما لكارولين أوجست', titleEn: 'A Monodrama for Carolyn August' },
  { slug: 'about-things-that-never-happened', titleAr: 'عن أشياء لم تحدث', titleEn: 'About Things That Never Happened' },
  { slug: 'erica-when-a-friend-is-obsessed-with-me', titleAr: 'إيريكا: لما صديق يتعلّق بي', titleEn: 'Erica - When a Friend Is Obsessed With Me' },
  { slug: 'i-am-a-fake-bride-who-will-run-away-someday', titleAr: 'عروسة مزيفة هتهرب يومًا ما', titleEn: 'I am a Fake Bride Who Will Run Away Someday' },
  { slug: 'i-reincarnated-as-the-daughter-of-a-runaway-sub-heroine1', titleAr: 'تجسّدت كابنة بطلة ثانوية هاربة', titleEn: 'I Reincarnated as the Daughter of a Runaway Sub Heroine' },
  { slug: 'i-was-possessed-as-the-abandoned-mother-from-a-game-advertisement', titleAr: 'تجسّدت كالأم المهجورة من إعلان لعبة', titleEn: 'I Was Possessed as the Abandoned Mother from a Game Advertisement' },
  { slug: 'i-wasnt-planning-to-board-the-ghost-ship', titleAr: 'مكنتش ناوي أركب سفينة الأشباح', titleEn: 'I Wasn\'t Planning to Board the Ghost Ship' },
  { slug: 'if-i-dont-graduate-im-going-to-burn-the-academy-down', titleAr: 'لو ما اتخرّجتش هحرق الأكاديمية', titleEn: 'If I Don\'t Graduate, I\'m Going to Burn The Academy Down' },
];

export const STARTER_MANGA_IDS = [
  '69e218ec-93eb-4025-ae39-33d47b1160e0',
  '8892dc05-867f-4fff-823b-47210a6746bb',
  'c2989387-6b0e-49df-90bc-0385fefbcda5',
  // The Eternal Supreme — the owner sent a link; this entry's alt titles name it
  // "The Eternal Supreme" and its description names Li Yunxiao.
  'ca3692c0-2abe-4fba-91f4-1c76611539c6',
  // Myst, Might, Mayhem — identified from the owner's link; found by exact title.
  'df5f8e3d-64a1-4287-8f08-4a732e9cb757',
];

/**
 * Works that really publish Arabic chapters on MangaDex (checked through the
 * chapter feed, not guessed). They seed the shelf so Arabic is present from the
 * first screen instead of hiding behind a button.
 */
export const ARABIC_STARTER_IDS = [
  'c4b36f15-4ee5-425f-a77d-c2e7cbb970d8', // Nippon Sangoku
  'dd99a78c-ca87-4874-9fb6-0fbca7bd22ef', // Youkoso! FACT
  '1f43c858-c1a6-4dcd-8183-e017d4522949', // Sangokushi
  'b8faa8ab-cb4e-416f-829d-d2a6042ba5ac', // Ikoku Nikki
  '68112dc1-2b80-4f20-beb8-2f2a8716a430', // Dandadan
  'b6886009-e60b-44a7-abc2-a575765277ba', // D.Gray-man
];

async function fetchMangaDexById(id: string): Promise<RemoteCard | null> {
  const single = await withTimeout(async (signal) => {
    const res = await fetch(proxied(`${MANGADEX}/manga/${id}?includes%5B%5D=cover_art`), {
      signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`mangadex ${res.status}`);
    return (await res.json()) as { data?: MangaDexManga };
  });
  const row = single.data;
  if (!row || !row.attributes) return null;
  return fromMangaDex(row);
}

interface MdChapterRow {
  relationships?: Array<{ type: string; id: string }>;
}

/** Manga that really publish Arabic chapters, most chapters first. */
export async function fetchArabicChapterWorks(limit = 16): Promise<RemoteCard[]> {
  const counts = new Map<string, number>();
  for (const offset of [0, 100]) {
    const rows = await withTimeout(async (signal) => {
      const res = await fetch(
        proxied(
          `${MANGADEX}/chapter?translatedLanguage%5B%5D=ar&limit=100&offset=${offset}` +
            `&order%5BreadableAt%5D=desc&includes%5B%5D=manga&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive`,
        ),
        { signal, headers: { accept: 'application/json' } },
      );
      if (!res.ok) throw new Error(`mangadex ${res.status}`);
      return (await res.json()) as { data?: MdChapterRow[] };
    });
    for (const row of rows.data ?? []) {
      const manga = row.relationships?.find((rel) => rel.type === 'manga');
      if (manga) counts.set(manga.id, (counts.get(manga.id) ?? 0) + 1);
    }
  }
  const ids = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
    .filter((id) => !STARTER_MANGA_IDS.includes(id))
    .slice(0, limit);
  const cards: RemoteCard[] = [];
  for (const id of ids) {
    try {
      const card = await fetchMangaDexById(id);
      if (card) cards.push(card);
    } catch {
      /* skip a work that will not load */
    }
  }
  return cards;
}

export async function fetchMangaDexPopular(limit = 12): Promise<RemoteCard[]> {
  const rows = await mangadex(
    // Manhwa and manhua only: the shelf this fills is not a manga shelf, and a
    // Japanese work placed here would look like a mistranslated manhua.
    `/manga?limit=${limit}&order%5BfollowedCount%5D=desc&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&includes%5B%5D=cover_art&hasAvailableChapters=true&originalLanguage%5B%5D=ko&originalLanguage%5B%5D=zh&originalLanguage%5B%5D=zh-hk`,
  );
  return rows.map(fromMangaDex);
}

export async function searchMangaDex(text: string): Promise<RemoteCard[]> {
  const rows = await mangadex(
    `/manga?limit=18&title=${encodeURIComponent(text)}&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&includes%5B%5D=cover_art`,
  );
  return rows.map(fromMangaDex);
}

/** Downloads one cover into local storage so the library renders offline too. */
export async function saveCoverFromUrl(url?: string): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    const target = needsProxy(url) ? proxied(url) : url;
    const res = await withTimeout((signal) => fetch(target, { signal }));
    if (!res.ok) return undefined;
    const blob = await res.blob();
    if (!blob.size) return undefined;
    let width = 0;
    let height = 0;
    try {
      const bitmap = await createImageBitmap(blob);
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close?.();
    } catch {
      width = 0;
      height = 0;
    }
    const name = url.split('/').pop()?.split('?')[0] || 'cover';
    const media = await saveMedia(blob, 'cover', name, width, height);
    return media.id;
  } catch {
    return undefined;
  }
}

async function categoryIdsFor(genres?: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const genre of genres ?? []) {
    const key = genre.toLowerCase();
    const preset = CATEGORIES[key];
    if (!preset) continue;
    const id = `cat_${key.replace(/[^a-z0-9]+/g, '-')}`;
    const existing = await db.categories.get(id);
    if (!existing) await db.categories.put({ id, ...preset });
    ids.push(id);
    if (ids.length >= 3) break;
  }
  return ids;
}

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '');

/** Adds one remote work to the library. Returns the new work, or null if it was already there. */
export async function addRemoteWork(card: RemoteCard, opts: { withCover?: boolean; pin?: number } = {}): Promise<Work | null> {
  const existing = await db.works.toArray();
  const key = normalise(card.title);
  // A title is a duplicate only inside the same kind: an anime and its manga are
  // two different works the user may want on the shelf together. Both titles
  // count, so an Arabic name and an English one still meet.
  if (
    existing.some(
      (w) =>
        w.type === card.type &&
        ((w.sourceId === card.source && w.sourceRef === card.externalId) ||
          normalise(w.title) === key ||
          (w.titleEn ? normalise(w.titleEn) === key : false)),
    )
  )
    return null;
  const pinnedArabic = PINNED_ARABIC[card.externalId];
  const arabicName = pinnedArabic ?? card.titleAr;

  const now = Date.now();
  const coverMediaId = opts.withCover === false ? undefined : await saveCoverFromUrl(card.coverUrl);
  const work: Work = {
    id: newId('work'),
    type: card.type,
    // Arabic leads when the source has one (or the owner named it); the source
    // title stays on the card as the second line and is searchable too.
    title: arabicName ?? card.title,
    titleEn: arabicName
      ? (pinnedArabic ? PINNED_ENGLISH[card.externalId] : undefined) ?? card.title
      : card.titleAlt && card.titleAlt !== card.title
        ? card.titleAlt
        : undefined,
    authorName: card.author,
    description: card.description,
    status:
      card.status === 'FINISHED' || card.status === 'completed'
        ? 'completed'
        : card.status === 'HIATUS' || card.status === 'hiatus'
          ? 'hiatus'
          : card.status === 'NOT_YET_RELEASED' || card.status === 'planned'
            ? 'planned'
            : 'ongoing',
    categoryIds: await categoryIdsFor(card.genres),
    libraryStatus: card.type === 'anime' ? 'plan_to_watch' : 'plan_to_read',
    coverMediaId,
    sourceId: card.source,
    sourceRef: card.externalId,
    trailerId: card.trailerId,
    episodes: card.episodes,
    seasonYear: card.seasonYear,
    format: card.format,
    createdAt: now,
    // Pinned works carry a later timestamp so they stay at the top of the shelf.
    updatedAt: opts.pin === undefined ? now : now + 1_000_000 - opts.pin,
  };
  await db.works.put(work);
  return work;
}

export async function getDiscoveryState(): Promise<DiscoveryState> {
  const row = await db.app_settings.get(STATE_KEY);
  return ((row?.value as DiscoveryState) ?? { status: 'idle' }) as DiscoveryState;
}

async function setDiscoveryState(state: DiscoveryState): Promise<void> {
  await db.app_settings.put({ key: STATE_KEY, value: state });
}

/**
 * Fills an empty library from the sources. Anime comes from AniList; manga and
 * manhwa come from MangaDex, and if MangaDex is unreachable the manga set falls
 * back to AniList so the user still gets a real library.
 */
/**
 * The catalogue that ships inside the build. A first open paints this at once,
 * so a person never stares at an empty screen while the network is slow, and a
 * blocked or offline network still leaves a library to look at. Anything the
 * sources bring afterwards is added on top.
 */
interface SeedRow {
  type: 'manga' | 'anime' | 'novel';
  title: string;
  titleEn?: string;
  status?: string;
  sourceId?: string;
  sourceRef?: string;
  episodes?: number;
  seasonYear?: number;
  format?: string;
  trailerId?: string;
  description?: string;
  authorName?: string;
  cover?: string;
}

export async function seedLibrary(): Promise<number> {
  const existing = await db.works.count().catch(() => 0);
  if (existing > 0) return 0;
  let seed: SeedRow[];
  try {
    seed = (await import('../../data/seedCatalog.json')).default as SeedRow[];
  } catch {
    return 0;
  }
  const now = Date.now();
  const rows: Work[] = seed.map((row, index) => ({
    id: `seed_${index}`,
    type: row.type,
    title: row.title,
    titleEn: row.titleEn,
    authorName: row.authorName,
    description: row.description,
    status: (row.status as Work['status']) ?? 'ongoing',
    categoryIds: [],
    libraryStatus: row.type === 'anime' ? 'plan_to_watch' : 'plan_to_read',
    sourceId: row.sourceId,
    sourceRef: row.sourceRef,
    episodes: row.episodes,
    seasonYear: row.seasonYear,
    format: row.format,
    trailerId: row.trailerId,
    coverUrl: row.cover,
    createdAt: now - index,
    updatedAt: now - index,
  }));
  try {
    await db.works.bulkPut(rows);
    return rows.length;
  } catch {
    return 0;
  }
}

export async function bootstrapLibrary(): Promise<DiscoveryState> {
  // Local catalogue first: the screen has something to show even if every
  // source is slow or unreachable.
  const seeded = await seedLibrary().catch(() => 0);
  await setDiscoveryState({ status: 'loading', at: Date.now() });
  // The language chosen at first run decides which sources fill the library.
  const language = await getSetting<'ar' | 'en' | 'both'>(LANGUAGE_KEY, 'both').catch(() => 'both' as const);
  const wantArabic = language !== 'en';
  const wantForeign = language !== 'ar';
  const sources: string[] = [];
  const failures: string[] = [];
  // Whether at least one real source answered. The Arabic novels below are
  // listed without a network call, so they alone cannot make a fill "done".
  let networkOk = false;
  const placed: Array<{ work: Work; card: RemoteCard }> = [];
  const seen = new Set<string>();

  const place = async (card: RemoteCard, pin?: number) => {
    const key = `${card.type}:${card.externalId}`;
    if (seen.has(key)) return;
    seen.add(key);
    try {
      const work = await addRemoteWork(card, { withCover: false, pin });
      if (work) placed.push({ work, card });
    } catch (err) {
      failures.push(`add: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // 1. The owner's named shelf, pinned first and at the top.
  const starters = await Promise.all(
    STARTER_MANGA_IDS.map(async (id, index) => {
      try {
        const card = await fetchMangaDexById(id);
        return card ? { card, index } : null;
      } catch (err) {
        failures.push(`starter ${id.slice(0, 8)}: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    }),
  );
  for (const entry of starters) {
    if (!entry) continue;
    networkOk = true;
    await place(entry.card, entry.index);
  }
  // 2. Arabic novels the source publishes as text, kept as their own works and
  // labelled as novels so nobody mistakes them for the comic version.
  if (wantArabic)
  for (const novel of AZORA_NOVELS) {
    // The source publishes artwork for every series; a novel shelf of empty
    // frames is what happens when that artwork is skipped.
    const coverUrl = await azoraSeriesCover(novel.slug).catch(() => undefined);
    await place({
      externalId: novel.slug,
      source: 'azora',
      type: 'novel',
      title: novel.titleAr,
      titleAlt: novel.titleEn,
      coverUrl,
      url: `https://azorafly.com/series/${novel.slug}`,
      status: 'ongoing',
    });
  }

  // 3. Real Arabic works from the Arabic source, so the shelf is not English-only.
  if (wantArabic) try {
    const popular = await mtPopular(24);
    for (const series of popular) {
      const title = (series.nameAr || series.title || series.nameEn || '').trim();
      if (!title) continue;
      const cover = series.coverUrl
        ? series.coverUrl.startsWith('http')
          ? series.coverUrl
          : `https://mangatime.org${series.coverUrl}`
        : undefined;
      await place({
        externalId: series.slug,
        source: 'mangatime',
        type: 'manga',
        title,
        titleAlt: series.nameEn || series.title,
        coverUrl: cover,
        url: `https://mangatime.org/series/${series.slug}`,
        status: series.status,
      });
    }
    if (placed.length) {
      sources.push('mangatime');
      networkOk = true;
    }
  } catch (err) {
    failures.push(`mangatime: ${err instanceof Error ? err.message : String(err)}`);
  }

  // The shelf is usable as soon as the pinned works are there, and the works
  // render from the database by themselves. The state stays "loading" until the
  // last source has answered, so the screen can say how many works are in
  // already instead of going quiet while more are still arriving.
  if (networkOk && placed.length) {
    await setDiscoveryState({ status: 'loading', at: Date.now(), added: placed.length, sources });
  }

  // 2. Works that really carry Arabic chapters, 3. the popular shelves.
  if (wantArabic) try {
    for (const card of await fetchArabicChapterWorks(16)) await place(card);
    networkOk = true;
    sources.push('MangaDex (عربي)');
  } catch (err) {
    failures.push(`arabic: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (wantForeign) try {
    for (const card of await fetchMangaDexPopular(14)) await place(card);
    networkOk = true;
    sources.push('MangaDex');
  } catch (err) {
    failures.push(`mangadex: ${err instanceof Error ? err.message : String(err)}`);
  }
  // If the manga sources came back thin, AniList tops the manga shelf up so the
  // user never lands on a five-item library.
  const mangaPlaced = placed.filter((item) => item.card.type === 'manga').length;
  if (wantForeign && mangaPlaced < 10) {
    const shelf = await fetchShelf('manga', 12).catch(() => ({ cards: [] as RemoteCard[], via: 'cache' as const }));
    for (const card of shelf.cards) await place(card);
    if (shelf.cards.length) {
      networkOk = true;
      sources.push(shelf.via === 'anilist' ? 'AniList (مانجا)' : shelf.via === 'jikan' ? 'MyAnimeList (مانجا)' : 'المكتبة المحفوظة (مانجا)');
    } else {
      failures.push('manga: لا يوجد رد من كتالوج');
    }
  }

  if (wantForeign) {
    const shelf = await fetchShelf('anime', 12).catch(() => ({ cards: [] as RemoteCard[], via: 'cache' as const }));
    for (const card of shelf.cards) await place(card);
    if (shelf.cards.length) {
      networkOk = true;
      sources.push(shelf.via === 'anilist' ? 'AniList' : shelf.via === 'jikan' ? 'MyAnimeList' : 'المكتبة المحفوظة');
    } else {
      failures.push('anime: لا يوجد رد من كتالوج');
    }
  }

  if ((!placed.length || !networkOk) && seeded > 0) {
    // Nothing came back from a source, but the catalogue that ships with the app
    // is on screen. That is a usable library, not a failure screen.
    const state: DiscoveryState = {
      status: 'done',
      at: Date.now(),
      added: seeded,
      sources,
      error: 'offline-catalogue',
    };
    await setDiscoveryState(state);
    return state;
  }

  if (!placed.length || !networkOk) {
    // Nothing came back from a real source: the screen says so instead of
    // pretending the library is filled.
    const state: DiscoveryState = {
      status: 'error',
      at: Date.now(),
      added: placed.length,
      sources,
      error: failures.join(' · ') || 'no-results',
    };
    await setDiscoveryState(state);
    return state;
  }

  const state: DiscoveryState = { status: 'done', at: Date.now(), added: placed.length, sources };
  await setDiscoveryState(state);

  // Covers stream in afterwards, so the shelf is usable while artwork arrives.
  void (async () => {
    for (const { work, card } of placed) {
      if (!card.coverUrl) continue;
      try {
        const coverMediaId = await saveCoverFromUrl(card.coverUrl);
        if (coverMediaId) await db.works.update(work.id, { coverMediaId });
      } catch {
        // A cover that never lands leaves the placeholder in place; the shelf
        // itself is already usable and must not fail with it.
      }
    }
  })().catch(() => undefined);

  return state;
}

/**
 * Libraries filled before the Arabic names existed keep their English titles.
 * This pass renames them once: the owner's pinned names apply immediately, and a
 * source work that publishes its own Arabic title is fetched (a few per run) and
 * renamed too. The source title is kept underneath and stays searchable.
 */
/**
 * Anime added before the watch section existed carry no video. One AniList query
 * fills them in, so an older library gets the official player too.
 */
export async function ensureAnimeTrailers(): Promise<number> {
  const works = (await db.works.toArray()).filter(
    (work) => work.type === 'anime' && !work.trailerId && work.sourceId === 'anilist' && work.sourceRef,
  );
  if (!works.length) return 0;
  const ids = works
    .map((work) => Number(work.sourceRef))
    .filter((id) => Number.isFinite(id) && id > 0)
    .slice(0, 50);
  if (!ids.length) return 0;
  try {
    const data = await anilist<{
      Page: { media: Array<{ id: number; trailer?: { id?: string; site?: string }; episodes?: number | null; seasonYear?: number | null; format?: string | null }> };
    }>(
      'query($ids:[Int]){Page(page:1,perPage:50){media(id_in:$ids,type:ANIME){id trailer{id site} episodes seasonYear format}}',
      { ids },
    );
    const byId = new Map((data.Page?.media ?? []).map((row) => [String(row.id), row]));
    let filled = 0;
    for (const work of works) {
      const row = byId.get(String(work.sourceRef));
      if (!row) continue;
      const trailerId = row.trailer?.site === 'youtube' ? row.trailer?.id : undefined;
      const patch = {
        ...(trailerId ? { trailerId } : {}),
        episodes: row.episodes ?? work.episodes,
        seasonYear: row.seasonYear ?? work.seasonYear,
        format: row.format ?? work.format,
        updatedAt: Date.now(),
      };
      await db.works.update(work.id, patch).catch(() => 0);
      if (trailerId) filled += 1;
    }
    return filled;
  } catch {
    return 0;
  }
}

const NOVEL_COVERS_KEY = 'novel.covers.v1';

/**
 * A library filled before the novels had artwork keeps its empty frames. This
 * pass fetches the source's cover for each coverless novel once, and leaves
 * anything it cannot reach alone.
 */
export async function ensureNovelCovers(limit = 12): Promise<number> {
  const done = await getSetting<string[]>(NOVEL_COVERS_KEY, []).catch(() => [] as string[]);
  const works = await db.works.toArray();
  const pending = works
    .filter((work) => work.sourceId === 'azora' && work.type === 'novel' && !work.coverMediaId && !done.includes(work.id))
    .slice(0, limit);
  if (!pending.length) return 0;
  let filled = 0;
  const seen = [...done];
  for (const work of pending) {
    const slug = work.sourceRef ?? '';
    if (!slug) continue;
    const coverUrl = await azoraSeriesCover(slug).catch(() => undefined);
    if (coverUrl) {
      const coverMediaId = await saveCoverFromUrl(coverUrl).catch(() => undefined);
      if (coverMediaId) {
        await db.works.update(work.id, { coverMediaId, updatedAt: Date.now() }).catch(() => 0);
        filled += 1;
      }
    }
    seen.push(work.id);
  }
  await setSetting(NOVEL_COVERS_KEY, seen).catch(() => undefined);
  return filled;
}

export async function ensureArabicTitles(limit = 8): Promise<number> {
  const checked = await getSetting<string[]>('arabic.titles.checked.v2', []).catch(() => [] as string[]);
  const works = (await db.works.toArray()).filter(
    (w) => w.sourceId === 'mangadex' && w.sourceRef && !checked.includes(w.sourceRef),
  );
  let changed = 0;
  let fetched = 0;
  const seen = [...checked];
  for (const work of works) {
    const ref = work.sourceRef as string;
    const pinned = PINNED_ARABIC[ref];
    if (pinned) {
      const english = PINNED_ENGLISH[ref] ?? work.titleEn ?? work.title;
      if (work.title !== pinned || work.titleEn !== english) {
        await db.works.update(work.id, { title: pinned, titleEn: english }).catch(() => 0);
        changed += 1;
      }
      seen.push(ref);
      continue;
    }
    if (fetched >= limit) break;
    fetched += 1;
    try {
      const card = await fetchMangaDexById(ref);
      if (card?.titleAr && card.titleAr !== work.title) {
        await db.works.update(work.id, { title: card.titleAr, titleEn: work.title }).catch(() => 0);
        changed += 1;
      }
    } catch {
      /* an unreachable source leaves the title as it is and is retried next run */
    }
    seen.push(ref);
  }
  await setSetting('arabic.titles.checked.v2', seen).catch(() => undefined);
  return changed;
}

/**
 * Every open brings in what is new: one fresh page from each source, added only
 * when it is not already in the library. Nothing is ever removed, and the same
 * page is not fetched twice in a row, so the shelf keeps growing without a cap.
 */
const REFRESH_KEY = 'discovery.refresh';

interface RefreshState {
  at: number;
  mdOffset: number;
}

export async function refreshLibrary(minGapMs = 30 * 60 * 1000): Promise<number> {
  const state = await getSetting<RefreshState>(REFRESH_KEY, { at: 0, mdOffset: 0 }).catch(() => ({ at: 0, mdOffset: 0 }));
  if (Date.now() - state.at < minGapMs) return 0;
  const language = await getSetting<'ar' | 'en' | 'both'>(LANGUAGE_KEY, 'both').catch(() => 'both' as const);
  const wantArabic = language !== 'en';
  const wantForeign = language !== 'ar';
  let added = 0;

  // 0. The Arabic novels, so an existing library picks them up too.
  if (wantArabic) for (const novel of AZORA_NOVELS) {
    const work = await addRemoteWork({
      externalId: novel.slug,
      source: 'azora',
      type: 'novel',
      title: novel.titleAr,
      titleAlt: novel.titleEn,
      url: `https://azorafly.com/series/${novel.slug}`,
      status: 'ongoing',
    }).catch(() => null);
    if (work) added += 1;
  }

  // 1. The Arabic source: its popular list, newest first.
  if (wantArabic) try {
    const popular = await mtPopular(30);
    for (const series of popular) {
      const title = (series.nameAr || series.title || series.nameEn || '').trim();
      if (!title) continue;
      const cover = series.coverUrl
        ? series.coverUrl.startsWith('http')
          ? series.coverUrl
          : `https://mangatime.org${series.coverUrl}`
        : undefined;
      const work = await addRemoteWork({
        externalId: series.slug,
        source: 'mangatime',
        type: 'manga',
        title,
        titleAlt: series.nameEn || series.title,
        coverUrl: cover,
        url: `https://mangatime.org/series/${series.slug}`,
        status: series.status,
      });
      if (work) added += 1;
    }
  } catch {
    /* the next open tries again */
  }

  // 2. MangaDex: the next page of popular works, so the shelf keeps extending.
  if (wantForeign) try {
    const offset = state.mdOffset;
    const rows = await mangadex(
      `/manga?limit=20&offset=${offset}&order%5BfollowedCount%5D=desc&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&includes%5B%5D=cover_art&hasAvailableChapters=true`,
    );
    for (const row of rows) {
      const work = await addRemoteWork(fromMangaDex(row));
      if (work) added += 1;
    }
    state.mdOffset = offset + rows.length;
  } catch {
    /* the next open tries again */
  }

  await setSetting(REFRESH_KEY, { at: Date.now(), mdOffset: state.mdOffset } satisfies RefreshState).catch(() => undefined);
  return added;
}

export async function exploreSearch(type: 'anime' | 'manga', text: string): Promise<RemoteCard[]> {
  if (!text.trim()) return [];
  if (type === 'anime') return searchAniList('anime', text.trim());
  try {
    const rows = await searchMangaDex(text.trim());
    if (rows.length) return rows;
  } catch {
    /* fall through to AniList below */
  }
  return searchAniList('manga', text.trim());
}

let inFlight: Promise<DiscoveryState> | null = null;

/**
 * Runs the first-run fill once per session, from any screen. Home shows the
 * progress; the work itself does not depend on which page opened first.
 */
export function ensureBootstrap(): Promise<DiscoveryState> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const state = await getDiscoveryState();
    const count = await db.works.count();
    if (count > 0) return { ...state, status: 'done' as const };
    if (state.status === 'done') return state;
    return bootstrapLibrary();
  })();
  return inFlight;
}
