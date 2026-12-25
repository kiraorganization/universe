/**
 * Chapter lists that the source renders with JavaScript. They are read once,
 * kept as metadata (numbers and links only) and served from our own file, so a
 * work page can show its real list instead of the handful of chapters a static
 * feed happens to expose. No page of any chapter is stored.
 */
export interface IndexedChapters {
  title: string;
  source: string;
  slug: string;
  base: string;
  chapters: number[];
}

let cache: Record<string, IndexedChapters> | null = null;

export async function loadChapterIndex(): Promise<Record<string, IndexedChapters>> {
  if (cache) return cache;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}chapters.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!res.ok) return (cache = {});
    cache = (await res.json()) as Record<string, IndexedChapters>;
    return cache;
  } catch {
    return (cache = {});
  }
}
