import { proxiedUrl } from './arabicChapters';

/**
 * Riwaq Manhwa (riwaqmanhwa.com) publishes plain JSON for a work and for each of
 * its chapters, so the list and the page images are read from its own API instead
 * of scraping a rendered page. Every call still goes through our own proxy: the
 * source sends no CORS header, so the browser cannot read it directly.
 */
const RQ = 'https://riwaqmanhwa.com';
const TIMEOUT_MS = 15000;

export interface RiwaqChapter {
  id: string;
  number: number;
}

export interface RiwaqWork {
  id: string;
  title: string;
  cover: string | null;
  chapters: RiwaqChapter[];
}

/** The work the owner reads here, by the id its own pages use. */
export const RIWAQ_SIMULATED_IMMORTALITY = 'm_1852d61bd3b396537efafbd17673bc1a';

const workCache = new Map<string, { at: number; work: RiwaqWork }>();
const WORK_TTL_MS = 10 * 60 * 1000;

async function loadJson<T>(path: string): Promise<T> {
  const res = await fetch(proxiedUrl(`${RQ}${path}`), {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`riwaq ${res.status}`);
  return (await res.json()) as T;
}

const absolute = (path: string) => (path.startsWith('http') ? path : `${RQ}${path.startsWith('/') ? '' : '/'}${path}`);

/** The work as the source describes it, with its chapters in source order. */
export async function riwaqWork(workId: string): Promise<RiwaqWork> {
  const cached = workCache.get(workId);
  if (cached && Date.now() - cached.at < WORK_TTL_MS) return cached.work;
  const body = await loadJson<{
    id?: string;
    title?: string;
    cover?: string | null;
    chapters?: Array<{ id?: string; number?: string | number }>;
  }>(`/api/works/${workId}`);
  const chapters = (body.chapters ?? [])
    .map((row) => ({ id: String(row.id ?? ''), number: Number(row.number) }))
    .filter((row) => row.id && Number.isFinite(row.number) && row.number > 0)
    .sort((a, b) => a.number - b.number);
  if (!chapters.length) throw new Error('no-chapters');
  const work: RiwaqWork = {
    id: body.id ?? workId,
    title: (body.title ?? '').trim(),
    cover: body.cover ? absolute(body.cover) : null,
    chapters,
  };
  workCache.set(workId, { at: Date.now(), work });
  return work;
}

/**
 * The pages of one chapter, in reading order. The chapter's own JSON carries them
 * as paths under the source, and the answer includes its neighbours, so the
 * reader can say what comes next without a second guess.
 */
export async function riwaqPages(workId: string, chapterNumber: number): Promise<string[]> {
  const work = await riwaqWork(workId);
  const chapter = work.chapters.find((row) => row.number === chapterNumber);
  if (!chapter) throw new Error('no-chapter');
  const body = await loadJson<{ images?: string[] }>(`/api/works/${workId}/chapters/${chapter.id}`);
  const images = (body.images ?? []).map(absolute).filter((url) => url.length > 0);
  if (images.length < 2) throw new Error('text-chapter');
  return images;
}
