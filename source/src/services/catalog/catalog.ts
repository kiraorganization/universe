/**
 * The bulk catalogue: every work the sources know about, published as shards next
 * to the app. Nothing here is downloaded up front - one shard at a time is what
 * keeps a phone with 20,000 works opening as fast as one with twenty.
 */
import { proxiedUrl } from '../discovery/arabicChapters';

const BASE = import.meta.env.BASE_URL;

export type CatalogOrigin = 'manhwa' | 'manhua' | 'manga' | 'unknown';

export interface CatalogWork {
  id: string;
  title: string;
  titleAr: string | null;
  origin: CatalogOrigin;
  lang: string | null;
  year: number | null;
  status: string | null;
  cover: string;
  langs: string[];
  followed?: number | null;
  pinned?: boolean;
  /** Every name the sources know this work by, so one work is found by any of them. */
  aliases?: string[] | null;
  /** The readable source this work is opened from, when one is mapped. */
  readSource?: { kind: string; slug: string; chapter?: number } | null;
}

export interface CatalogManifest {
  count: number;
  listed?: number;
  pinnedCount?: number;
  shardSize: number;
  filter?: { minFollowed: number; before: number; after: number; dropped: Record<string, number> };
  origins: Partial<Record<CatalogOrigin, number>>;
  shards: Array<{ file: string; count: number; from: number; origins: Partial<Record<CatalogOrigin, number>> }>;
}

let manifestCache: CatalogManifest | null = null;
const shardCache = new Map<number, CatalogWork[]>();

export async function loadManifest(): Promise<CatalogManifest | null> {
  if (manifestCache) return manifestCache;
  try {
    const res = await fetch(`${BASE}manifest.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    manifestCache = (await res.json()) as CatalogManifest;
    return manifestCache;
  } catch {
    return null;
  }
}

let pinnedCache: CatalogWork[] | null = null;

/** The works the person asked to see first, in their order. */
export async function loadPinned(): Promise<CatalogWork[]> {
  if (pinnedCache) return pinnedCache;
  try {
    const res = await fetch(`${BASE}pinned.json`, { cache: 'no-store' });
    if (!res.ok) return [];
    pinnedCache = (await res.json()) as CatalogWork[];
    return pinnedCache;
  } catch {
    return [];
  }
}

export async function loadShard(index: number): Promise<CatalogWork[]> {
  const cached = shardCache.get(index);
  if (cached) return cached;
  const manifest = await loadManifest();
  const entry = manifest?.shards[index];
  if (!entry) return [];
  try {
    const res = await fetch(`${BASE}${entry.file}`, { cache: 'force-cache' });
    if (!res.ok) return [];
    const rows = (await res.json()) as CatalogWork[];
    shardCache.set(index, rows);
    return rows;
  } catch {
    return [];
  }
}

/**
 * The artwork URL the source itself publishes, at shelf size. It is loaded straight
 * from the source's image host: a catalogue of 20,000 covers must never queue
 * through one proxy, and the host serves these images directly.
 */
export function catalogCover(work: CatalogWork): string | null {
  if (!work.cover) return null;
  // MangaDex's cover host refuses a request that does not ask for an image, and it
  // answers slowly through a plain proxy. The media endpoint asks correctly and
  // keeps the copy, so a catalogue paints instead of showing letters.
  const raw = `https://uploads.mangadex.org/covers/${work.id}/${work.cover}.256.jpg`;
  return `https://manflah-api.smartalarm-kira.workers.dev/img?url=${encodeURIComponent(raw)}`;
}
/**
 * Puts a catalogue work on the person's own shelf. The catalogue is a listing; a
 * work becomes theirs only when they ask for it, and then it is a normal work the
 * reader already knows how to open.
 */
export async function addCatalogWorkToLibrary(work: CatalogWork): Promise<string | null> {
  const { db, newId } = await import('../../database/db');
  const { saveCoverFromUrl } = await import('../discovery/discover');
  const id = newId('work');
  const coverUrl = work.cover
    ? `https://uploads.mangadex.org/covers/${work.id}/${work.cover}.512.jpg`
    : null;
  const coverMediaId = coverUrl ? await saveCoverFromUrl(coverUrl).catch(() => undefined) : undefined;
  const now = Date.now();
  await db.works.put({
    id,
    type: 'manga',
    title: work.titleAr || work.title,
    titleEn: work.title,
    status: work.status === 'completed' ? 'completed' : work.status === 'hiatus' ? 'hiatus' : 'ongoing',
    categoryIds: [],
    libraryStatus: 'plan_to_read',
    coverMediaId,
    sourceId: 'mangadex',
    sourceRef: work.id,
    createdAt: now,
    updatedAt: now,
  } as never);
  return id;
}

let allWorksCache: CatalogWork[] | null = null;

/** Every work in the catalogue, read once and kept for this visit. */
export async function loadAllWorks(): Promise<CatalogWork[]> {
  if (allWorksCache) return allWorksCache;
  const manifest = await loadManifest();
  if (!manifest) return (allWorksCache = []);
  const out: CatalogWork[] = [];
  for (let index = 0; index < manifest.shards.length; index += 1) {
    try {
      out.push(...(await loadShard(index)));
    } catch {
      /* one missing shard must not empty the whole catalogue */
    }
  }
  try {
    out.unshift(...(await loadPinned()));
  } catch {
    /* the pinned strip is a bonus, not the list */
  }
  allWorksCache = out;
  return out;
}

/**
 * Works added from the catalogue can end up without stored artwork when the cover
 * download failed at that moment. The pinned works carry their cover name, so a
 * missing one is fetched again and saved instead of staying a blank frame.
 */
export async function repairLibraryCovers(limit = 12): Promise<number> {
  const { db } = await import('../../database/db');
  const { saveCoverFromUrl } = await import('../discovery/discover');
  const pinned = await loadPinned().catch(() => []);
  const byId = new Map(pinned.map((p) => [p.id, p]));
  const works = await db.works.toArray();
  const missing = works
    .filter((w) => !w.coverMediaId && w.sourceRef && byId.has(w.sourceRef))
    .slice(0, limit);
  let fixed = 0;
  for (const work of missing) {
    const pin = byId.get(work.sourceRef as string);
    if (!pin?.cover) continue;
    const id = await saveCoverFromUrl(`https://uploads.mangadex.org/covers/${pin.id}/${pin.cover}.512.jpg`).catch(() => undefined);
    if (id) {
      await db.works.update(work.id, { coverMediaId: id });
      fixed += 1;
    }
  }
  return fixed;
}

/**
 * Works the curated sections already show. They are counted once, on the section
 * side, so a number that claims more works than the screen can print is wrong.
 */
let overlapCount: number | null = null;

export async function loadOverlapCount(): Promise<number> {
  if (overlapCount !== null) return overlapCount;
  try {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    const res = await fetch(`${base}/catalog/overlap.json`, { cache: 'no-store' });
    const body = res.ok ? ((await res.json()) as { count?: number }) : null;
    overlapCount = typeof body?.count === 'number' ? body.count : 0;
  } catch {
    overlapCount = 0;
  }
  return overlapCount;
}
