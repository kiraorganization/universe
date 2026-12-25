import { readFileSync } from 'node:fs';

// Builds latest.json: the newest chapters on the Arabic source, as metadata only.
// Nothing of the source's pages is stored here; the app reads them at the source.
const PROXY = 'https://kira-universe-sync.pages.dev/api/proxy?url=';
const proxied = (u) => PROXY + encodeURIComponent(u);
const PAGES = 10;

async function get(url) {
  const res = await fetch(proxied(url), { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.text();
}

function parseEntries(xml) {
  const out = [];
  const re = /<url>([\s\S]*?)<\/url>/g;
  let m;
  while ((m = re.exec(xml))) {
    const loc = (m[1].match(/<loc>([^<]+)<\/loc>/) || [])[1];
    const mod = (m[1].match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
    if (!loc) continue;
    const hit = loc.match(/\/manga\/([^/]+)\/(\d+(?:[.-]\d+)?)\/?$/);
    if (!hit) continue;
    out.push({ slug: hit[1], chapter: hit[2], url: loc, date: mod || null });
  }
  return out;
}

const all = [];
for (let i = 1; i <= PAGES; i += 1) {
  const xml = await get(`https://3asq.online/wp-manga-chapters-sitemap${i}.xml`);
  all.push(...parseEntries(xml));
  console.log('sitemap', i, 'entries', all.length);
}
all.sort((a, b) => String(b.date).localeCompare(String(a.date)));

// Every work that appears in the chapter sitemaps, matched to the catalogue by its
// slug: only works the catalogue knows as manhwa or manhua are kept.
const byTitle = new Map();
{
  const catalogue = JSON.parse(readFileSync('./manifest.json', 'utf8'));
  for (const entry of catalogue.shards) {
    const rows = JSON.parse(readFileSync(`./${entry.file}`, 'utf8'));
    for (const w of rows) byTitle.set(normTitle(w.title), w.origin);
  }
  for (const w of JSON.parse(readFileSync('./pinned.json', 'utf8'))) {
    byTitle.set(normTitle(w.title), w.origin);
  }
}
function normTitle(t) {
  return (t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function kindOf(text) {
  const n = normTitle(text);
  if (!n) return null;
  const direct = byTitle.get(n);
  if (direct) return direct;
  // Season and part markers are not part of the work's name; nothing else is fuzzy,
  // so a work the catalogue does not carry by this exact name stays out.
  const stripped = n
    .split(' ')
    .filter((w) => w && !/^s\d+$/.test(w) && !/^(season|part)\d*$/.test(w))
    .join(' ');
  return byTitle.get(stripped) ?? null;
}
const slugKind = {};
for (const row of all) {
  if (slugKind[row.slug] === undefined) slugKind[row.slug] = kindOf(row.slug.replace(/-/g, ' '));
}
const wanted = Object.keys(slugKind).filter((slug) => slugKind[slug]);
console.log('works matched to manhwa/manhua', wanted.length, 'of', Object.keys(slugKind).length);

const series = {};
async function fetchSeries(slug) {
  try {
    const html = await get(`https://3asq.online/manga/${slug}/`);
    const ogTitle = (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '';
    const pick = (ogTitle || h1).replace(/<[^>]+>/g, ' ').replace(/&#\d+;/g, ' ').replace(/\s+/g, ' ').trim();
    const title = pick
      .replace(/^مانجا\s+/, '')
      .replace(/\s*[-|]\s*(مانجا العاشق|العاشق|3asq).*$/i, '')
      .trim() || slug;
    const cover = (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1] || null;
    series[slug] = { title, cover };
  } catch (err) {
    series[slug] = { title: null, cover: null };
  }
}

const queue = [...wanted];
async function worker() {
  while (queue.length) {
    const slug = queue.shift();
    if (slug) await fetchSeries(slug);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log('series fetched', Object.keys(series).length);

const typed = slugKind;
const keptSlugs = new Set(wanted.filter((slug) => series[slug] && series[slug].title));
console.log('series kept as manhwa/manhua', keptSlugs.size, 'of', Object.keys(series).length);

const items = all
  .filter((row) => keptSlugs.has(row.slug) && series[row.slug] && series[row.slug].title)
  .slice(0, 120)
  .filter((row, index, arr) => arr.findIndex((other) => other.slug === row.slug) === index)
  .map((row) => ({
    slug: row.slug,
    work: series[row.slug].title,
    cover: series[row.slug].cover,
    origin: typed[row.slug],
    chapter: row.chapter,
    url: row.url,
    date: row.date,
  }));

const chaptersBySlug = {};
for (const row of all) {
  if (!keptSlugs.has(row.slug) || !series[row.slug] || !series[row.slug].title) continue;
  const list = (chaptersBySlug[row.slug] ||= { work: series[row.slug].title, cover: series[row.slug].cover, chapters: [] });
  if (list.chapters.length < 300) list.chapters.push({ chapter: row.chapter, url: row.url, date: row.date });
}


// --- man9a.net: Arabic manhwa/manhua, updated by the minute -------------------
// Only the listing is read here: work name, chapter number, type and time. The
// chapter itself is never copied; it opens at the source.
function parseMan9a(html) {
  const rows = [];
  const re = /<a[^>]*title="([^"]+)"[^>]*href="\/(manhwa|manhua)\/([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const window = html.slice(m.index, m.index + 1400);
    const chapter = window.match(/href="\/read\/[^"]+\/([0-9.]+)"/);
    const time = window.match(/<time dateTime="([^"]+)"/);
    // The cover sits just before the title link, not after it.
    const before = html.slice(Math.max(0, m.index - 3600), m.index);
    const raw = before.match(/src="(\/api\/stream\/image\?url=[^"]+)"/) || before.match(/src="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
    const cover = raw
      ? (raw[1].startsWith('/') ? `https://man9a.net${raw[1]}` : raw[1]).replace(/&amp;/g, '&')
      : null;
    if (!chapter || !time) continue;
    rows.push({
      source: 'man9a',
      slug: m[3],
      work: m[1],
      kind: m[2] === 'manhua' ? 'manhua' : 'manhwa',
      cover,
      chapter: chapter[1],
      url: `https://man9a.net/read/${m[3]}/${chapter[1]}`,
      page: `https://man9a.net/${m[2]}/${m[3]}`,
      date: time[1],
    });
  }
  const seen = new Set();
  return rows.filter((row) => {
    const key = `${row.slug}:${row.chapter}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

let man9a = [];
try {
  const html = await (await fetch('https://man9a.net/', {
    headers: { 'user-agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(20000),
  })).text();
  man9a = parseMan9a(html);
  console.log('man9a rows', man9a.length);
} catch (err) {
  console.log('man9a failed', String(err).slice(0, 80));
}

// Newest first across both sources: the Arabic manhwa/manhua feed is what the
// person sees first, and a row that cannot be read inside the app says so.

// --- azorafly.com: Arabic manhwa/manhua whose chapter pages are server-rendered --
// Only the listing is read: series name, chapter number, time and whether the
// chapter is open to read. Nothing of the source's pages is stored.
function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'");
}

function parseAzora(html) {
  // Series objects carry the real type, keyed by post id. A chapter's own
  // mangaPostId is the only reliable link back to its series: guessing from
  // nearby markup mixed novels into the feed.
  const series = new Map();
  const sre = /\{id:(\d+),slug:"([a-z0-9][a-z0-9-]*)",postTitle:"((?:[^"\\]|\\.)*)",featuredImage:"[^"]*",seriesType:"(MANHWA|MANHUA|MANGA|NOVEL)"/g;
  let s;
  while ((s = sre.exec(html))) {
    series.set(Number(s[1]), {
      slug: s[2],
      title: decodeEntities(s[3].replace(/\\"/g, '"')),
      type: s[4],
    });
  }
  const rows = [];
  const re = /\{id:\d+,number:([\d.]+),title:"[^"]*",featuredImage:"[^"]*",slug:"chapter-([\d.]+)",mangaPostId:(\d+),isLocked:(!0|!1|true|false)[^}]*?updatedAt:"([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const info = series.get(Number(m[3]));
    // Unknown series: drop the row instead of labelling it with a guess.
    if (!info) continue;
    if (info.type !== 'MANHWA' && info.type !== 'MANHUA') continue;
    const locked = m[4] === '!0' || m[4] === 'true';
    rows.push({
      source: 'azora',
      slug: info.slug,
      work: info.title.replace(/\s*(رواية|مانهوا|مانجا|مانها)\s*$/u, '').trim(),
      kind: info.type === 'MANHUA' ? 'manhua' : 'manhwa',
      cover: null,
      chapter: m[1],
      url: `https://azorafly.com/series/${info.slug}/chapter-${m[1]}`,
      page: `https://azorafly.com/series/${info.slug}`,
      date: m[5],
      locked,
      postId: Number(m[3]),
    });
  }
  const seen = new Set();
  return rows
    .filter((row) => {
      const key = `${row.slug}:${row.chapter}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

async function azoraSeriesTitle(slug) {
  try {
    const res = await fetch(`https://azorafly.com/series/${slug}`, {
      headers: { 'user-agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const og = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ?? html.match(/<h1[^>]*>([^<]{2,120})</i);
    const raw = (og?.[1] ?? '').replace(/&amp;/g, '&').trim();
    return raw ? raw.replace(/\s*[-|]\s*Azora.*$/i, '').trim() : null;
  } catch {
    return null;
  }
}

let azora = [];
try {
  const html = await (await fetch('https://azorafly.com/', {
    headers: { 'user-agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(25000),
  })).text();
  azora = parseAzora(html).filter((row) => !row.locked).slice(0, 40);
  // The listing carries chapter titles, not series titles; the series page does.
  const slugs = [...new Set(azora.map((row) => row.slug))].slice(0, 24);
  const titles = {};
  for (let i = 0; i < slugs.length; i += 6) {
    const batch = slugs.slice(i, i + 6);
    const found = await Promise.all(batch.map((slug) => azoraSeriesTitle(slug)));
    batch.forEach((slug, index) => {
      if (found[index]) titles[slug] = found[index];
    });
  }
  azora = azora.map((row) => ({ ...row, work: titles[row.slug] ?? row.work }));
  console.log('azora rows', azora.length, 'of', parseAzora(html).length);
} catch (err) {
  console.log('azora failed', String(err).slice(0, 80));
}

const mergedRaw = [...azora, ...man9a, ...items.map((row) => ({ ...row, source: '3asq', kind: row.origin, page: row.url }))]
  // One row per work: the same series arriving from two sources must not show twice.
  .filter((row, index, all) => {
    const key = String(row.work || '')
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    return all.findIndex((other) => String(other.work || '')
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() === key) === index;
  })
  .sort((a, b) => String(b.date).localeCompare(String(a.date)))
  .slice(0, 120)
  .map((row) => ({ ...row, work: decodeEntities(String(row.work ?? '')) }));
const merged = mergedRaw;

const out = { generatedAt: new Date().toISOString(), sources: ['man9a.net', '3asq.online'], items: merged, works: chaptersBySlug };
await (await import('node:fs/promises')).writeFile('./latest.json', JSON.stringify(out));
console.log('items', items.length, 'works', Object.keys(chaptersBySlug).length);
console.log(JSON.stringify(items.slice(0, 5), null, 1));
