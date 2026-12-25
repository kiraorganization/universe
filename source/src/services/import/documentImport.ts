import { db, newId } from '../../database/db';
import { saveMedia, sha256Hex } from '../storage/media';
import { readEpub, sanitizeBookHtml, splitTextChapters, type TextChapter } from './documentText';
import type { Chapter, Page, Work } from '../../types';

export interface ImportedDocument {
  work: Work;
  chapters: Chapter[];
  /** what the file was turned into, shown to the user before anything is saved */
  kind: 'text' | 'epub' | 'pdf' | 'video';
}

function titleFromName(name: string): string {
  return name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim() || name;
}

async function saveChapter(
  workId: string,
  index: number,
  title: string,
  blob: Blob,
  sourceName: string,
): Promise<Chapter> {
  const now = Date.now();
  const media = await saveMedia(blob, 'page', `${title}`, 0, 0);
  const chapter: Chapter = {
    id: newId('chapter'),
    workId,
    index,
    title,
    pageCount: 1,
    createdAt: now,
    origin: 'import',
  };
  const page: Page = {
    id: newId('page'),
    chapterId: chapter.id,
    workId,
    index: 0,
    mediaId: media.id,
    width: 0,
    height: 0,
    byteSize: blob.size,
    checksum: await sha256Hex(blob),
    status: 'ok',
    sourceName,
  };
  await db.chapters.put(chapter);
  await db.pages.put(page);
  return chapter;
}

/**
 * Imports a document the user picked. Text and EPUB become readable chapters;
 * a PDF is stored whole and opened in the browser's own PDF viewer.
 * Every chapter keeps its source file name and a checksum.
 */
export async function importDocumentFile(
  file: File,
  options: { workId?: string; type?: Work['type']; title?: string } = {},
): Promise<ImportedDocument> {
  const lower = file.name.toLowerCase();
  const now = Date.now();
  const workId = options.workId ?? newId('work');
  let kind: ImportedDocument['kind'] = 'text';
  let chapters: TextChapter[] = [];

  if (lower.endsWith('.epub')) {
    kind = 'epub';
    chapters = await readEpub(file);
  } else if (lower.endsWith('.pdf')) {
    kind = 'pdf';
  } else if (/\.(mp4|webm|m4v|mov)$/.test(lower)) {
    kind = 'video';
  } else {
    const raw = await file.text();
    const isHtml = lower.endsWith('.html') || lower.endsWith('.htm');
    chapters = isHtml
      ? [{ title: titleFromName(file.name), html: sanitizeBookHtml(raw), text: raw.replace(/<[^>]+>/g, ' ') }]
      : splitTextChapters(raw, titleFromName(file.name));
    if (!chapters.length) throw new Error('empty-document');
  }

  let work = options.workId ? await db.works.get(options.workId) : undefined;
  if (!work) {
    work = {
      id: workId,
      type: options.type ?? (kind === 'pdf' ? 'book' : 'novel'),
      title: options.title?.trim() || titleFromName(file.name),
      status: 'completed',
      categoryIds: [],
      libraryStatus: 'plan_to_read',
      description: '',
      createdAt: now,
      updatedAt: now,
    };
    await db.works.put(work);
  }

  const created: Chapter[] = [];
  const startIndex = await db.chapters.where('workId').equals(work.id).count();
  if (kind === 'pdf' || kind === 'video') {
    created.push(await saveChapter(work.id, startIndex, titleFromName(file.name), file, file.name));
  } else {
    for (const [offset, chapter] of chapters.entries()) {
      const blob = new Blob([chapter.html], { type: 'text/html' });
      created.push(await saveChapter(work.id, startIndex + offset, chapter.title, blob, file.name));
    }
  }
  await db.works.update(work.id, { updatedAt: Date.now() });
  return { work, chapters: created, kind };
}
