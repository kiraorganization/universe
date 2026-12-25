import { beforeEach, describe, expect, it } from 'vitest';
import { db, deleteWorkCascade } from '../../src/database/db';
import { createBackup, restoreBackup, validateBackup } from '../../src/services/backup/backupService';
import { saveMedia } from '../../src/services/storage/media';
import type { Chapter, Page, Work } from '../../src/types';

const now = Date.now();

async function makeWork(): Promise<{ work: Work; chapter: Chapter; pages: Page[] }> {
  const media = await saveMedia(new Blob(['x'], { type: 'image/png' }), 'page', 'p1.png', 900, 1350);
  const work: Work = {
    id: 'w1',
    type: 'manga',
    title: 'Test',
    status: 'ongoing',
    categoryIds: [],
    libraryStatus: 'reading',
    createdAt: now,
    updatedAt: now,
  };
  const chapter: Chapter = { id: 'c1', workId: 'w1', index: 0, title: 'Ch 1', pageCount: 2, createdAt: now, origin: 'import' };
  const pages: Page[] = [0, 1].map((i) => ({
    id: `p${i}`,
    chapterId: 'c1',
    workId: 'w1',
    index: i,
    mediaId: media.id,
    width: 900,
    height: 1350,
    byteSize: 1,
    checksum: `sum-${i}`,
    status: 'ok',
    sourceName: `p${i}.png`,
  }));
  await db.works.put(work);
  await db.chapters.put(chapter);
  await db.pages.bulkPut(pages);
  return { work, chapter, pages };
}

describe('local library', () => {
  beforeEach(async () => {
    await Promise.all([
      db.works.clear(),
      db.chapters.clear(),
      db.pages.clear(),
      db.media_files.clear(),
      db.reading_progress.clear(),
      db.favorites.clear(),
    ]);
  });

  it('stores a work with a stable id even after the title changes', async () => {
    const { work } = await makeWork();
    await db.works.update(work.id, { title: 'Renamed' });
    const stored = await db.works.get(work.id);
    expect(stored?.id).toBe('w1');
    expect(stored?.title).toBe('Renamed');
    const chapters = await db.chapters.where('workId').equals('w1').toArray();
    expect(chapters).toHaveLength(1);
  });

  it('saves and restores the reading position', async () => {
    await makeWork();
    await db.reading_progress.put({ workId: 'w1', chapterId: 'c1', pageIndex: 1, mode: 'single', updatedAt: now });
    const progress = await db.reading_progress.get('w1');
    expect(progress?.pageIndex).toBe(1);
    expect(progress?.mode).toBe('single');
  });

  it('deletes a work with its chapters, pages and images', async () => {
    await makeWork();
    await deleteWorkCascade('w1');
    expect(await db.works.count()).toBe(0);
    expect(await db.chapters.count()).toBe(0);
    expect(await db.pages.count()).toBe(0);
    expect(await db.media_files.count()).toBe(0);
  });

  it('round-trips a backup with images and refuses a tampered one', async () => {
    await makeWork();
    // fake-indexeddb's structured clone turns a Blob into a plain object, which a real
    // browser never does. Feed the backup code a real Blob so the byte path is exercised.
    const rows = await db.media_files.toArray();
    const realBlobs = rows.map((row) => ({ ...row, blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }) }));
    const original = db.media_files.toArray.bind(db.media_files);
    (db.media_files as any).toArray = async () => realBlobs;
    let backup;
    try {
      backup = await createBackup(true);
    } finally {
      (db.media_files as any).toArray = original;
    }
    const { blob, counts } = backup;
    expect(counts.works).toBe(1);
    expect(counts.images).toBeGreaterThan(0);
    const text = await blob.text();
    const valid = await validateBackup(text);
    expect(valid.ok).toBe(true);

    await deleteWorkCascade('w1');
    expect(await db.works.count()).toBe(0);
    const restored = await restoreBackup(valid.data!);
    expect(restored.works).toBe(1);
    expect(await db.works.get('w1')).toBeTruthy();
    expect(await db.media_files.count()).toBeGreaterThan(0);

    const tampered = JSON.parse(text);
    tampered.payload.works[0].title = 'Tampered';
    const bad = await validateBackup(JSON.stringify(tampered));
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe('checksum');
  });

  it('refuses a backup that is not ours', async () => {
    const bad = await validateBackup(JSON.stringify({ format: 'something-else' }));
    expect(bad.ok).toBe(false);
  });
});
