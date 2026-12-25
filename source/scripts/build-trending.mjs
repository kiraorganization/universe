/**
 * The works the Arabic source publishes and updates most, for the shelf of
 * "most read" works on the catalogue page.
 *
 * Only a work whose newest chapter actually opens is written out: a card that
 * leads to a chapter with no pictures is worse than no card at all. Every entry
 * carries the chapter count the source itself lists and the number of its
 * newest chapter, so the card can say both without guessing.
 */
import { writeFile } from 'node:fs/promises';

const BASE = 'https://man9a.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36';
const LIMIT = 24;

const get = async (url) => {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return await res.text();
};

const unique = (rows) => [...new Set(rows)];

const numbers = (html) => {
  const json = html.match(/\\"chapters\\":\[(.*?)\]/s);
  const found = new Set();
  if (json) for (const m of json[1].matchAll(/\\"number\\":(\d+(?:\.\d+)?)/g)) found.add(Number(m[1]));
  for (const m of html.matchAll(/href="\/read\/[^"]+?\/(\d+(?:\.\d+)?)"/g)) found.add(Number(m[1]));
  return [...found].filter((n) => n > 0).sort((a, b) => a - b);
};

const titleOf = (html, fallback) => {
  const raw = (html.match(/<title>([^<]*)<\/title>/i) ?? [])[1] ?? fallback;
  return raw
    .replace(/&amp;/g, '&')
    .replace(/^مانهوا\s+|^مانها\s+/u, '')
    .split('—')[0]
    .split('|')[0]
    .trim();
};

const coverOf = (html) => {
  const m =
    html.match(/src="(\/api\/stream\/image\?url=[^"]+)"/) ??
    html.match(/src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
  if (!m) return null;
  return m[1].startsWith('/') ? `${BASE}${m[1]}`.replace(/&amp;/g, '&') : m[1].replace(/&amp;/g, '&');
};

/** A chapter that answers with at least two pictures is one a reader can open. */
const readable = async (slug, chapter) => {
  try {
    const html = await get(`${BASE}/read/${slug}/${chapter}`);
    const id = (html.match(/chapterId=([0-9a-f]{16,})/i) ?? [])[1];
    if (id) {
      const res = await fetch(`${BASE}/api/chapters/${id}`, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const body = await res.json();
        const pages = (body?.chapter?.pages ?? []).filter((p) => typeof p === 'string' && p.startsWith('http'));
        if (pages.length >= 2) return pages.length;
      }
    }
    const fallback = [...html.matchAll(/data-src="(https?:\/\/[^"]+\.(?:webp|jpg|jpeg|png))"/gi)];
    return fallback.length >= 2 ? fallback.length : 0;
  } catch {
    return 0;
  }
};

const listing = async (kind) => {
  try {
    const html = await get(`${BASE}/${kind}?sort=popular`);
    return unique([...html.matchAll(new RegExp(`/${kind}/([a-z0-9-]+)`, 'g'))].map((m) => m[1]));
  } catch {
    return [];
  }
};

const candidates = [
  ...(await listing('manhwa')).map((slug) => ({ slug, kind: 'manhwa' })),
  ...(await listing('manhua')).map((slug) => ({ slug, kind: 'manhua' })),
];

const out = [];
for (const item of candidates) {
  if (out.length >= LIMIT) break;
  try {
    const html = await get(`${BASE}/${item.kind}/${item.slug}`);
    const chapters = numbers(html);
    if (!chapters.length) continue;
    const latest = chapters[chapters.length - 1];
    const pages = await readable(item.slug, latest);
    if (!pages) continue;
    out.push({
      slug: item.slug,
      kind: item.kind,
      title: titleOf(html, item.slug),
      cover: coverOf(html),
      chapters: chapters.length,
      latest,
      pages,
    });
  } catch {
    /* a work the source does not answer for is left out, never invented */
  }
}

const payload = { generatedAt: new Date().toISOString(), source: 'man9a.net', works: out };
await writeFile('./public/trending.json', JSON.stringify(payload, null, 0), 'utf8');
console.log(`trending: ${out.length} works, newest ${out.map((w) => w.latest).slice(0, 5).join(', ')}`);
