import { describe, expect, it } from 'vitest';
import { chapterHref, neighbourFrom } from '../../src/modules/manga/readerNav';

/**
 * The end of a chapter must point at the chapter that really comes next, on the
 * same source, with the same work. These hold the two halves of that: reading the
 * neighbour out of the reader's own URL, and building the link back.
 */
describe('reader chapter navigation', () => {
  it('reads the next chapter out of the reader URL', () => {
    const params = new URLSearchParams({ n: '12', nx: '13', nxi: 'mt:13', nxt: 'فصل ١٣' });
    expect(neighbourFrom(params, 'nx')).toEqual({ number: '13', id: 'mt:13', title: 'فصل ١٣' });
    expect(neighbourFrom(params, 'pv')).toBeNull();
  });

  it('builds a MangaTime link that keeps the source and the work', () => {
    const href = chapterHref({
      workId: 'work_1',
      chapterId: 'mt:12',
      current: { number: '13', id: 'mt:13', title: 'فصل ١٣' },
      prefix: 'nx',
      source: 'mt',
      slug: 'magic-emperor',
    });
    expect(href).toBe('/manga/work_1/stream/mt:13?n=13&t=%D9%81%D8%B5%D9%84+%D9%A1%D9%A3&src=mt&slug=magic-emperor');
  });

  it('falls back to the current chapter id when the neighbour has none', () => {
    const href = chapterHref({
      workId: 'work_1',
      chapterId: 'abc-123',
      current: { number: '2' },
      prefix: 'pv',
      source: null,
      slug: null,
    });
    expect(href).toBe('/manga/work_1/stream/abc-123?n=2');
  });
});
