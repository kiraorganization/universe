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

/**
 * The words a source page adds to a work's own heading: its section, its chapter
 * count, and the word "translated". They belong to the page, not to the name.
 */
const JUNK_PART = [/^مانها?$/i, /^مانهوا$/i, /^مانجا$/i, /^مترجم(ة|ه)?$/, /^الفصل\s*\d+$/, /^\d+$/, /^manga$/i, /^manhwa$/i, /^manhua$/i];

function stripJunk(text) {
  return String(text ?? '')
    .replace(/الفصل\s*\d+/g, ' ')
    .replace(/مترجم(ة|ه)?/g, ' ')
    .replace(/(^|\s)(مانها|مانهوا|مانجا|manga|manhwa|manhua)(\s|$)/gi, ' ')
    .replace(/…+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How much of a text is Arabic letters: the name on an Arabic page is the Arabic one. */
function arabicShare(text) {
  const letters = [...text].filter((char) => /\p{L}/u.test(char));
  if (!letters.length) return 0;
  return letters.filter((char) => /[\u0600-\u06FF]/.test(char)).length / letters.length;
}

/**
 * A work's name, read from the fields the catalogue itself uses.
 *
 * A source page's heading is not a name: it reads "Magic empire مانها الفصل 952 –
 * امبراطور السحر … مترجم". Taking that text into a title tag puts the source's
 * own furniture in front of Google and every link preview. So each candidate is
 * split on the separators a heading uses, the parts that are only section words
 * or a chapter count are dropped, and the most Arabic piece wins - the same name
 * the catalogue shows, never the source's sentence.
 */
function nameFrom(row) {
  const parts = [row.title_arabic, row.title_english, row.title_original, row.title]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
    // Only the separators a source heading uses. A hyphen inside a name stays:
    // "بلاك كلوفر - الموسم الثاني" is one title, not two.
    .flatMap((value) => value.split(/\s*[–—|]\s*|…+/))
    .map(stripJunk)
    .filter(Boolean)
    .filter((part) => !JUNK_PART.some((re) => re.test(part)));
  if (!parts.length) return '';
  const arabic = parts
    .filter((part) => arabicShare(part) >= 0.5)
    .sort((a, b) => arabicShare(b) - arabicShare(a) || b.length - a.length);
  if (arabic.length) return arabic[0];
  return parts.sort((a, b) => b.length - a.length)[0];
}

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
        title: stripJunk(row.title_english || row.title_original || row.title_arabic) || row.id,
        titleAr: nameFrom(row) || null,
        origin: row.section,
        year: row.year ?? null,
        status: row.status ?? null,
        cover: row.cover_url ?? null,
        section: row.section,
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
  const slug = slugify(work.title) || slugify(work.titleAr) || 'work';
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

function pageFor(work) {
  const ar = work.titleAr?.trim() || work.title;
  const title = `${ar} — ${SITE}`;
  const description = `${ar}${work.titleAr ? ` (${work.title})` : ''} — ${originLabel(work.origin)}${work.year ? ` · ${work.year}` : ''}${work.status === 'completed' ? ' · مكتمل' : ''}. اقرأ الفصول بالعربي على ${SITE}.`;
  const url = `${BASE}/manga/${pathFor(work)}/`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Book',
    name: ar,
    alternateName: work.title,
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
</body>
</html>
`;
}




// The sections are the works the site actually presents, so every one of them
// gets a page. The raw catalogue behind them is a listing, not a shelf: giving
// each of its eight thousand rows a page would bury the real ones.
const works = await loadSections();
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
      await writeFile(path.join(dir, 'index.html'), pageFor(work), 'utf8');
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

// A sitemap holds at most 50,000 addresses; this one stays well inside that.
const head = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
const body = urls.map((row) => `  <url><loc>${esc(row.loc)}</loc><lastmod>${row.lastmod}</lastmod></url>`).join('\n');
const home = `  <url><loc>${BASE}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq></url>`;
await writeFile(path.join(DIST, 'sitemap.xml'), `${head}${home}\n${body}\n</urlset>\n`, 'utf8');

const robots = `User-agent: *\nAllow: /\n\nSitemap: ${BASE}/sitemap.xml\n`;
await writeFile(path.join(DIST, 'robots.txt'), robots, 'utf8');

console.log(`seo: ${written} work pages, ${redirected} old paths forwarded, sitemap with ${urls.length + 1} urls`);
