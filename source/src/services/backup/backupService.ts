import { db } from '../../database/db';
import { blobToArrayBuffer, sha256Hex } from '../storage/media';
import type { MediaFile } from '../../types';

/**
 * KIRA Backup Center.
 * A backup is a JSON document with a checksum over its payload, so a damaged or
 * hand-edited file is refused instead of silently corrupting the library.
 * Sync is a different function; a backup is a point-in-time copy (§13).
 */

export const BACKUP_FORMAT = 'kira-universe-backup';
export const BACKUP_VERSION = 1;

interface SerializedMedia extends Omit<MediaFile, 'blob'> {
  blobBase64?: string;
}

export interface BackupPayload {
  works: unknown[];
  categories: unknown[];
  authors: unknown[];
  chapters: unknown[];
  pages: unknown[];
  reading_progress: unknown[];
  bookmarks: unknown[];
  favorites: unknown[];
  notes: unknown[];
  app_settings: unknown[];
  media_files: SerializedMedia[];
}

export interface BackupFile {
  format: string;
  version: number;
  createdAt: number;
  checksum: string;
  payload: BackupPayload;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(b64: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes]);
}

async function checksumOf(payload: BackupPayload): Promise<string> {
  return sha256Hex(new Blob([JSON.stringify(payload)]));
}

export async function createBackup(
  includeImages: boolean,
): Promise<{ blob: Blob; filename: string; counts: Record<string, number> }> {
  const [works, categories, authors, chapters, pages, reading_progress, bookmarks, favorites, notes, app_settings, media] =
    await Promise.all([
      db.works.toArray(),
      db.categories.toArray(),
      db.authors.toArray(),
      db.chapters.toArray(),
      db.pages.toArray(),
      db.reading_progress.toArray(),
      db.bookmarks.toArray(),
      db.favorites.toArray(),
      db.notes.toArray(),
      db.app_settings.toArray(),
      db.media_files.toArray(),
    ]);

  const media_files: SerializedMedia[] = [];
  for (const m of media) {
    const { blob, ...rest } = m;
    if (includeImages) {
      media_files.push({ ...rest, blobBase64: toBase64(await blobToArrayBuffer(blob)) });
    } else {
      media_files.push(rest);
    }
  }

  const payload: BackupPayload = {
    works,
    categories,
    authors,
    chapters,
    pages,
    reading_progress,
    bookmarks,
    favorites,
    notes,
    app_settings,
    media_files,
  };
  const file: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: Date.now(),
    checksum: await checksumOf(payload),
    payload,
  };
  const text = JSON.stringify(file);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return {
    blob: new Blob([text], { type: 'application/json' }),
    filename: `kira-universe-backup-${stamp}.json`,
    counts: {
      works: works.length,
      chapters: chapters.length,
      pages: pages.length,
      images: media_files.filter((m) => m.blobBase64).length,
    },
  };
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  summary?: { works: number; chapters: number; pages: number; images: number; createdAt: number };
  data?: BackupFile;
}

export async function validateBackup(text: string): Promise<ValidationResult> {
  let parsed: BackupFile;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (parsed?.format !== BACKUP_FORMAT) return { ok: false, reason: 'format' };
  if (parsed.version !== BACKUP_VERSION) return { ok: false, reason: 'version' };
  if (!parsed.payload || typeof parsed.payload !== 'object') return { ok: false, reason: 'payload' };
  const checksum = await checksumOf(parsed.payload);
  if (checksum !== parsed.checksum) return { ok: false, reason: 'checksum' };
  return {
    ok: true,
    data: parsed,
    summary: {
      works: parsed.payload.works?.length ?? 0,
      chapters: parsed.payload.chapters?.length ?? 0,
      pages: parsed.payload.pages?.length ?? 0,
      images: parsed.payload.media_files?.filter((m) => m.blobBase64).length ?? 0,
      createdAt: parsed.createdAt,
    },
  };
}

export async function restoreBackup(data: BackupFile): Promise<{ works: number; images: number }> {
  const p = data.payload;
  const media: MediaFile[] = p.media_files
    .filter((m) => m.blobBase64)
    .map((m) => {
      const { blobBase64, ...rest } = m;
      return { ...rest, blob: fromBase64(blobBase64 as string) } as MediaFile;
    });

  await db.transaction(
    'rw',
    [db.works, db.categories, db.authors, db.chapters, db.pages, db.media_files, db.reading_progress, db.bookmarks, db.favorites, db.notes, db.app_settings],
    async () => {
      if (p.categories?.length) await db.categories.bulkPut(p.categories as any);
      if (p.authors?.length) await db.authors.bulkPut(p.authors as any);
      if (p.works?.length) await db.works.bulkPut(p.works as any);
      if (p.chapters?.length) await db.chapters.bulkPut(p.chapters as any);
      if (p.pages?.length) await db.pages.bulkPut(p.pages as any);
      if (media.length) await db.media_files.bulkPut(media);
      if (p.reading_progress?.length) await db.reading_progress.bulkPut(p.reading_progress as any);
      if (p.bookmarks?.length) await db.bookmarks.bulkPut(p.bookmarks as any);
      if (p.favorites?.length) await db.favorites.bulkPut(p.favorites as any);
      if (p.notes?.length) await db.notes.bulkPut(p.notes as any);
      if (p.app_settings?.length) await db.app_settings.bulkPut(p.app_settings as any);
    },
  );
  return { works: p.works?.length ?? 0, images: media.length };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
