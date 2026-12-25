import { db, newId } from '../../database/db';
import { saveMedia } from './media';
import type { Episode, Work } from '../../types';

/**
 * The person's own video files, kept on their device. Nothing here reaches the
 * network: a file is read from the picker, written to IndexedDB, and played from
 * a local object URL.
 */

const VIDEO_EXT = /\.(mp4|mkv|webm|m4v|mov|avi|ogv)$/i;

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || VIDEO_EXT.test(file.name);
}

/** `S01E02`, `1x02`, `- 12`, `الحلقة 5` — all the ways an episode number hides in a name. */
export function episodeNumberFromName(name: string): number | undefined {
  const clean = name.replace(/\.[a-z0-9]{2,4}$/i, '');
  const patterns = [
    /s\d{1,2}\s*e(\d{1,4})/i,
    /\b\d{1,2}x(\d{1,4})\b/,
    /(?:episode|ep|حلقة|الحلقة)\s*[.\-_ ]?\s*(\d{1,4})/i,
    /[.\-_ ](\d{1,4})(?:[.\-_ ]|$)/,
  ];
  for (const pattern of patterns) {
    const match = clean.match(pattern);
    if (match) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0 && value < 5000) return value;
    }
  }
  return undefined;
}

/** A name stripped of episode markers, quality tags and release noise. */
export function titleFromFileName(name: string): string {
  return name
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\b(s\d{1,2}\s*e\d{1,4}|\d{1,2}x\d{1,4}|ep?\s?\d{1,4}|حلقة\s*\d{1,4})\b/gi, ' ')
    .replace(/\b(1080p|720p|480p|2160p|4k|web[- ]?dl|bluray|brrip|hdtv|x264|x265|hevc|aac|aac2 ?0|10bit|multi|dual|sub|dub)\b/gi, ' ')
    // A bare number at the end is the episode, not part of the title.
    .replace(/[-_ ]+\[?\d{1,4}\]?\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const normalise = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The work a file most likely belongs to. Matching is on whole words, so a file
 * called "Hunter x Hunter - 12" lands on that work and not on any title that
 * merely starts the same way.
 */
export function matchWorkForFile(name: string, works: Work[]): Work | undefined {
  const title = normalise(titleFromFileName(name));
  if (!title) return undefined;
  const scored = works
    .map((work) => {
      const candidates = [work.title, work.titleEn ?? '']
        .map((value) => normalise(value.replace(/\(\d{4}\)/g, ' ')))
        .filter(Boolean);
      let score = 0;
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (title === candidate) score = Math.max(score, 100);
        else if (title.startsWith(candidate) || candidate.startsWith(title)) score = Math.max(score, 80);
        else if (title.includes(candidate) || candidate.includes(title)) score = Math.max(score, 60);
      }
      return { work, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.work;
}

export interface ImportedEpisode {
  episode: Episode;
  work: Work;
}

/** Writes one video file to the device and links it to a work. */
export async function importEpisode(file: File, work: Work): Promise<Episode> {
  const media = await saveMedia(file, 'video', file.name, 0, 0);
  const number = episodeNumberFromName(file.name);
  const now = Date.now();
  const episode: Episode = {
    id: newId('episode'),
    workId: work.id,
    mediaId: media.id,
    number,
    title: number ? `الحلقة ${number}` : titleFromFileName(file.name) || file.name,
    fileName: file.name,
    size: file.size,
    mime: file.type || 'video/mp4',
    addedAt: now,
    updatedAt: now,
  };
  await db.episodes.put(episode);
  // An anime the person actually owns episodes of belongs on the watching shelf.
  if (work.libraryStatus !== 'watching') {
    await db.works.update(work.id, { libraryStatus: 'watching', updatedAt: now }).catch(() => 0);
  }
  return episode;
}

export async function listEpisodes(workId: string): Promise<Episode[]> {
  const rows = await db.episodes.where('workId').equals(workId).toArray();
  return rows.sort((a, b) => (a.number ?? 9999) - (b.number ?? 9999) || a.addedAt - b.addedAt);
}

export async function allEpisodes(): Promise<Episode[]> {
  return db.episodes.toArray();
}

export async function saveProgress(episodeId: string, seconds: number, duration?: number): Promise<void> {
  await db.episodes
    .update(episodeId, { progress: Math.max(0, seconds), duration, updatedAt: Date.now() })
    .catch(() => 0);
}

export async function deleteEpisode(episodeId: string): Promise<void> {
  const episode = await db.episodes.get(episodeId);
  if (!episode) return;
  await db.episodes.delete(episodeId);
  await db.media_files.delete(episode.mediaId).catch(() => 0);
}

/** How much of the device the video library is using, and how much is left. */
export async function storageReport(): Promise<{ used: number; quota?: number; episodes: number }> {
  const rows = await db.episodes.toArray();
  const used = rows.reduce((sum, row) => sum + (row.size || 0), 0);
  let quota: number | undefined;
  try {
    const estimate = await navigator.storage?.estimate?.();
    quota = estimate?.quota;
  } catch {
    quota = undefined;
  }
  return { used, quota, episodes: rows.length };
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0';
  const units = ['بايت', 'ك.ب', 'م.ب', 'ج.ب'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}
