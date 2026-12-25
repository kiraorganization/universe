import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Azora's chapter HTML carries the chapter artwork and nothing else: the page
 * images are handed to a browser script. A reader that counts every series image
 * on that page opens a "chapter" that is one picture of the work's own cover, so
 * these tests hold the extraction to the rule that a chapter is never the cover.
 */

const COVER = 'https://storage.azorafly.com/upload/series/featured/abc123/series-art.webp';

const html = (images: string[]) =>
  `<html><body>${images.map((src) => `<img src="${src}" />`).join('')}</body></html>`;

const safeDecode = (url: string) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};

const respond = (body: string) =>
  Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(body) } as unknown as Response);

describe('azoraPages', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('drops the series artwork that the source puts on a chapter page', async () => {
    const fetchMock = vi.fn((input: string | URL) => {
      const url = safeDecode(String(input));
      if (url.includes('/chapter-')) {
        return respond(
          html([
            COVER,
            'https://storage.azorafly.com/upload/series/abc/001.webp',
            'https://storage.azorafly.com/upload/series/abc/002.webp',
          ]),
        );
      }
      return respond(`<html><head><link rel="preload" as="image" href="${COVER}" /></head></html>`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { azoraPages } = await import('../../src/services/discovery/azora');
    const pages = await azoraPages('some-series', 12);
    expect(pages).toEqual([
      'https://storage.azorafly.com/upload/series/abc/001.webp',
      'https://storage.azorafly.com/upload/series/abc/002.webp',
    ]);
  });

  it('reports a text chapter instead of returning the cover as page one', async () => {
    const fetchMock = vi.fn((input: string | URL) => {
      const url = safeDecode(String(input));
      if (url.includes('/chapter-')) return respond(html([COVER]));
      return respond(`<html><head><link rel="preload" as="image" href="${COVER}" /></head></html>`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { azoraPages } = await import('../../src/services/discovery/azora');
    await expect(azoraPages('novel-series', 301)).rejects.toThrow('text-chapter');
  });
});

describe('azoraChapters', () => {
  const seriesHtml = (slug: string) =>
    `<html><script>post:$R[55]={id:2704,slug:"${slug}",postTitle:"x"}</script></html>`;

  it('reads the complete chapter list from the source answer', async () => {
    const fetchMock = vi.fn((input: string | URL) => {
      const url = safeDecode(String(input));
      if (url.includes('/api/chapters')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              post: {
                chapters: [
                  { number: 2, title: 'Chapter 2' },
                  { number: 1, title: '' },
                  { number: 2, title: 'duplicate' },
                ],
              },
            }),
        } as unknown as Response);
      }
      return respond(seriesHtml('some-series'));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { azoraChapters } = await import('../../src/services/discovery/azora');
    const rows = await azoraChapters('some-series');
    expect(rows.map((row) => row.number)).toEqual([1, 2]);
    expect(rows[0].title).toBe('الفصل 1');
  });

  it('falls back to the page payload when the answer is unavailable', async () => {
    const fetchMock = vi.fn((input: string | URL) => {
      const url = safeDecode(String(input));
      if (url.includes('/api/chapters')) return Promise.resolve({ ok: false, status: 500 } as unknown as Response);
      return respond(`${seriesHtml('some-series')}<a href="/series/some-series/chapter-7">7</a>`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { azoraChapters } = await import('../../src/services/discovery/azora');
    const rows = await azoraChapters('some-series');
    expect(rows.map((row) => row.number)).toEqual([7]);
  });
});

describe('mtPages cover filter', () => {
  it('drops the series artwork the source puts in front of a chapter', async () => {
    const cover = 'https://mangatime.org/uploads/covers/magic-emperor.webp';
    const pages = [
      cover,
      'https://mangatime.org/uploads/chapters/a/001-x.webp',
      'https://mangatime.org/uploads/chapters/a/002-y.webp',
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL) => {
        const url = safeDecode(String(input));
        if (url.includes('getChapterPagesWeb')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ result: { data: { json: { pages, language: 'ar', pageCount: 3 } } } }) } as unknown as Response);
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ result: { data: { json: { id: 's1', slug: 'magic-emperor', coverUrl: cover } } } }) } as unknown as Response);
      }),
    );
    const { mtPages } = await import('../../src/services/discovery/mangatime');
    const result = await mtPages('magic-emperor', 2);
    expect(result.pages).toEqual([pages[1], pages[2]]);
    expect(result.pageCount).toBe(2);
  });
});

describe('mtPages advert filter', () => {
  it('drops a landscape advert page and keeps real pages and spreads', async () => {
    const cover = 'https://mangatime.org/uploads/covers/x.webp';
    const pages = [
      'https://mangatime.org/uploads/chapters/a/001.webp',
      'https://mangatime.org/uploads/chapters/a/002.webp',
      'https://mangatime.org/uploads/chapters/a/003.webp',
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL) => {
        const url = safeDecode(String(input));
        if (url.includes('getChapterPagesWeb')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                result: {
                  data: {
                    json: {
                      pages,
                      language: 'ar',
                      pageCount: 3,
                      pageDimensions: [
                        { w: 1200, h: 13000 },
                        { w: 1200, h: 491 },
                        { w: 2400, h: 1696 },
                      ],
                    },
                  },
                },
              }),
          } as unknown as Response);
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ result: { data: { json: { id: 's', slug: 'x', coverUrl: cover } } } }),
        } as unknown as Response);
      }),
    );
    const { mtPages } = await import('../../src/services/discovery/mangatime');
    const result = await mtPages('x', 945);
    expect(result.pages).toEqual([pages[0], pages[2]]);
    expect(result.pageCount).toBe(2);
  });
});
