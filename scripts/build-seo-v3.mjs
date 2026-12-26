/**
 * Static SEO pages.
 *
 * The app is a hash-routed single page, and a crawler never walks `#/...` links.
 * So the build writes one real page per catalogue work, with the title, the
 * description, the social tags and the structured data already in the HTML it
 * serves — not injected later by JavaScript. The page then hands the visitor to
 * the app at the same work.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const DIST = 'dist';
// Where the data lives. Locally it is public/; in the repository the same files
// sit at the root (library/, catalog/), so the workflow points this at '.' and
// the shard directory at catalog/.
const PUBLIC = process.env.SEO_PUBLIC || 'public';
const SHARDS = process.env.SEO_SHARDS || PUBLIC;
const BASE = 'https://kiraorganization.github.io/universe';
const SITE = 'مانجا فلاش';

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The curated sections: the works a reader actually sees on the site. */
async function loadSections() {
  const dir = path.join(PUBLIC, 'library');
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json') && name !== 'index.json' && name !== 'dedupe-report.json');
  const rows = [];
  for (const file of files) {
    const data = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
    if (!Array.isArray(data)) continue;
    for (const row of data) {
      if (!row?.id) continue;
      rows.push({
        id: row.id,
        // The name this site prints is the Arabic one. An English heading on an
        // Arabic page reads as unfinished, and the row already carries the Arabic
        // name for almost every work: it was simply not the first choice here.
        title: row.title_arabic || row.title_english || row.title_original || row.id,
        titleAr: row.title_arabic || null,
        // The address is built from the Latin name so existing links keep working
        // and a shared URL stays typeable.
        slugTitle: row.title_original || row.title_english || row.id,
        origin: row.section,
        year: row.year ?? null,
        status: row.status ?? null,
        cover: row.cover_url ?? null,
        section: row.section,
        // The name the reader resolves this row's chapters through. It is the
        // join key for chapters.json, so it travels with the row.
        readSlug: row.read_source?.slug ?? null,
        // Dead slugs the merge recorded on the surviving row: each one gets a
        // static forwarder so an old link from outside the app still lands.
        aliases: Array.isArray(row.aliases) ? row.aliases.filter((a) => typeof a === 'string') : [],
        description: row.description_arabic ?? null,
      });
    }
  }
  return rows;
}

async function loadWorks() {
  const files = (await readdir(SHARDS)).filter((name) => /^shard-\d+\.json$/.test(name)).sort();
  const works = [];
  for (const file of files) {
    const rows = JSON.parse(await readFile(path.join(SHARDS, file), 'utf8'));
    for (const row of rows) {
      if (!row?.id || !row?.title) continue;
      works.push(row);
    }
  }
  return works;
}

/** The readable part of a URL: the work's own name, never a bare id. */
const slugify = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** A path that names the work and still ends in its id, so no two works collide. */
function pathFor(work) {
  const id = String(work.id);
  // A section id is already a readable slug, so it is the address on its own;
  // a catalogue id is a UUID and needs the name in front of it.
  if (/^[a-z0-9-]+$/.test(id) && id.length <= 70) return id;
  const slug = slugify(work.slugTitle) || slugify(work.title) || 'work';
  return `${slug}-${id}`;
}

/** Where a work's own artwork is served from, when the build has it. */
function coverUrl(work) {
  if (!work.cover) return `${BASE}/icon-512.png`;
  const name = String(work.cover);
  if (name.startsWith('http')) return name;
  return `${BASE}/catalog/covers/${name}`;
}

const SECTION_LABEL = {
  korean_manhwa: 'مانهوا كورية',
  chinese_manhua: 'مانها صينية',
  web_novels: 'روايات إلكترونية',
  light_novels: 'روايات خفيفة',
  novels: 'روايات أدبية',
  books: 'كتب',
  comics: 'قصص مصورة',
};
const originLabel = (origin) =>
  SECTION_LABEL[origin] ?? (origin === 'manhwa' ? 'مانهوا كورية' : origin === 'manhua' ? 'مانها صينية' : 'مانجا');

function pageFor(work, info) {
  const ar = work.titleAr?.trim() || work.title;
  const title = `${ar} — ${SITE}`;
  const description = `${ar}${work.titleAr ? ` (${work.title})` : ''} — ${originLabel(work.origin)}${work.year ? ` · ${work.year}` : ''}${work.status === 'completed' ? ' · مكتمل' : ''}. اقرأ الفصول بالعربي على ${SITE}.`;
  const url = `${BASE}/manga/${pathFor(work)}/`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Book',
    name: ar,
    // Only a genuinely different name is an alternate name: repeating the Arabic
    // name under a second key told search engines nothing.
    ...(work.title && work.title !== ar ? { alternateName: work.title } : {}),
    url,
    image: coverUrl(work),
    inLanguage: 'ar',
    bookFormat: 'https://schema.org/ComicIssue',
    ...(work.year ? { datePublished: String(work.year) } : {}),
    publisher: { '@type': 'Organization', name: SITE },
  };
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${esc(url)}" />
<meta property="og:type" content="book" />
<meta property="og:site_name" content="${esc(SITE)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${esc(url)}" />
<meta property="og:image" content="${esc(coverUrl(work))}" />
<meta property="og:locale" content="ar_EG" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:image" content="${esc(coverUrl(work))}" />
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
<script>location.replace('${BASE}/#/sections/${work.section ?? ''}${work.section ? '/' : ''}${work.section ? work.id : ''}');</script>
</head>
<body style="background:#09090D;color:#EDEDF2;font-family:system-ui;padding:24px">
<h1 style="font-size:20px">${esc(ar)}</h1>
<p style="color:#A0A0AE">${esc(description)}</p>
<p><a style="color:#8B7CFF" href="${BASE}/#/sections/${work.section ?? ''}${work.section ? '/' : ''}${work.section ? work.id : ''}">افتح العمل في ${esc(SITE)}</a></p>
<img src="${esc(coverUrl(work))}" alt="${esc(ar)}" style="max-width:220px;border-radius:12px" />
<h2 style="font-size:16px;margin-top:24px">الفصول (${info ? info.numbers.length : 0})</h2>
<ul style="line-height:1.9">
${(info ? info.numbers : [])
  .map(
    (n) =>
      `<li><a style="color:#8B7CFF" href="${
        info.novel
          ? `${BASE}/#/novels/${esc(work.id)}/read/${n}`
          : `${BASE}/#/manga/${esc(work.id)}/stream/${n}?${new URLSearchParams({ src: 'st', slug: info.slug || String(work.id), n: String(n) }).toString()}`
      }">الفصل ${n}</a></li>`,
  )
  .join('\n')}
</ul>
</body>
</html>
`;
}




// The sections are the works the site actually presents, so every one of them
// gets a page. The raw catalogue behind them is a listing, not a shelf: giving
// each of its eight thousand rows a page would bury the real ones.
const allWorks = await loadSections();

// Only a work we can actually open gets a page. chapters.json is the file the
// reader serves from, and an entry carries the site's own work_id, so the set is
// exact: a work with at least one chapter holding two or more pages.
// A chapters.json entry is keyed by the work's own slug, and read_source.slug
// is the name the reader resolves through. The entry's work_id is a second
// field and it is not reliable: the demonic-emperor entry carries
// work_id magic-emperor, which names a different work, so joining on work_id
// gave that work a page and left demonic-emperor, with 954 chapters, a 404.
// The entry key and its slug decide; work_id is only a fallback.
// A chapters.json entry is keyed by the work's own slug, and read_source.slug
// is the name the reader resolves through. The entry's work_id is a second
// field and it is not reliable: the demonic-emperor entry carries
// work_id magic-emperor, which names a different work, so joining on work_id
// gave that work a page and left demonic-emperor, with 954 chapters, a 404.
// The entry key and its slug decide; work_id is only a fallback for an entry
// no shelf row claims by name.
const entries = [];
try {
  const chapters = JSON.parse(await readFile(path.join(PUBLIC, 'chapters.json'), 'utf8'));
  for (const [key, entry] of Object.entries(chapters)) {
    // An image work lists its pages per chapter; a novel lists chapter numbers.
    // Both shapes are served, so both count, and each gets its own kind of link.
    const pages = entry?.pages;
    const hasPages = pages && typeof pages === 'object' && Object.keys(pages).length > 0;
    const isNovel = String(entry?.kind ?? '') === 'novel';
    let numbers = [];
    if (isNovel && Array.isArray(entry?.chapters)) {
      numbers = entry.chapters.map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    } else if (hasPages) {
      numbers = Object.keys(pages)
        .map(Number)
        .filter((n) => Number.isFinite(n) && (pages[String(n)] || []).length >= 2)
        .sort((a, b) => a - b);
    } else if (Array.isArray(entry?.chapters)) {
      numbers = entry.chapters.map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    }
    if (!numbers.length) continue;
    entries.push({
      key: String(key).trim(),
      slug: String(entry?.slug ?? '').trim(),
      workId: String(entry?.work_id ?? '').trim(),
      info: { slug: String(entry?.slug || key).trim(), numbers, novel: isNovel },
    });
  }
} catch {
  /* a missing chapters.json leaves the set empty rather than inventing works */
}

const hostedBySlug = new Map();
for (const row of entries) {
  for (const name of [row.key, row.slug]) {
    if (name && !hostedBySlug.has(name)) hostedBySlug.set(name, row.info);
  }
}

/** The entry a shelf row opens, resolved the same way the reader resolves it. */
const hostedFor = (work) => {
  for (const name of [work.readSlug, work.id]) {
    const key = String(name ?? '').trim();
    if (key && hostedBySlug.has(key)) return hostedBySlug.get(key);
  }
  return null;
};

const works = [];
const claimed = new Set();
for (const work of allWorks) {
  const info = hostedFor(work);
  if (!info) continue;
  claimed.add(info);
  works.push({ ...work, info });
}

// The work_id fallback, only for an entry no shelf row already opens by name:
// otherwise a row whose name happens to be another entry's work_id would show
// that entry's chapters under its own title.
const hostedByWorkId = new Map();
for (const row of entries) {
  if (!row.workId || claimed.has(row.info) || hostedBySlug.has(row.workId)) continue;
  if (!hostedByWorkId.has(row.workId)) hostedByWorkId.set(row.workId, row.info);
}
const pageIds = new Set(works.map((work) => String(work.id)));
for (const work of allWorks) {
  if (pageIds.has(String(work.id))) continue;
  for (const name of [work.readSlug, work.id]) {
    const key = String(name ?? '').trim();
    const info = key ? hostedByWorkId.get(key) : null;
    if (!info) continue;
    works.push({ ...work, info });
    pageIds.add(String(work.id));
    break;
  }
}
console.log(`seo: ${entries.length} chapter entries, ${works.length} works on a shelf`);

// The guard: a shelf row whose read_source.slug names an entry that serves
// chapters has to be in the page set. If it is not, the pages and the app
// disagree and a work the reader can open answers 404 to everyone else.
const missingPages = allWorks
  .filter((work) => {
    const slug = String(work.readSlug ?? '').trim();
    return slug && hostedBySlug.has(slug) && !pageIds.has(String(work.id));
  })
  .map((work) => work.id);
if (missingPages.length) {
  throw new Error(`page set omits ${missingPages.length} works whose chapters.json entry serves chapters: ${missingPages.join(', ')}`);
}

const coverMap = Object.fromEntries(works.filter((work) => work.cover).map((work) => [work.id, work.cover]));
// The dist directory is a build artifact and is not in the repository, so a run
// in CI has to create it. Without this the whole job died here with ENOENT and
// no work page was ever written.
await mkdir(DIST, { recursive: true });
await writeFile(path.join(DIST, 'covers.json'), JSON.stringify(coverMap), 'utf8');

const today = new Date().toISOString().slice(0, 10);
const urls = works.map((work) => ({ loc: `${BASE}/manga/${pathFor(work)}/`, lastmod: today }));
let written = 0;
// Ten thousand small files: written in parallel batches, one directory each.
const CHUNK = 200;
for (let i = 0; i < works.length; i += CHUNK) {
  const batch = works.slice(i, i + CHUNK);
  await Promise.all(
    batch.map(async (work) => {
      const dir = path.join(DIST, 'manga', pathFor(work));
      await mkdir(dir, { recursive: true });
      const info = work.info ?? null;
      const html = pageFor(work, info);
      if (!/href="[^"]*\/(stream|read)\//.test(html)) {
        throw new Error(`page for ${work.id} has no chapter links; refusing to publish a page that opens empty`);
      }
      await writeFile(path.join(dir, 'index.html'), html, 'utf8');
    }),
  );
  written += batch.length;
}

// An address that was published before keeps working: the old id-only path
// forwards to the named one instead of turning into a 404.
let redirected = 0;
for (const work of works) {
  const oldDir = path.join(DIST, 'manga', String(work.id));
  const newPath = pathFor(work);
  if (newPath === String(work.id)) continue;
  await mkdir(oldDir, { recursive: true });
  await writeFile(
    path.join(oldDir, 'index.html'),
    `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<title>${esc(work.titleAr || work.title)} — ${esc(SITE)}</title>
<link rel="canonical" href="${BASE}/manga/${newPath}/" />
<meta http-equiv="refresh" content="0;url=${BASE}/manga/${newPath}/" />
</head><body><a href="${BASE}/manga/${newPath}/">${esc(work.titleAr || work.title)}</a></body></html>`,
    'utf8',
  );
  redirected += 1;
}

// A merged-away slug is recorded in the surviving row's aliases. The app resolves
// it, so a reader inside the app lands on the survivor; without a file here an old
// link from a search engine gets a 404 instead. Each alias gets the same forwarder.
const pageSlugs = new Set(works.map((work) => pathFor(work)));
for (const work of works) {
  const target = pathFor(work);
  for (const alias of work.aliases ?? []) {
    const slug = slugify(alias);
    if (!slug || pageSlugs.has(slug) || slug === String(work.id)) continue;
    const dir = path.join(DIST, 'manga', slug);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'index.html'),
      `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<title>${esc(work.titleAr || work.title)} — ${esc(SITE)}</title>
<link rel="canonical" href="${BASE}/manga/${target}/" />
<meta http-equiv="refresh" content="0;url=${BASE}/manga/${target}/" />
</head><body><a href="${BASE}/manga/${target}/">${esc(work.titleAr || work.title)}</a></body></html>`,
      'utf8',
    );
    redirected += 1;
  }
}

// A sitemap holds at most 50,000 addresses; this one stays well inside that.
const head = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
const body = urls.map((row) => `  <url><loc>${esc(row.loc)}</loc><lastmod>${row.lastmod}</lastmod></url>`).join('\n');
const home = `  <url><loc>${BASE}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq></url>`;
await writeFile(path.join(DIST, 'sitemap.xml'), `${head}${home}\n${body}\n</urlset>\n`, 'utf8');

const robots = `User-agent: *\nAllow: /\n\nSitemap: ${BASE}/sitemap.xml\n`;
await writeFile(path.join(DIST, 'robots.txt'), robots, 'utf8');

console.log(`seo: ${written} work pages, ${redirected} old paths forwarded, sitemap with ${urls.length + 1} urls`);
