import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../database/db';
import type { Chapter, Work } from '../types';
import { STARTER_MANGA_IDS } from '../services/discovery/discover';

/**
 * The owner's pinned works always lead, in his order, and the rest follow by the
 * date they were actually added. Sorting by "last updated" alone let a work added
 * minutes later jump above them, which is not what the shelf is for.
 */
const pinnedRank = (work: Work) =>
  work.sourceRef ? STARTER_MANGA_IDS.indexOf(work.sourceRef) : -1;

export function useWorks(): Work[] | undefined {
  return useLiveQuery(async () => {
    const stored = await db.works.toArray();
    // One row per work, always. The same story can reach the shelf twice (added
    // once from the catalogue and once from a feed, or added again by a second
    // tap on "like"); the copy that carries the most progress is the one kept.
    const byKey = new Map<string, (typeof stored)[number]>();
    const fold = (value: string) =>
      String(value || '')
        .toLowerCase()
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    for (const work of stored) {
      const key = `${work.type}:${fold(work.title) || work.id}`;
      const current = byKey.get(key);
      if (!current) {
        byKey.set(key, work);
        continue;
      }
      const score = (w: (typeof stored)[number]) =>
        (w.coverMediaId ? 1 : 0) + (w.updatedAt ?? 0) / 1e13;
      if (score(work) > score(current)) byKey.set(key, work);
    }
    const works = [...byKey.values()];
    return works.sort((a, b) => {
      const rankA = pinnedRank(a);
      const rankB = pinnedRank(b);
      const pinnedA = rankA >= 0 ? rankA : Number.MAX_SAFE_INTEGER;
      const pinnedB = rankB >= 0 ? rankB : Number.MAX_SAFE_INTEGER;
      if (pinnedA !== pinnedB) return pinnedA - pinnedB;
      return (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt);
    });
  }, []);
}

export function useWork(workId?: string): Work | undefined {
  return useLiveQuery(async () => (workId ? db.works.get(workId) : undefined), [workId]);
}

export function useChapters(workId?: string): Chapter[] | undefined {
  return useLiveQuery(async () => {
    if (!workId) return [];
    const rows = await db.chapters.where('workId').equals(workId).toArray();
    return rows.sort((a, b) => a.index - b.index);
  }, [workId]);
}

export interface ProgressEntry {
  workId: string;
  chapterId: string;
  pageIndex: number;
  updatedAt: number;
}

export function useProgressMap(): Map<string, ProgressEntry> | undefined {
  return useLiveQuery(async () => {
    const rows = await db.reading_progress.toArray();
    return new Map(rows.map((r) => [r.workId, r]));
  }, []);
}

export function useFavoriteIds(): Set<string> | undefined {
  return useLiveQuery(async () => {
    const rows = await db.favorites.toArray();
    return new Set(rows.map((r) => r.workId));
  }, []);
}

export function useCategories() {
  return useLiveQuery(async () => db.categories.toArray(), []);
}

export function useLibraryCounts() {
  return useLiveQuery(async () => {
    const [works, chapters, pages] = await Promise.all([db.works.count(), db.chapters.count(), db.pages.count()]);
    return { works, chapters, pages };
  }, []);
}

export function useChapter(chapterId?: string): Chapter | undefined {
  return useLiveQuery(async () => (chapterId ? db.chapters.get(chapterId) : undefined), [chapterId]);
}
