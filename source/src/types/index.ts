// KIRA Universe — shared domain types.
// Every entity that can be edited by the user carries a stable id that never changes
// when the title, author or any other metadata changes.

export type Lang = 'ar' | 'en';

export type WorkType = 'manga' | 'anime' | 'novel' | 'book';
export type WorkStatus = 'ongoing' | 'completed' | 'hiatus' | 'planned';

/** Library buckets from the spec (§2F). `none` means "not in My Library". */
export type LibraryStatus =
  | 'reading'
  | 'watching'
  | 'completed'
  | 'paused'
  | 'plan_to_read'
  | 'plan_to_watch'
  | 'none';

export type MediaKind = 'page' | 'thumb' | 'cover' | 'video';
export type PageStatus = 'ok' | 'corrupt' | 'missing';

/** A crop rectangle in source-image pixels. Used by panel detection and the manual editor. */
export interface PanelRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** reading order, 0-based */
  order: number;
  /** true when a human edited or confirmed this rectangle */
  manual?: boolean;
}

export interface Work {
  id: string;
  type: WorkType;
  title: string;
  titleEn?: string;
  authorName?: string;
  authorId?: string;
  description?: string;
  status: WorkStatus;
  categoryIds: string[];
  /** 1..5 personal rating */
  rating?: number;
  libraryStatus: LibraryStatus;
  coverMediaId?: string;
  /** Artwork that lives at an address, used when no local copy exists. */
  coverUrl?: string;
  /** language of the content itself */
  contentLang?: Lang;
  isDemo?: boolean;
  /** a YouTube video the source publishes for this work (official trailer) */
  trailerId?: string;
  /** anime length, so the platform link is opened with an expectation */
  episodes?: number;
  seasonYear?: number;
  format?: string;
  /** which source this work was added from, and its id there */
  sourceId?: string;
  sourceRef?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * One video file the person brought from their own device. The bytes live in
 * media_files; this row is the episode's identity, number and progress.
 */
export interface Episode {
  id: string;
  workId: string;
  mediaId: string;
  /** Episode number parsed from the file name, when one was found. */
  number?: number;
  title: string;
  fileName: string;
  size: number;
  mime: string;
  duration?: number;
  /** Seconds watched, so a re-opened episode resumes where it stopped. */
  progress?: number;
  addedAt: number;
  updatedAt: number;
}

/** A chapter the person flagged as broken (empty bubbles, wrong pages, missing text). */
export interface ChapterReport {
  id: string;
  workId: string;
  workTitle: string;
  chapterId: string;
  chapterLabel: string;
  source: string;
  note?: string;
  createdAt: number;
  status: 'open' | 'fixed';
}

export interface Category {
  id: string;
  name: string;
  nameEn: string;
  color?: string;
}

export interface Author {
  id: string;
  name: string;
  nameEn?: string;
}

export interface Season {
  id: string;
  workId: string;
  /** 1-based season number, used for ordering only */
  number: number;
  title: string;
  createdAt: number;
}

export interface Chapter {
  id: string;
  workId: string;
  /** which season this episode belongs to; undefined for works without seasons */
  seasonId?: string;
  /** 0-based position inside the work; the reader sorts by this, never by title */
  index: number;
  title: string;
  number?: number;
  pageCount: number;
  createdAt: number;
  /** where the chapter came from */
  origin: 'import' | 'demo' | 'manual';
  /** set when Watchtower published this chapter from a source */
  sourceId?: string;
  sourceRef?: string;
}

export interface Page {
  id: string;
  chapterId: string;
  workId: string;
  /** 0-based position; never reordered silently */
  index: number;
  mediaId: string;
  thumbMediaId?: string;
  width: number;
  height: number;
  byteSize: number;
  /** sha-256 (hex) of the source bytes, used for duplicate detection */
  checksum: string;
  status: PageStatus;
  /** detected or hand-corrected panel bounds, in source pixels */
  panels?: PanelRect[];
  /** true once a human confirmed/corrected the panels for this page */
  panelsManual?: boolean;
  sourceName: string;
}

export interface MediaFile {
  id: string;
  kind: MediaKind;
  blob: Blob;
  mimeType: string;
  name: string;
  width: number;
  height: number;
  byteSize: number;
  createdAt: number;
}

export interface ReadingProgress {
  workId: string;
  chapterId: string;
  pageIndex: number;
  /** reader mode used at that position, restored when returning */
  mode?: ReaderMode;
  updatedAt: number;
}

export interface Bookmark {
  id: string;
  workId: string;
  chapterId: string;
  pageIndex: number;
  note?: string;
  createdAt: number;
}

export interface Favorite {
  workId: string;
  createdAt: number;
}

export interface Note {
  id: string;
  workId: string;
  chapterId?: string;
  text: string;
  createdAt: number;
}

export interface AppSetting {
  key: string;
  value: unknown;
}

export type ImportJobStatus = 'preview' | 'running' | 'done' | 'failed' | 'canceled';

export interface ImportJob {
  id: string;
  workId?: string;
  chapterId?: string;
  status: ImportJobStatus;
  total: number;
  imported: number;
  skipped: number;
  duplicates: number;
  missing: number;
  corrupt: number;
  messages: string[];
  createdAt: number;
  finishedAt?: number;
}

/** Source adapter contract (§8): no site logic inside the core engine. */
export interface SourceAdapter {
  id: string;
  name: string;
  /** human-readable note about what the source permits */
  licenceNote: string;
  enabled: boolean;
  fetchWorkMeta?(ref: string): Promise<{ title: string; description?: string }>;
  fetchChapterList?(ref: string): Promise<{ index: number; title: string }[]>;
}

export interface SourceItem {
  id: string;
  sourceId: string;
  workId?: string;
  externalRef: string;
  title: string;
  updatedAt: number;
}

export const READER_MODES = [
  'vertical',
  'single',
  'double',
  'dual-sequential',
  'fit-width',
  'fit-height',
  'original',
  'zoom-pan',
] as const;

export type ReaderMode = (typeof READER_MODES)[number];

export interface ReaderSettings {
  mode: ReaderMode;
  /** gap between images in vertical mode, px */
  gap: number;
  /** background of the reading surface */
  background: 'black' | 'dark' | 'paper';
  /** show the page counter overlay */
  showOverlay: boolean;
  /** dual-sequential: advance through detected panels instead of whole pages */
  dualUsePanels: boolean;
  /** dual-sequential: start with the right pane (manga/Japanese order) */
  dualRightFirst: boolean;
  /** fit modes: max width as a share of the viewport, 0.4 - 1 */
  fitScale: number;
  /** zoom-pan: initial zoom */
  zoomLevel: number;
  /** keep the toolbar hidden while reading; pull down from the top edge to show it */
  hideToolbar: boolean;
  /** automatic panel detection on import */
  autoDetectPanels: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  mode: 'vertical',
  gap: 8,
  background: 'black',
  showOverlay: true,
  dualUsePanels: false,
  dualRightFirst: false,
  fitScale: 1,
  zoomLevel: 1,
  hideToolbar: false,
  autoDetectPanels: true,
};
