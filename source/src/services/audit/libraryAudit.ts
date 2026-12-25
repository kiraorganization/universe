import { db, getSetting, setSetting } from '../../database/db';
import { saveCoverFromUrl } from '../discovery/discover';
import { azoraSeriesCover } from '../discovery/azora';
import { getChapterSource, listChapters } from '../discovery/arabicChapters';
import { mtChapters, mtPages } from '../discovery/mangatime';
import type { Work } from '../../types';

/**
 * The library audit. It looks at every work the person owns, fixes what can be
 * fixed without asking (a missing cover, a dead link to a source), and puts
 * everything it cannot fix on a list instead of hiding it.
 *
 * A source is never called "working" because a request returned 200: the audit
 * only records counts, and the reading quality of a source is judged by opening
 * a page, which no automatic check can do.
 */

export interface AuditIssue {
  workId: string;
  title: string;
  kind: 'no-cover' | 'no-chapters' | 'machine-translation' | 'duplicate' | 'source-dead' | 'cover-only-pages';
  detail?: string;
}

export interface AuditReport {
  at: number;
  total: number;
  noCover: number;
  noChapters: number;
  machine: number;
  duplicates: number;
  coverOnly: number;
  pageSamples: number;
  fixedCovers: number;
  needsReview: AuditIssue[];
  durationMs: number;
}

const REPORT_KEY = 'audit.report.v1';

const isMachineSource = (work: Work) => work.sourceId === 'mangatime';

/** A cover the source itself publishes, for works that never got one. */
async function fetchCoverFor(work: Work): Promise<string | undefined> {
  if (work.sourceId === 'azora' && work.sourceRef) {
    const url = await azoraSeriesCover(work.sourceRef).catch(() => undefined);
    if (url) return saveCoverFromUrl(url).catch(() => undefined);
  }
  return undefined;
}

/**
 * How many pages the first real chapter of a work actually carries. The audit
 * uses it to catch a "chapter" that is really the work's cover art, which is a
 * reader defect a page count of one cannot distinguish from a short chapter.
 */
async function samplePageCount(work: Work): Promise<number | null> {
  try {
    if (work.sourceId === 'mangatime' && work.sourceRef) {
      const rows = await mtChapters(work.sourceRef);
      if (!rows.length) return null;
      const first = rows[0];
      const pages = await mtPages(work.sourceRef, first.number);
      return pages.pages.length;
    }
    if (work.sourceId === 'mangadex' && work.sourceRef) {
      const rows = await listChapters(work.sourceRef, 'ar', 1);
      const row = rows[0] ?? (await listChapters(work.sourceRef, 'en', 1))[0];
      if (!row) return null;
      const source = await getChapterSource(row.id);
      return source.files.length;
    }
  } catch {
    return null;
  }
  return null;
}

async function chapterCount(work: Work): Promise<number | null> {
  try {
    if (work.sourceId === 'mangadex' && work.sourceRef) {
      const rows = await listChapters(work.sourceRef, 'ar', 5);
      if (rows.length) return rows.length;
      const en = await listChapters(work.sourceRef, 'en', 5);
      return en.length;
    }
    if (work.sourceId === 'mangatime' && work.sourceRef) {
      const rows = await mtChapters(work.sourceRef);
      return rows.length;
    }
  } catch {
    return null;
  }
  return null;
}

export async function runLibraryAudit(): Promise<AuditReport> {
  const started = Date.now();
  const works = await db.works.toArray();
  const issues: AuditIssue[] = [];
  let noCover = 0;
  let noChapters = 0;
  let machine = 0;
  let duplicates = 0;
  let coverOnly = 0;
  let pageSamples = 0;
  let fixedCovers = 0;

  const seen = new Map<string, string>();
  for (const work of works) {
    const key = `${work.type}:${work.title.trim().toLowerCase()}`;
    const first = seen.get(key);
    if (first) {
      duplicates += 1;
      issues.push({ workId: work.id, title: work.title, kind: 'duplicate', detail: first });
    } else {
      seen.set(key, work.id);
    }

    if (!work.coverMediaId) {
      noCover += 1;
      const cover = await fetchCoverFor(work);
      if (cover) {
        await db.works.update(work.id, { coverMediaId: cover, updatedAt: Date.now() }).catch(() => 0);
        fixedCovers += 1;
      } else {
        issues.push({ workId: work.id, title: work.title, kind: 'no-cover' });
      }
    }

    if (isMachineSource(work)) {
      machine += 1;
      issues.push({ workId: work.id, title: work.title, kind: 'machine-translation' });
    }

    // A chapter whose only page is the work's own artwork is not a chapter. Azora
    // hands its pages to a browser script, so its HTML carries the artwork alone;
    // the other sources are sampled for real page counts.
    if (work.sourceId === 'azora') {
      coverOnly += 1;
      issues.push({ workId: work.id, title: work.title, kind: 'cover-only-pages', detail: 'azora' });
    } else if (pageSamples < 8 && (work.sourceId === 'mangatime' || work.sourceId === 'mangadex') && work.sourceRef) {
      pageSamples += 1;
      const pages = await samplePageCount(work);
      if (pages !== null && pages < 2) {
        coverOnly += 1;
        issues.push({ workId: work.id, title: work.title, kind: 'cover-only-pages', detail: `${pages} page` });
      }
    }

    // Only the online types are asked about; a novel or a local work has no feed.
    if (work.sourceId === 'mangadex' || work.sourceId === 'mangatime') {
      const count = await chapterCount(work);
      if (count === 0) {
        noChapters += 1;
        issues.push({ workId: work.id, title: work.title, kind: 'no-chapters' });
      } else if (count === null) {
        issues.push({ workId: work.id, title: work.title, kind: 'source-dead' });
      }
    }
  }

  const report: AuditReport = {
    at: Date.now(),
    total: works.length,
    noCover,
    noChapters,
    machine,
    duplicates,
    coverOnly,
    pageSamples,
    fixedCovers,
    needsReview: issues,
    durationMs: Date.now() - started,
  };
  await setSetting(REPORT_KEY, report).catch(() => undefined);
  return report;
}

export async function lastAuditReport(): Promise<AuditReport | null> {
  const stored = await getSetting<AuditReport | null>(REPORT_KEY, null).catch(() => null);
  return stored ?? null;
}
