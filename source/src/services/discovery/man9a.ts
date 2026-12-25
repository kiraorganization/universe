import { proxiedUrl } from './arabicChapters';

/**
 * A work on the Arabic source, read from its own page: the whole chapter list,
 * not just the newest one. Nothing is stored here; the list is asked for when the
 * work page opens.
 */
export interface Man9aChapter {
  n: string;
  url: string;
}

export interface Man9aWork {
  title: string;
  cover: string | null;
  kind: 'manhwa' | 'manhua';
  chapters: Man9aChapter[];
}

export async function man9aWork(slug: string, kind: 'manhwa' | 'manhua' = 'manhwa'): Promise<Man9aWork> {
  const page = `https://man9a.net/${kind}/${slug}`;
  const res = await fetch(proxiedUrl(page), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`source ${res.status}`);
  const html = await res.text();

  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  let title = (titleMatch?.[1] ?? slug).replace(/&amp;/g, '&').trim();
  title = title.replace(/^مانهوا\s+|^مانها\s+/u, '').split('(')[0].trim();

  const coverMatch =
    html.match(/src="(\/api\/stream\/image\?url=[^"]+)"/) ?? html.match(/src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
  const cover = coverMatch ? (coverMatch[1].startsWith('/') ? `https://man9a.net${coverMatch[1]}` : coverMatch[1]).replace(/&amp;/g, '&') : null;

  const seen = new Set<string>();
  const chapters: Man9aChapter[] = [];
  // The page ships its whole chapter list as JSON, not only as links. Reading the
  // links alone lost every chapter the page did not render a link for, which is
  // why a work could jump from chapter 1 to chapter 37.
  const jsonList = html.match(/\\"chapters\\":\[(.*?)\]/s);
  if (jsonList) {
    const numRe = /\\"number\\":(\d+(?:\.\d+)?)/g;
    let nm: RegExpExecArray | null;
    while ((nm = numRe.exec(jsonList[1]))) {
      const n = nm[1];
      if (!n || n === '0' || seen.has(n)) continue;
      seen.add(n);
      chapters.push({ n, url: `https://man9a.net/read/${slug}/${n}` });
    }
  }
  const re = /href="(\/read\/[^"]+?\/(\d+(?:\.\d+)?))"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const n = m[2];
    if (!n || n === '0' || seen.has(n)) continue;
    seen.add(n);
    chapters.push({ n, url: `https://man9a.net${m[1]}` });
  }
  chapters.sort((a, b) => Number(a.n) - Number(b.n));
  return { title, cover, kind, chapters };
}

/**
 * The pages of one chapter. The source renders them in the chapter page itself,
 * so the list is read from there and handed to the reader like any other source.
 */
export async function man9aPages(slug: string, chapter: number): Promise<string[]> {
  const res = await fetch(proxiedUrl(`https://man9a.net/read/${slug}/${chapter}`), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`source ${res.status}`);
  const html = await res.text();

  // The chapter page renders only its first few pictures and loads the rest with
  // its own script, so the page's own answer for the chapter is asked instead:
  // it carries every page, in order. Reading the HTML alone is what made a
  // twenty-page chapter look like a three-page one.
  const chapterId = (html.match(/chapterId=([0-9a-f]{16,})/i) ?? [])[1];
  if (chapterId) {
    try {
      const api = await fetch(proxiedUrl(`https://man9a.net/api/chapters/${chapterId}`), {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      });
      if (api.ok) {
        const body = (await api.json()) as { chapter?: { pages?: unknown[] } };
        const pages = (body.chapter?.pages ?? [])
          .map((page) => (typeof page === 'string' ? page : ''))
          .filter((page) => page.startsWith('http'));
        if (pages.length >= 2) {
          // The pictures live on the source's own storage, which our proxy does
          // not carry; the source's image endpoint does carry them, so every page
          // is asked for through it.
          return pages.map(
            (page, index) =>
              `https://man9a.net/api/stream/image?url=${encodeURIComponent(page)}&slug=${encodeURIComponent(slug)}&ch=${chapter}&page=${index}&chapterId=${chapterId}`,
          );
        }
      }
    } catch {
      /* the page's own HTML below is still read as a fallback */
    }
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Some chapters carry a page index in the URL, others only list the images in
  // order. Both are read, the cover is dropped, and the source order is kept.
  const pages: string[] = [];
  const seen = new Set<string>();
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') ?? img.getAttribute('data-src') ?? '';
    if (!src.includes('/api/stream/image?url=') || src.includes('type=cover')) return;
    const url = src.startsWith('http') ? src : `https://man9a.net${src}`;
    if (seen.has(url)) return;
    seen.add(url);
    pages.push(url);
  });
  // Some chapters carry their page list only inside the page's JSON payload, with
  // no <img> tags at all, so the raw text is scanned too before giving up.
  if (pages.length < 2) {
    // The payload escapes its slashes (https:\/\/...), so both forms are matched
    // before the chapter is called unreadable.
    const raw = /https:\\?\/\\?\/man9a\.net\\?\/api\\?\/stream\\?\/image\?url=[^"'\\ ]+/g;
    const matches = html.match(raw) ?? [];
    for (const hit of matches) {
      const url = hit.replace(/\\\//g, '/').replace(/&amp;/g, '&');
      if (url.includes('type=cover') || seen.has(url)) continue;
      seen.add(url);
      pages.push(url);
    }
  }
  if (pages.length < 2) throw new Error('text-chapter');
  return pages;
}
