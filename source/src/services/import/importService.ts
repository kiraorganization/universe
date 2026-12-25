import { db, newId } from '../../database/db';
import type { Chapter, ImportJob, Page, PanelRect, Work } from '../../types';
import { detectPanels, inspectImage, makeThumb, saveMedia, sha256Hex } from '../storage/media';
import { checkFile } from '../security/validateFile';

/* ------------------------------ ordering ---------------------------------- */

const collator = new Intl.Collator(['ar', 'en'], { numeric: true, sensitivity: 'base' });

/** Natural, locale-aware order so page 2 comes before page 10 and Arabic names sort sensibly. */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function extractPageNumber(name: string): number | null {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  const all = base.match(/\d+/g);
  if (!all) return null;
  // The last number in the name is the page number in almost every release.
  return Number(all[all.length - 1]);
}

/** Numbers missing from a page sequence, e.g. 1,2,4 → [3]. */
export function detectMissingNumbers(numbers: number[]): number[] {
  const uniq = [...new Set(numbers.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  if (uniq.length < 2) return [];
  const missing: number[] = [];
  for (let i = 1; i < uniq.length; i++) {
    const gap = uniq[i] - uniq[i - 1];
    if (gap > 1 && gap < 400) {
      for (let n = uniq[i - 1] + 1; n < uniq[i] && missing.length < 60; n++) missing.push(n);
    }
  }
  return missing;
}

/* ------------------------------ analysis ---------------------------------- */

export type CandidateStatus = 'ok' | 'corrupt' | 'duplicate' | 'rejected';

export interface Candidate {
  id: string;
  file: File;
  name: string;
  /** 0-based position after natural sorting — the source order is preserved exactly */
  order: number;
  status: CandidateStatus;
  width: number;
  height: number;
  byteSize: number;
  checksum: string;
  pageNumber: number | null;
  reason?: string;
}

export interface Analysis {
  candidates: Candidate[];
  valid: Candidate[];
  duplicates: Candidate[];
  corrupt: Candidate[];
  rejected: Candidate[];
  missingNumbers: number[];
  numbersPresent: number[];
  totalBytes: number;
}

export interface AnalyzeOptions {
  /** checksums already stored for the target work, so re-imports do not duplicate pages */
  existingChecksums?: Set<string>;
  onProgress?: (done: number, total: number) => void;
}

export async function analyzeImages(files: File[], options: AnalyzeOptions = {}): Promise<Analysis> {
  const existing = options.existingChecksums ?? new Set<string>();
  const sorted = files.slice().sort((a, b) => naturalCompare(a.name, b.name));
  const seen = new Set<string>(existing);
  const candidates: Candidate[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const file = sorted[i];
    const base: Candidate = {
      id: newId('cand'),
      file,
      name: file.name,
      order: i,
      status: 'ok',
      width: 0,
      height: 0,
      byteSize: file.size,
      checksum: '',
      pageNumber: extractPageNumber(file.name),
    };
    const check = await checkFile(file, 'image');
    if (!check.ok) {
      candidates.push({ ...base, status: 'rejected', reason: check.reason });
      options.onProgress?.(i + 1, sorted.length);
      continue;
    }
    const checksum = await sha256Hex(file);
    if (seen.has(checksum)) {
      candidates.push({ ...base, checksum, status: 'duplicate' });
      options.onProgress?.(i + 1, sorted.length);
      continue;
    }
    const size = await inspectImage(file);
    if (!size.ok) {
      candidates.push({ ...base, checksum, status: 'corrupt', reason: size.reason });
      options.onProgress?.(i + 1, sorted.length);
      continue;
    }
    seen.add(checksum);
    candidates.push({ ...base, checksum, width: size.width, height: size.height });
    options.onProgress?.(i + 1, sorted.length);
  }

  const valid = candidates.filter((c) => c.status === 'ok');
  const numbersPresent = valid.map((c) => c.pageNumber).filter((n): n is number => n !== null);
  return {
    candidates,
    valid,
    duplicates: candidates.filter((c) => c.status === 'duplicate'),
    corrupt: candidates.filter((c) => c.status === 'corrupt'),
    rejected: candidates.filter((c) => c.status === 'rejected'),
    missingNumbers: detectMissingNumbers(numbersPresent),
    numbersPresent,
    totalBytes: valid.reduce((sum, c) => sum + c.byteSize, 0),
  };
}

/* ------------------------------- committing ------------------------------- */

export interface ImportChapterInput {
  workId: string;
  chapterTitle: string;
  analysis: Analysis;
  autoDetectPanels: boolean;
  onProgress?: (done: number, total: number) => void;
}

export interface ImportChapterResult {
  chapter: Chapter;
  imported: number;
  skipped: number;
  job: ImportJob;
}

export async function importChapter(input: ImportChapterInput): Promise<ImportChapterResult> {
  const { workId, analysis } = input;
  const work = await db.works.get(workId);
  if (!work) throw new Error('work-not-found');

  const existingChapters = await db.chapters.where('workId').equals(workId).toArray();
  const nextIndex = existingChapters.reduce((max, c) => Math.max(max, c.index + 1), 0);
  const chapter: Chapter = {
    id: newId('chapter'),
    workId,
    index: nextIndex,
    title: input.chapterTitle || `Chapter ${nextIndex + 1}`,
    pageCount: 0,
    createdAt: Date.now(),
    origin: 'import',
  };

  const job: ImportJob = {
    id: newId('job'),
    workId,
    chapterId: chapter.id,
    status: 'running',
    total: analysis.valid.length,
    imported: 0,
    skipped: analysis.duplicates.length + analysis.corrupt.length + analysis.rejected.length,
    duplicates: analysis.duplicates.length,
    missing: analysis.missingNumbers.length,
    corrupt: analysis.corrupt.length,
    messages: [],
    createdAt: Date.now(),
  };
  await db.import_jobs.put(job);

  const pages: Page[] = [];
  for (let i = 0; i < analysis.valid.length; i++) {
    const cand = analysis.valid[i];
    const blob = cand.file;
    const pageMedia = await saveMedia(blob, 'page', cand.name, cand.width, cand.height);
    const thumbBlob = await makeThumb(blob, 480);
    const thumbMedia = thumbBlob
      ? await saveMedia(thumbBlob, 'thumb', cand.name, cand.width, cand.height)
      : undefined;

    let panels: PanelRect[] | undefined;
    if (input.autoDetectPanels) {
      const detected = await detectPanels(blob);
      if (detected.panels.length >= 2) panels = detected.panels;
    }

    pages.push({
      id: newId('page'),
      chapterId: chapter.id,
      workId,
      index: i,
      mediaId: pageMedia.id,
      thumbMediaId: thumbMedia?.id,
      width: cand.width,
      height: cand.height,
      byteSize: cand.byteSize,
      checksum: cand.checksum,
      status: 'ok',
      panels,
      sourceName: cand.name,
    });
    input.onProgress?.(i + 1, analysis.valid.length);
  }

  await db.transaction('rw', [db.chapters, db.pages, db.works, db.import_jobs], async () => {
    await db.chapters.put({ ...chapter, pageCount: pages.length });
    await db.pages.bulkPut(pages);
    await db.works.update(workId, { updatedAt: Date.now() });
    await db.import_jobs.put({
      ...job,
      status: 'done',
      imported: pages.length,
      finishedAt: Date.now(),
      messages: analysis.missingNumbers.length
        ? [`missing pages: ${analysis.missingNumbers.slice(0, 20).join(', ')}`]
        : [],
    });
  });

  return { chapter: { ...chapter, pageCount: pages.length }, imported: pages.length, skipped: job.skipped, job };
}

/* ----------------------------- document import ---------------------------- */

/**
 * PDF/EPUB are recorded in the library now; in-app reading of them is phase 4.
 * Nothing is faked: the file is stored, the work exists, and the UI says so.
 */
export async function importDocument(file: File, workId?: string): Promise<{ work: Work; chapter: Chapter }> {
  const check = await checkFile(file, 'document');
  if (!check.ok) throw new Error(`rejected-${check.reason}`);
  const now = Date.now();
  const work: Work = {
    id: workId ?? newId('work'),
    type: 'book',
    title: file.name.replace(/\.[a-z0-9]+$/i, ''),
    status: 'completed',
    categoryIds: [],
    libraryStatus: 'plan_to_read',
    description: 'File imported. In-app reading for this format arrives in phase 4.',
    createdAt: now,
    updatedAt: now,
  };
  if (!workId) await db.works.put(work);
  const media = await saveMedia(file, 'page', file.name, 0, 0);
  const chapter: Chapter = {
    id: newId('chapter'),
    workId: work.id,
    index: 0,
    title: file.name,
    pageCount: 0,
    createdAt: now,
    origin: 'import',
  };
  await db.chapters.put(chapter);
  await db.pages.put({
    id: newId('page'),
    chapterId: chapter.id,
    workId: work.id,
    index: 0,
    mediaId: media.id,
    width: 0,
    height: 0,
    byteSize: file.size,
    checksum: await sha256Hex(file),
    status: 'ok',
    sourceName: file.name,
  });
  return { work: workId ? { ...work, id: workId } : work, chapter };
}

/* ------------------------------ data import ------------------------------- */

export interface WorkSeed {
  title: string;
  author?: string;
  type?: Work['type'];
  status?: Work['status'];
  description?: string;
  categories?: string[];
}

export function parseWorksJson(text: string): WorkSeed[] {
  const parsed = JSON.parse(text);
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.works) ? parsed.works : [];
  return rows
    .filter((r: any) => r && typeof r.title === 'string' && r.title.trim())
    .map((r: any) => ({
      title: String(r.title).trim(),
      author: r.author ? String(r.author) : undefined,
      type: ['manga', 'anime', 'novel', 'book'].includes(r.type) ? r.type : 'manga',
      status: ['ongoing', 'completed', 'hiatus', 'planned'].includes(r.status) ? r.status : 'ongoing',
      description: r.description ? String(r.description) : undefined,
      categories: Array.isArray(r.categories) ? r.categories.map(String) : undefined,
    }));
}

/** Minimal CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseWorksCsv(text: string): WorkSeed[] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',' || ch === ';') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (ch !== '\r') field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  return rows
    .slice(1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => ({
      title: (r[idx('title')] || '').trim(),
      author: (r[idx('author')] || '').trim() || undefined,
      type: (['manga', 'anime', 'novel', 'book'] as const).find((t) => t === r[idx('type')]) ?? 'manga',
      status: (['ongoing', 'completed', 'hiatus', 'planned'] as const).find((s) => s === r[idx('status')]) ?? 'ongoing',
      description: (r[idx('description')] || '').trim() || undefined,
      categories: (r[idx('categories')] || '')
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean),
    }))
    .filter((w) => w.title);
}

export async function importWorks(seeds: WorkSeed[]): Promise<number> {
  const now = Date.now();
  const categories = await db.categories.toArray();
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const works: Work[] = [];
  for (const seed of seeds) {
    const categoryIds: string[] = [];
    for (const name of seed.categories ?? []) {
      const key = name.toLowerCase();
      let cat = byName.get(key);
      if (!cat) {
        cat = { id: newId('cat'), name, nameEn: name };
        byName.set(key, cat);
        await db.categories.put(cat);
      }
      categoryIds.push(cat.id);
    }
    works.push({
      id: newId('work'),
      type: seed.type ?? 'manga',
      title: seed.title,
      authorName: seed.author,
      description: seed.description,
      status: seed.status ?? 'ongoing',
      categoryIds,
      libraryStatus: 'plan_to_read',
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.works.bulkPut(works);
  return works.length;
}

/** Checksums already stored for a work, so a re-import can recognise its own pages. */
export async function existingChecksumsForWork(workId?: string): Promise<Set<string>> {
  const pages = workId ? await db.pages.where('workId').equals(workId).toArray() : await db.pages.toArray();
  return new Set(pages.map((p) => p.checksum));
}
