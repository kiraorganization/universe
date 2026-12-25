/**
 * Where a chapter is read from, taken from the library the site already
 * publishes.
 *
 * The site never stores chapter pictures: a work names its reading source
 * (`read_source`: source kind + slug), and the reader asks the source for the
 * pages when the chapter is opened, through the same proxy the site uses. This
 * module reads that same data and builds the same address the site's own work
 * page builds, so the engine opens the same chapters the site does instead of
 * pulling from the sources on its own.
 */
const RAW = 'https://raw.githubusercontent.com/kiraorganization/universe/main';
const LOCAL = () => `${(import.meta.env.BASE_URL || '/').replace(/\/+$/, '')}`;

export interface ReadSource {
  kind?: string | null;
  slug?: string | null;
  base?: string | null;
  chapters?: number[] | null;
  unavailable?: number[] | null;
  chapterIds?: Record<string, string> | null;
}

export interface LibraryRow {
  id: string;
  section: string;
  chapters?: number | null;
  status?: string | null;
  read_status?: string | null;
  read_source?: ReadSource | null;
}

export interface IndexedRow {
  source?: string;
  slug?: string;
  chapters?: number[];
  /** Page lists we already hold for this work, keyed by chapter number. */
  pages?: Record<string, string[]>;
}

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];

let libraryCache: Map<string, LibraryRow> | null = null;
let indexCache: Record<string, IndexedRow> | null = null;
/** Works the library marks hidden: a dead source, or pulled by hand. */
const hidden = new Set<string>();

/** A work the library hides is not shown anywhere, in any section, and not offered to read. */
export const isHidden = (id: string): boolean => hidden.has(id);

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Every section's rows, keyed by work id. The live library wins; our own copy is the fallback. */
export async function loadLibrary(): Promise<Map<string, LibraryRow>> {
  if (libraryCache) return libraryCache;
  const map = new Map<string, LibraryRow>();
  await Promise.all(
    SECTIONS.map(async (section) => {
      // Both copies are read, not one or the other: the published file can be
      // served from a cache that predates a work being hidden, and a work is
      // hidden when either copy says so.
      const [live, own] = await Promise.all([
        fetchJson<LibraryRow[]>(`${RAW}/library/${section}.json`),
        fetchJson<LibraryRow[]>(`${LOCAL()}/library/${section}.json`),
      ]);
      for (const rows of [live, own]) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row?.id) continue;
          const status = String(row.status ?? '').toLowerCase();
          const read = String(row.read_status ?? '').toLowerCase();
          if (status === 'hidden' || read === 'unavailable') {
            hidden.add(row.id);
            map.delete(row.id);
            continue;
          }
          if (!map.has(row.id) && !hidden.has(row.id)) map.set(row.id, { ...row, section });
        }
      }
    }),
  );
  libraryCache = map;
  return map;
}

/** The published chapter index: works whose source is known even without a read_source. */
export async function loadIndex(): Promise<Record<string, IndexedRow>> {
  if (indexCache) return indexCache;
  indexCache =
    (await fetchJson<Record<string, IndexedRow>>(`${RAW}/chapters.json`)) ??
    (await fetchJson<Record<string, IndexedRow>>(`${LOCAL()}/chapters.json`)) ??
    {};
  return indexCache;
}

export interface ChapterTarget {
  n: number;
  /** Where the chapter opens, or null when nothing can serve it. */
  href: string | null;
  external: boolean;
  reason?: string;
}

const streamHref = (workId: string, src: string, slug: string, n: number) =>
  `/manga/${encodeURIComponent(workId)}/stream/${n}?${new URLSearchParams({ src, slug, n: String(n) }).toString()}`;

/**
 * The chapter list of one work and where each chapter opens.
 *
 * The list is the union of what the record declares and what the index holds,
 * the same way the site's work page builds it; a chapter the source marks
 * unavailable stays in the list and is shown closed rather than removed.
 */
export async function chapterTargets(workId: string, fallbackCount: number | null): Promise<ChapterTarget[]> {
  const [library, index] = await Promise.all([loadLibrary(), loadIndex()]);
  const row = library.get(workId);
  // Hidden twice over: by the set built while reading the sections, and by the
  // row itself, in case the work was read before that set was complete.
  const rowStatus = String(row?.status ?? '').toLowerCase();
  const rowRead = String(row?.read_status ?? '').toLowerCase();
  if (hidden.has(workId) || rowStatus === 'hidden' || rowRead === 'unavailable') return [];
  const rs = row?.read_source ?? null;
  const indexed = index[workId] ?? null;

  const declared = rs?.chapters?.length
    ? rs.chapters
    : row?.chapters && row.chapters > 0
      ? Array.from({ length: Math.floor(row.chapters) }, (_, i) => i + 1)
      : fallbackCount && fallbackCount > 0
        ? Array.from({ length: Math.floor(fallbackCount) }, (_, i) => i + 1)
        : indexed?.chapters ?? [];
  const numbers = [...new Set([...declared, ...(rs?.unavailable ?? []), ...(indexed?.chapters ?? [])])]
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  const unavailable = new Set(rs?.unavailable ?? []);

  return numbers.map((n) => {
    if (unavailable.has(n)) return { n, href: null, external: false, reason: 'المصدر نفسه معلّم الفصل ده غير متاح' };
    const kind = rs?.kind ?? null;
    // Pages we already hold are read here, from our own list: a chapter that
    // exists in the published index is never sent off to the source.
    if ((indexed?.pages?.[String(n)] ?? []).length >= 2) {
      return { n, href: streamHref(workId, 'st', workId, n), external: false };
    }
    // fareeqx carries no reader of its own here: its chapters come from the same
    // stored page lists, so it reads exactly like a stored chapter.
    if (kind === 'fx') return { n, href: streamHref(workId, 'st', workId, n), external: false };
    if (kind === 'novel') return { n, href: `/novels/${encodeURIComponent(workId)}/read/${n}`, external: false };
    if (kind === 'md') {
      const chapterId = rs?.chapterIds?.[String(n)] ?? String(n);
      return {
        n,
        href: `/manga/${encodeURIComponent(workId)}/stream/${encodeURIComponent(chapterId)}?${new URLSearchParams({ src: 'md', slug: chapterId, n: String(n) }).toString()}`,
        external: false,
      };
    }
    if (kind === 'static') return { n, href: streamHref(workId, 'st', workId, n), external: false };
    if (kind && kind !== 'st' && kind !== 'none') {
      return { n, href: streamHref(workId, kind, rs?.slug ?? workId, n), external: false };
    }
    if (indexed?.source) return { n, href: streamHref(workId, indexed.source, indexed.slug ?? workId, n), external: false };
    return { n, href: null, external: false, reason: 'مفيش مصدر قراءة مسجّل للعمل ده' };
  });
}

/**
 * The engine's works that can actually be read.
 *
 * A work is readable when the library gives it a reading source (`read_source`)
 * or the published index knows one for it. The engine has no such filter of its
 * own, so its works are read page by page once and kept for the visit.
 */
export async function readableIds(): Promise<Set<string>> {
  const [library, index] = await Promise.all([loadLibrary(), loadIndex()]);
  const ids = new Set<string>();
  for (const [id, row] of library) {
    const kind = row.read_source?.kind ?? null;
    if (kind && kind !== 'none') ids.add(id);
  }
  for (const id of Object.keys(index)) {
    if (index[id]?.source) ids.add(id);
  }
  return ids;
}
