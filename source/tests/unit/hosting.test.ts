import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/database/db';
import { buildWorkPayload, checkHosting, getHostingConfig, publishWork, saveHostingConfig } from '../../src/services/hosting/sync';
import type { Work } from '../../src/types';

const work: Work = {
  id: 'w1',
  type: 'novel',
  title: 'رواية',
  status: 'completed',
  categoryIds: [],
  libraryStatus: 'plan_to_read',
  createdAt: 0,
  updatedAt: 0,
};

async function seedTextWork() {
  await db.works.put(work);
  await db.chapters.put({ id: 'c1', workId: 'w1', index: 0, title: 'الفصل 1', pageCount: 1, createdAt: 0, origin: 'import' });
  await db.pages.put({ id: 'p1', chapterId: 'c1', workId: 'w1', index: 0, mediaId: 'm1', width: 0, height: 0, byteSize: 9, checksum: '', status: 'ok', sourceName: 'c1' });
  // fake-indexeddb clones blobs and drops their methods, so the media row is
  // served with a readable blob for this test.
  vi.spyOn(db.media_files, 'get').mockResolvedValue({
    id: 'm1',
    kind: 'page',
    blob: { text: async () => '<p>نص</p>', arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Blob,
    mimeType: 'text/html',
    name: 'c1',
    width: 0,
    height: 0,
    byteSize: 9,
    createdAt: 0,
  });
}

describe('hosted copy', () => {
  beforeEach(async () => {
    await Promise.all([db.works.clear(), db.chapters.clear(), db.pages.clear(), db.media_files.clear(), db.app_settings.clear()]);
    vi.unstubAllGlobals();
  });

  it('stays off by default and refuses to publish until it is switched on', async () => {
    const config = await getHostingConfig();
    expect(config.enabled).toBe(false);
    const result = await publishWork('w1');
    expect(result).toEqual({ ok: false, error: 'hosting-disabled' });
  });

  it('builds a payload with the work, its chapters and the chapter text', async () => {
    await seedTextWork();
    const { payload } = await buildWorkPayload(work);
    const parsed = payload as { work: Work; chapters: Array<{ title: string; items: Array<{ kind: string; content?: string }> }> };
    expect(parsed.work.title).toBe('رواية');
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].items[0]).toMatchObject({ kind: 'text', content: '<p>نص</p>' });
  });

  it('publishes to the worker and reports the quota', async () => {
    await seedTextWork();
    await saveHostingConfig({ enabled: true, baseUrl: 'https://example.workers.dev', token: 't' });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, quota: { usedBytes: 100, limitBytes: 1000 } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await publishWork('w1');
    expect(result.ok).toBe(true);
    expect(result.quota?.limitBytes).toBe(1000);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://example.workers.dev/api/item/w1');
    expect((init as RequestInit).method).toBe('PUT');
  });

  it('reports a full quota instead of failing silently', async () => {
    await seedTextWork();
    await saveHostingConfig({ enabled: true, baseUrl: 'https://example.workers.dev', token: 't' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 507, json: async () => ({ usedBytes: 1000, limitBytes: 1000 }) }));
    const result = await publishWork('w1');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('quota-exceeded:1000/1000');
    expect((await getHostingConfig()).lastError).toContain('quota-exceeded');
  });

  it('reports a bad token as a failed connection', async () => {
    await saveHostingConfig({ enabled: true, baseUrl: 'https://example.workers.dev', token: 'bad' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) }));
    const result = await checkHosting(await getHostingConfig());
    expect(result.ok).toBe(false);
    expect(result.error).toBe('unauthorised');
  });
});
