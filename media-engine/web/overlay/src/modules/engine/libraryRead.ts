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
  read_source?: ReadSource | null;
}

export interface IndexedRow {
  source?: string;
  slug?: string;
  chapters?: number[];
}

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];

let libraryCache: Map<string, LibraryRow> | null = null;
let indexCache: Record<string, IndexedRow> | null = null;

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
      const rows =
        (await fetchJson<LibraryRow[]>(`${RAW}/library/${section}.json`)) ??
        (await fetchJson<LibraryRow[]>(`${LOCAL()}/library/${section}.json`));
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        if (row?.id && !map.has(row.id)) map.set(row.id, { ...row, section });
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
    if (kind === 'fx') {
      const slug = rs?.slug ?? workId;
      return { n, href: `https://fareeqx.com/series/${encodeURIComponent(slug)}/${n}`, external: true };
    }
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
