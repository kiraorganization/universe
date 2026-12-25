import { db, newId } from '../../database/db';
import type { Chapter, Season } from '../../types';

/**
 * Seasons group episodes inside one anime work. Chapters keep their global
 * index (the reader and progress use it), while the season holds its own order,
 * so adding a season never renumbers episodes the user already watched.
 */

export async function seasonsFor(workId: string): Promise<Season[]> {
  const rows = await db.seasons.where('workId').equals(workId).toArray();
  return rows.sort((a, b) => a.number - b.number);
}

export async function createSeason(workId: string, title: string, number?: number): Promise<Season> {
  const existing = await seasonsFor(workId);
  const last = existing.length ? existing[existing.length - 1].number : 0;
  const nextNumber = number ?? last + 1;
  const season: Season = {
    id: newId('season'),
    workId,
    number: nextNumber,
    title: title.trim() || `الموسم ${nextNumber}`,
    createdAt: Date.now(),
  };
  await db.seasons.put(season);
  return season;
}

export async function renameSeason(seasonId: string, title: string): Promise<void> {
  await db.seasons.update(seasonId, { title: title.trim() });
}

/** Deletes the season but never its episodes: they fall back to "no season". */
export async function deleteSeason(seasonId: string): Promise<void> {
  const chapters = await db.chapters.where('seasonId').equals(seasonId).toArray();
  await db.transaction('rw', [db.chapters, db.seasons], async () => {
    for (const chapter of chapters) await db.chapters.update(chapter.id, { seasonId: undefined });
    await db.seasons.delete(seasonId);
  });
}

export async function addEpisode(workId: string, seasonId: string | undefined, title: string): Promise<Chapter> {
  const chapters = await db.chapters.where('workId').equals(workId).toArray();
  const index = chapters.length ? Math.max(...chapters.map((c) => c.index)) + 1 : 0;
  const seasonChapters = seasonId ? chapters.filter((c) => c.seasonId === seasonId) : [];
  const chapter: Chapter = {
    id: newId('chapter'),
    workId,
    index,
    title: title.trim() || `الحلقة ${seasonChapters.length + 1}`,
    number: seasonChapters.length + 1,
    seasonId,
    pageCount: 0,
    createdAt: Date.now(),
    origin: 'manual',
  };
  await db.chapters.put(chapter);
  return chapter;
}

export async function moveEpisode(chapterId: string, seasonId: string | undefined): Promise<void> {
  await db.chapters.update(chapterId, { seasonId });
}

/** Groups a work's episodes by season, with unassigned episodes in their own bucket. */
export function groupBySeason(
  chapters: Chapter[],
  seasons: Season[],
): Array<{ season: Season | null; chapters: Chapter[] }> {
  const sorted = chapters.slice().sort((a, b) => a.index - b.index);
  const groups: Array<{ season: Season | null; chapters: Chapter[] }> = seasons
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((season) => ({ season, chapters: sorted.filter((c) => c.seasonId === season.id) }));
  const loose = sorted.filter((c) => !c.seasonId || !seasons.some((s) => s.id === c.seasonId));
  if (loose.length) groups.push({ season: null, chapters: loose });
  return groups.filter((group) => group.chapters.length > 0 || group.season);
}
