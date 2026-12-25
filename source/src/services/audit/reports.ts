import { db, newId } from '../../database/db';
import type { ChapterReport } from '../../types';

/**
 * A person sees a broken page in a second; no automatic check can see it at all.
 * Their report is stored on the device, shows up in the library health screen,
 * and is never silently dropped.
 */
export async function reportChapter(input: {
  workId: string;
  workTitle: string;
  chapterId: string;
  chapterLabel: string;
  source: string;
  note?: string;
}): Promise<ChapterReport> {
  const report: ChapterReport = {
    id: newId('report'),
    workId: input.workId,
    workTitle: input.workTitle,
    chapterId: input.chapterId,
    chapterLabel: input.chapterLabel,
    source: input.source,
    note: input.note,
    createdAt: Date.now(),
    status: 'open',
  };
  await db.chapter_reports.put(report);
  return report;
}

export async function listReports(): Promise<ChapterReport[]> {
  const rows = await db.chapter_reports.toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function resolveReport(id: string): Promise<void> {
  await db.chapter_reports.update(id, { status: 'fixed' }).catch(() => 0);
}
