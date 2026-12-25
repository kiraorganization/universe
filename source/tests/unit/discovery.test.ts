import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/database/db';
import {
  AZORA_NOVELS,
  addRemoteWork,
  bootstrapLibrary,
  fetchAniListPopular,
  fetchMangaDexPopular,
  getDiscoveryState,
  type RemoteCard,
} from '../../src/services/discovery/discover';

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function anilistResponse(ids: number[], type = 'ANIME') {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        Page: {
          media: ids.map((id) => ({
            id,
            title: { romaji: `${type} ${id}`, english: `${type} ${id}` },
            description: '<i>desc</i> for ' + id,
            status: 'RELEASING',
            genres: ['Action', 'Fantasy'],
            siteUrl: `https://anilist.co/${id}`,
            coverImage: { extraLarge: `https://s4.anilist.co/${id}.png` },
            staff: { nodes: [{ name: { full: `Author ${id}` } }] },
          })),
        },
      },
    }),
  } as unknown as Response;
}

function mangadexResponse(ids: string[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: ids.map((id) => ({
        id,
        attributes: {
          title: { en: `MangaDex ${id}` },
          description: { en: 'from mangadex' },
          status: 'ongoing',
          tags: [{ attributes: { name: { en: 'Romance' } } }],
        },
        relationships: [{ type: 'cover_art', attributes: { fileName: `${id}.jpg` } }],
      })),
    }),
  } as unknown as Response;
}

function imageResponse() {
  return { ok: true, status: 200, blob: async () => new Blob([png], { type: 'image/png' }) } as unknown as Response;
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  vi.restoreAllMocks();
});

describe('discovery mapping', () => {
  it('maps AniList media into remote cards with covers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => anilistResponse([1, 2])));
    const cards = await fetchAniListPopular('anime', 2);
    expect(cards).toHaveLength(2);
    expect(cards[0].title).toBe('ANIME 1');
    expect(cards[0].coverUrl).toBe('https://s4.anilist.co/1.png');
    expect(cards[0].description).toBe('desc for 1');
    expect(cards[0].author).toBe('Author 1');
    expect(cards[0].type).toBe('anime');
  });

  it('maps MangaDex entries and builds the cover URL from cover_art', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => mangadexResponse(['abc'])));
    const cards = await fetchMangaDexPopular(1);
    expect(cards[0].title).toBe('MangaDex abc');
    expect(cards[0].coverUrl).toBe('https://uploads.mangadex.org/covers/abc/abc.jpg');
    expect(cards[0].url).toBe('https://mangadex.org/title/abc');
    expect(cards[0].genres).toContain('Romance');
  });
});

describe('adding a remote work', () => {
  it('stores the work with a local cover blob and refuses duplicates', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => (String(input).includes('.png') ? imageResponse() : anilistResponse([7]))),
    );
    const card: RemoteCard = {
      externalId: '7',
      source: 'anilist',
      type: 'manga',
      title: 'Solo Leveling',
      coverUrl: 'https://s4.anilist.co/7.png',
      genres: ['Action'],
      status: 'FINISHED',
    };
    const work = await addRemoteWork(card);
    expect(work).not.toBeNull();
    expect(work?.coverMediaId).toBeTruthy();
    expect(work?.status).toBe('completed');
    expect(work?.categoryIds.length).toBe(1);

    const media = await db.media_files.get(work!.coverMediaId!);
    expect(media?.kind).toBe('cover');
    expect(media?.byteSize).toBeGreaterThan(0);

    const again = await addRemoteWork(card);
    expect(again).toBeNull();
    expect(await db.works.count()).toBe(1);

    // the same title as a different kind is a different work
    const asAnime = await addRemoteWork({ ...card, type: 'anime' });
    expect(asAnime).not.toBeNull();
    expect(await db.works.count()).toBe(2);
  });
});

describe('bootstrapLibrary', () => {
  it('still fills the shelf when MangaDex refuses', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('mangadex')) return { ok: false, status: 403, json: async () => ({}) } as unknown as Response;
      if (url.includes('s4.anilist.co')) return imageResponse();
      const body = JSON.parse(String(init?.body ?? '{}'));
      return anilistResponse(
        body.variables?.type === 'MANGA'
          ? [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112]
          : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        body.variables?.type ?? 'ANIME',
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const state = await bootstrapLibrary();
    expect(state.status).toBe('done');
    expect(state.sources).toContain('AniList');
    expect(await db.works.count()).toBeGreaterThanOrEqual(12);
    expect(await getDiscoveryState()).toMatchObject({ status: 'done' });
  });

  it('keeps a full manga shelf when MangaDex returns only a few', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('api.mangadex.org')) return mangadexResponse(['m1', 'm2', 'm3']);
      if (url.includes('uploads.mangadex.org') || url.includes('s4.anilist.co')) return imageResponse();
      const body = JSON.parse(String(init?.body ?? '{}'));
      return anilistResponse(
        body.variables?.type === 'MANGA' ? [201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212] : [1, 2],
        body.variables?.type ?? 'ANIME',
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const state = await bootstrapLibrary();
    expect(state.status).toBe('done');
    expect(await db.works.count()).toBeGreaterThanOrEqual(12);
  });

  it('reports an error state instead of a silent empty library', async () => {
    // The source clients retry a failing request with backoff before they give
    // up, so an unreachable source is reported after a bounded wait.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Failed to fetch'); }));
    const state = await bootstrapLibrary();
    // The catalogue that ships with the app is still on screen, so the state is a
    // usable library flagged as offline rather than an empty error screen.
    expect(state.status).toBe('done');
    expect(state.error).toBe('offline-catalogue');
    expect(await db.works.count()).toBeGreaterThanOrEqual(AZORA_NOVELS.length);
    expect(await getDiscoveryState()).toMatchObject({ status: 'done', error: 'offline-catalogue' });
  }, 20000);
});
