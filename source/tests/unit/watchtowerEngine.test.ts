import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/database/db';
import { addTrackedWork, checkTrackedWork, publishDetectedUpdate, runDueChecks } from '../../src/services/watchtower/engine';
import { clearAdapters, registerAdapter, dedupeKeyFor } from '../../src/services/watchtower/registry';
import { ensureSources } from '../../src/services/watchtower/sources';
import { mangadexAdapter } from '../../src/services/watchtower/adapters/mangadex';
import { AdapterError, type SourceAdapter } from '../../src/services/watchtower/types';
import { fetchJson } from '../../src/services/watchtower/http';

const chapter = (id: string, number: number) => ({
  externalId: id,
  label: `Chapter ${number}`,
  number,
  publishedAt: Date.now(),
  url: `https://mangadex.org/chapter/${id}`,
});

function stubAdapter(items: ReturnType<typeof chapter>[] | Error): SourceAdapter {
  return {
    id: 'stub',
    name: 'Stub',
    works: ['manga'],
    capabilities: { feed: false, api: true, linkOnly: false },
    licenceNote: 'test',
    listItems: async () => {
      if (items instanceof Error) throw items;
      return items;
    },
  };
}

async function sourceFor(adapterId: string) {
  const sources = await ensureSources();
  return sources.find((s) => s.adapterId === adapterId)!;
}

describe('watchtower engine', () => {
  beforeEach(async () => {
    clearAdapters();
    await Promise.all([db.sources.clear(), db.tracked_works.clear(), db.detected_updates.clear(), db.monitoring_logs.clear(), db.notifications.clear()]);
  });

  it('registers the three built-in sources once', async () => {
    const first = await ensureSources();
    const second = await ensureSources();
    expect(first.map((s) => s.adapterId).sort()).toEqual(['anilist', 'jikan', 'mangadex']);
    expect(second).toHaveLength(3);
    expect(await db.sources.count()).toBe(3);
  });

  it('detects new chapters and never stores the same source id twice', async () => {
    registerAdapter(stubAdapter([chapter('ch-2', 2), chapter('ch-1', 1)]));
    const source = await sourceFor('stub').catch(() => null);
    const src = source ?? { id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor' as const, licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 };
    await db.sources.put(src);
    const tracked = await addTrackedWork({ title: 'Test', type: 'manga', sourceId: src.id, sourceRef: 'work-1' });

    const first = await checkTrackedWork(tracked.id);
    expect(first.added).toBe(2);
    expect(await db.detected_updates.count()).toBe(2);
    expect(await db.notifications.count()).toBe(2);

    const second = await checkTrackedWork(tracked.id);
    expect(second.added).toBe(0);
    expect(await db.detected_updates.count()).toBe(2);

    const stored = await db.detected_updates.toArray();
    expect(stored.map((row) => row.dedupeKey)).toEqual(
      expect.arrayContaining([dedupeKeyFor(tracked.id, 'ch-1'), dedupeKeyFor(tracked.id, 'ch-2')]),
    );
  });

  it('treats a renumbered chapter as new only when the source id changes', async () => {
    registerAdapter(stubAdapter([chapter('ch-a', 5)]));
    await db.sources.put({ id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor', licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 });
    const tracked = await addTrackedWork({ title: 'T', type: 'manga', sourceId: 'src_stub', sourceRef: 'w' });
    await checkTrackedWork(tracked.id);

    registerAdapter({ ...stubAdapter([chapter('ch-a', 6)]), id: 'stub2' });
    const tracked2 = await addTrackedWork({ title: 'T2', type: 'manga', sourceId: 'src_stub', sourceRef: 'w2' });
    const result = await checkTrackedWork(tracked2.id);
    expect(result.added).toBe(1);
    // same source id, different number → still one row for that source id
    expect(await db.detected_updates.where('dedupeKey').equals(dedupeKeyFor(tracked2.id, 'ch-a')).count()).toBe(1);
  });

  it('keeps going when one source fails', async () => {
    registerAdapter(stubAdapter(new AdapterError('source down', 'unavailable', true)));
    await db.sources.put({ id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor', licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 });
    const broken = await addTrackedWork({ title: 'Broken', type: 'manga', sourceId: 'src_stub', sourceRef: 'w1' });
    const results = await runDueChecks(Date.now() + 1000);
    expect(results.some((r) => r.trackedWorkId === broken.id && r.error)).toBe(true);
    const stored = await db.tracked_works.get(broken.id);
    expect(stored?.consecutiveFailures).toBe(1);
    const logs = await db.monitoring_logs.toArray();
    expect(logs.some((l) => l.level === 'error')).toBe(true);
  });

  it('records a disabled source instead of pretending to check', async () => {
    registerAdapter(stubAdapter([chapter('x', 1)]));
    await db.sources.put({ id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor', licenceNote: 't', enabled: false, createdAt: 0, updatedAt: 0 });
    const tracked = await addTrackedWork({ title: 'T', type: 'manga', sourceId: 'src_stub', sourceRef: 'w' });
    const result = await checkTrackedWork(tracked.id);
    expect(result.error).toBe('source-disabled');
    expect(await db.detected_updates.count()).toBe(0);
  });
});

describe('http error mapping', () => {
  it('turns a bot-check HTML page into a typed refusal instead of a crash', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, text: async () => 'Bot challenge not passed' }));
    await expect(fetchJson('https://example.invalid/x')).rejects.toMatchObject({ code: 'forbidden' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '<html>maintenance</html>' }));
    await expect(fetchJson('https://example.invalid/x')).rejects.toMatchObject({ code: 'shape' });
    vi.unstubAllGlobals();
  });
});

describe('mangadex adapter (shape only, no network)', () => {
  it('normalises a feed into stable ids with labels', async () => {
    const json = {
      data: [
        { id: 'aaa', attributes: { chapter: '763', title: 'X', publishAt: '2018-05-11T21:41:51+00:00', pages: 18 } },
        { id: 'bbb', attributes: { chapter: '762', title: 'Y', publishAt: '2018-05-11T21:39:00+00:00', pages: 0 } },
      ],
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify(json), json: async () => json });
    vi.stubGlobal('fetch', fetchMock);
    const source = { id: 'src_mangadex', name: 'MangaDex', adapterId: 'mangadex', kind: 'monitor' as const, licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 };
    const tracked = { id: 't1', title: 'T', type: 'manga' as const, sourceId: source.id, sourceRef: 'work-id', status: 'active' as const, interval: 60 as const, handling: 'ask' as const, consecutiveFailures: 0, createdAt: 0, updatedAt: 0 };
    const items = await mangadexAdapter.listItems(source, tracked);
    expect(items).toHaveLength(1);
    expect(items[0].externalId).toBe('aaa');
    expect(items[0].number).toBe(763);
    vi.unstubAllGlobals();
  });
});

describe('publishing a detected update into the library', () => {
  beforeEach(async () => {
    clearAdapters();
    await Promise.all([
      db.sources.clear(),
      db.tracked_works.clear(),
      db.detected_updates.clear(),
      db.notifications.clear(),
      db.chapters.clear(),
      db.works.clear(),
    ]);
  });

  it('adds the update as a chapter on its work, once', async () => {
    await db.sources.put({ id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor', licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 });
    await db.works.put({ id: 'w1', type: 'manga', title: 'عمل', status: 'ongoing', categoryIds: [], libraryStatus: 'reading', createdAt: 0, updatedAt: 0 });
    const tracked = await addTrackedWork({ workId: 'w1', title: 'عمل', type: 'manga', sourceId: 'src_stub', sourceRef: 'w' });
    const updateId = 'upd1';
    await db.detected_updates.put({
      id: updateId,
      trackedWorkId: tracked.id,
      sourceId: 'src_stub',
      externalId: 'ch-9',
      dedupeKey: dedupeKeyFor(tracked.id, 'ch-9'),
      label: 'الفصل 9',
      number: 9,
      detectedAt: Date.now(),
      status: 'new',
    });

    const first = await publishDetectedUpdate(updateId);
    expect(first.chapterId).toBeTruthy();
    const chapters = await db.chapters.where('workId').equals('w1').toArray();
    expect(chapters).toHaveLength(1);
    expect(chapters[0].sourceRef).toBe('ch-9');
    expect((await db.detected_updates.get(updateId))?.status).toBe('imported');

    const second = await publishDetectedUpdate(updateId);
    expect(second.chapterId).toBe(first.chapterId);
    expect(await db.chapters.where('workId').equals('w1').count()).toBe(1);
  });

  it('refuses clearly when the tracked work is not linked to a library work', async () => {
    await db.sources.put({ id: 'src_stub', name: 'Stub', adapterId: 'stub', kind: 'monitor', licenceNote: 't', enabled: true, createdAt: 0, updatedAt: 0 });
    const tracked = await addTrackedWork({ title: 'بدون مكتبة', type: 'manga', sourceId: 'src_stub', sourceRef: 'w2' });
    await db.detected_updates.put({
      id: 'upd2',
      trackedWorkId: tracked.id,
      sourceId: 'src_stub',
      externalId: 'ch-1',
      dedupeKey: dedupeKeyFor(tracked.id, 'ch-1'),
      label: 'الفصل 1',
      detectedAt: Date.now(),
      status: 'new',
    });
    const result = await publishDetectedUpdate('upd2');
    expect(result.error).toBe('no-library-work');
    expect(await db.chapters.count()).toBe(0);
  });
});
