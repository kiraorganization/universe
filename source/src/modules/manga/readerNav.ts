/**
 * Where a chapter's neighbours point. The reader is handed both neighbours when a
 * chapter opens, and this turns one of them back into a reader link so the end of
 * a chapter keeps the same source and the same work.
 */
export interface ChapterNeighbour {
  number?: string;
  id?: string;
  title?: string;
}

export interface ChapterLinkInput {
  workId: string;
  chapterId: string;
  current: ChapterNeighbour;
  prefix: 'pv' | 'nx';
  source: 'az' | 'mt' | '3q' | 'rq' | 'mr' | 'm9' | null;
  slug?: string | null;
}

export function chapterHref({ workId, chapterId, current, prefix, source, slug }: ChapterLinkInput): string {
  const query = new URLSearchParams();
  const number = current.number ?? '';
  const title = current.title ?? '';
  if (number) query.set('n', number);
  if (title) query.set('t', title);
  if (source === 'az' && slug) {
    query.set('src', 'az');
    query.set('slug', slug);
  } else if (source === 'mt' && slug) {
    query.set('src', 'mt');
    query.set('slug', slug);
  } else if (source === 'rq' && slug) {
    query.set('src', 'rq');
    query.set('slug', slug);
  } else if (source === 'm9' && slug) {
    query.set('src', 'm9');
    query.set('slug', slug);
  } else if (source === 'mr' && slug) {
    query.set('src', 'mr');
    query.set('slug', slug);
  } else if (source === '3q' && slug) {
    query.set('src', '3q');
    query.set('slug', slug);
    if (number) query.set('cu', `https://3asq.online/manga/${slug}/${number}/`);
  }
  const id = current.id || chapterId;
  return `/manga/${workId}/stream/${id}?${query.toString()}`;
}

/** The reader's own query string for a neighbour, read from the page URL. */
export function neighbourFrom(params: URLSearchParams, prefix: 'pv' | 'nx'): ChapterNeighbour | null {
  const number = params.get(prefix) ?? '';
  const id = params.get(`${prefix}i`) ?? '';
  const title = params.get(`${prefix}t`) ?? '';
  if (!number && !id) return null;
  return { number, id, title };
}
