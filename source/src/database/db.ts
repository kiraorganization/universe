import Dexie, { type Table } from 'dexie';
import type {
  DetectedUpdate,
  MonitoringLog,
  SourceRecord,
  TrackedWork,
  WatchtowerNotification,
} from '../services/watchtower/types';
import type {
  AppSetting,
  ChapterReport,
  Episode,
  Author,
  Bookmark,
  Category,
  Chapter,
  Favorite,
  ImportJob,
  MediaFile,
  Note,
  Page,
  ReadingProgress,
  Season,
  SourceItem,
  Work,
} from '../types';

export class UniverseDB extends Dexie {
  works!: Table<Work, string>;
  categories!: Table<Category, string>;
  authors!: Table<Author, string>;
  chapters!: Table<Chapter, string>;
  seasons!: Table<Season, string>;
  pages!: Table<Page, string>;
  media_files!: Table<MediaFile, string>;
  reading_progress!: Table<ReadingProgress, string>;
  bookmarks!: Table<Bookmark, string>;
  favorites!: Table<Favorite, string>;
  notes!: Table<Note, string>;
  app_settings!: Table<AppSetting, string>;
  import_jobs!: Table<ImportJob, string>;
  sources!: Table<SourceRecord, string>;
  source_items!: Table<SourceItem, string>;
  tracked_works!: Table<TrackedWork, string>;
  detected_updates!: Table<DetectedUpdate, string>;
  monitoring_logs!: Table<MonitoringLog, string>;
  notifications!: Table<WatchtowerNotification, string>;
  episodes!: Table<Episode, string>;
  chapter_reports!: Table<ChapterReport, string>;

  constructor() {
    super('kira-universe');
    this.version(1).stores({
      works: 'id, type, title, authorName, status, libraryStatus, updatedAt, createdAt, *categoryIds',
      categories: 'id, name',
      authors: 'id, name',
      chapters: 'id, workId, [workId+index], index',
      pages: 'id, chapterId, [chapterId+index], index, mediaId',
      media_files: 'id, kind, createdAt',
      reading_progress: 'workId, updatedAt',
      bookmarks: 'id, workId, chapterId, createdAt',
      favorites: 'workId, createdAt',
      notes: 'id, workId, chapterId, createdAt',
      app_settings: 'key',
      import_jobs: 'id, status, createdAt',
      sources: 'id, name',
      source_items: 'id, sourceId',
    });

    // v2 adds the Watchtower tables. They stay empty until that module ships, but the
    // schema and its dedupe indexes exist now so the module needs no migration later.
    // v3 adds seasons and lets a chapter point at one, without touching any
    // existing chapter, page or progress row.
    this.version(3).stores({
      seasons: 'id, workId, [workId+number]',
      chapters: 'id, workId, seasonId, [workId+index], index',
    });

    // v4 adds the person's own video episodes: files they imported, nothing fetched.
    this.version(4).stores({
      episodes: 'id, workId, [workId+number], addedAt',
    });

    // v5 adds the person's own reports about a broken chapter.
    this.version(5).stores({
      chapter_reports: 'id, workId, chapterId, createdAt, status',
    });

    this.version(2).stores({
      // pages gains a workId index: deleting a work must find its pages directly.
      pages: 'id, chapterId, workId, [chapterId+index], index, mediaId',
      tracked_works: 'id, workId, sourceId, status, nextCheckAt',
      detected_updates: 'id, trackedWorkId, sourceId, &dedupeKey, status, detectedAt',
      monitoring_logs: 'id, runId, trackedWorkId, level, createdAt',
      notifications: 'id, trackedWorkId, updateId, &dedupeKey, status, createdAt',
    });
  }
}

export const db = new UniverseDB();

/**
 * A schema upgrade that another open tab is holding waits forever, and every
 * query behind it waits with it — which is what a screen stuck on "loading"
 * actually is. The app listens for that instead of hanging silently.
 */
export const DB_EVENT = 'kira:db';
export type DbIssue = 'blocked' | 'versionchange' | 'failed';

function announceDb(issue: DbIssue) {
  try {
    window.dispatchEvent(new CustomEvent(DB_EVENT, { detail: issue }));
  } catch {
    /* no window (tests) */
  }
}

db.on('blocked', () => announceDb('blocked'));
db.on('versionchange', () => {
  // Another tab needs the new schema; let it through rather than blocking it.
  db.close();
  announceDb('versionchange');
});
db.on('close', () => undefined);

export function newId(prefix = ''): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return prefix ? `${prefix}_${rand}` : rand;
}

/* ----------------------------- settings helpers ---------------------------- */

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.app_settings.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.app_settings.put({ key, value });
}

/** Settings that belong to the reader live in their own row, never mixed with app settings. */
export const READER_SETTINGS_KEY = 'reader.settings';

/* ------------------------------ library helpers ---------------------------- */

export async function deleteWorkCascade(workId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.works, db.chapters, db.pages, db.media_files, db.reading_progress, db.bookmarks, db.favorites, db.notes],
    async () => {
      const chapters = await db.chapters.where('workId').equals(workId).toArray();
      const chapterIds = new Set(chapters.map((c) => c.id));
      const pages = await db.pages.where('workId').equals(workId).toArray();
      const mediaIds = pages.flatMap((p) => [p.mediaId, p.thumbMediaId]).filter(Boolean) as string[];
      const work = await db.works.get(workId);
      if (work?.coverMediaId) mediaIds.push(work.coverMediaId);
      await db.media_files.bulkDelete(mediaIds);
      await db.pages.where('workId').equals(workId).delete();
      if (chapterIds.size) await db.pages.where('chapterId').anyOf([...chapterIds]).delete();
      await db.chapters.bulkDelete([...chapterIds]);
      await db.reading_progress.delete(workId);
      await db.favorites.delete(workId);
      await db.bookmarks.where('workId').equals(workId).delete();
      await db.notes.where('workId').equals(workId).delete();
      await db.works.delete(workId);
    },
  );
}

export async function deleteChapterCascade(chapterId: string): Promise<void> {
  const pages = await db.pages.where('chapterId').equals(chapterId).toArray();
  const mediaIds = pages.flatMap((p) => [p.mediaId, p.thumbMediaId]).filter(Boolean) as string[];
  await db.transaction('rw', [db.pages, db.media_files, db.chapters, db.reading_progress], async () => {
    await db.media_files.bulkDelete(mediaIds);
    await db.pages.where('chapterId').equals(chapterId).delete();
    await db.chapters.delete(chapterId);
  });
}

export async function reindexChapters(workId: string): Promise<void> {
  const chapters = await db.chapters.where('workId').equals(workId).sortBy('index');
  await db.transaction('rw', db.chapters, async () => {
    for (let i = 0; i < chapters.length; i++) {
      if (chapters[i].index !== i) await db.chapters.update(chapters[i].id, { index: i });
    }
  });
}
