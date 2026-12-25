/**
 * One work, one card.
 *
 * The same title arrives from several sources under names that differ only in
 * punctuation, a leading "The", or an Arabic transliteration. This merges the
 * copies that are provably the same work, keeps everything the copies knew
 * (chapters, sources, names, artwork, description), removes the extra copies,
 * and writes a redirect so an old link still lands on the surviving card.
 *
 * It only merges what it can prove: members must share a primary title after
 * normalisation and must sit in the same section. A shared alias alone is not
 * identity — "Batman" is an alias of two different books.
 *
 * Run: node scripts/dedupe-identity.mjs [dir] [--write]
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DIR = process.argv[2] || 'public';
const WRITE = process.argv.includes('--write');

const fold = (v) =>
  String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A title reduced to the words that identify it: no punctuation, no article, no "(رواية)". */
const titleKey = (v) => {
  const f = fold(v)
    .replace(/\bروايه\b/g, '')
    .replace(/\bnovel\b/g, '');
  const words = f.split(' ').filter(Boolean);
  while (words.length && ['the', 'a', 'an'].includes(words[0])) words.shift();
  return words.join(' ');
};

/**
 * Copies that are not copies. Two books of the same franchise share the franchise
 * name as an alias, and a shared alias is not identity: "Batman" names a dozen
 * different books. Each of these was read by hand and left alone.
 */
const KEEP_APART = new Set([
  'batman-the-long-halloween',
  'hellboy-the-right-hand-of-doom',
  'the-boys-the-name-of-the-game',
  'wonder-woman-gods-and-mortals',
  'black-panther-a-nation-under-our-feet',
  'apotheosis',
]);

const newer = (a, b) => (b ?? 0) > (a ?? 0);
const longest = (a, b) => (String(b || '').length > String(a || '').length ? b : a);

async function libraryFiles() {
  const names = (await readdir(path.join(DIR, 'library'))).filter((f) => f.endsWith('.json') && f !== 'index.json' && f !== 'dedupe-report.json');
  const out = [];
  for (const file of names) {
    const rows = JSON.parse(await readFile(path.join(DIR, 'library', file), 'utf8'));
    if (!Array.isArray(rows)) continue;
    out.push({ file, rows });
  }
  return out;
}

async function shardFiles() {
  const names = (await readdir(path.join(DIR, 'catalog'))).filter((f) => /^shard-\d+\.json$/.test(f)).sort();
  const out = [];
  for (const file of names) out.push({ file, rows: JSON.parse(await readFile(path.join(DIR, 'catalog', file), 'utf8')) });
  return out;
}

function group(rows, keyOf, extraKey) {
  const map = new Map();
  for (const row of rows) {
    const keys = new Set();
    for (const name of keyOf(row)) {
      const k = titleKey(name);
      if (k) keys.add(`${extraKey(row)}|${k}`);
    }
    for (const k of keys) {
      if (!map.has(k)) map.set(k, []);
      const list = map.get(k);
      if (!list.includes(row)) list.push(row);
    }
  }
  return [...map.values()].filter((list) => list.length > 1);
}

function mergeLibrary(list) {
  const survivor = [...list].sort((a, b) => (b.chapters ?? 0) - (a.chapters ?? 0) || (b.rating_count ?? 0) - (a.rating_count ?? 0))[0];
  const aliases = new Set(Array.isArray(survivor.aliases) ? survivor.aliases : []);
  const sources = Array.isArray(survivor.sources) ? [...survivor.sources] : [];
  const authors = new Set(Array.isArray(survivor.author) ? survivor.author : survivor.author ? [survivor.author] : []);
  const seenSources = new Set(sources.map((s) => `${s.provider}|${s.url}|${s.field}`));
  for (const row of list) {
    if (row === survivor) continue;
    for (const name of [row.title_arabic, row.title_english, row.title_original]) {
      if (name && name !== survivor.title_arabic && name !== survivor.title_english && name !== survivor.title_original) aliases.add(name);
    }
    for (const s of Array.isArray(row.sources) ? row.sources : []) {
      const k = `${s.provider}|${s.url}|${s.field}`;
      if (!seenSources.has(k)) {
        seenSources.add(k);
        sources.push(s);
      }
    }
    for (const a of Array.isArray(row.author) ? row.author : row.author ? [row.author] : []) authors.add(a);
    if (newer(survivor.chapters, row.chapters)) survivor.chapters = row.chapters;
    survivor.description_arabic = longest(survivor.description_arabic, row.description_arabic);
    if (!survivor.cover_url && row.cover_url) survivor.cover_url = row.cover_url;
    if (!survivor.rating && row.rating) {
      survivor.rating = row.rating;
      survivor.rating_source = row.rating_source;
      survivor.rating_count = row.rating_count;
    }
    if (!survivor.year && row.year) survivor.year = row.year;
    if (!survivor.country && row.country) survivor.country = row.country;
  }
  if (aliases.size) survivor.aliases = [...aliases];
  survivor.sources = sources;
  survivor.author = [...authors];
  return survivor;
}

function mergeCatalog(list) {
  const survivor = [...list].sort(
    (a, b) =>
      Number(Boolean(b.readSource)) - Number(Boolean(a.readSource)) ||
      Number(Boolean(b.cover)) - Number(Boolean(a.cover)) ||
      (b.aliases?.length ?? 0) - (a.aliases?.length ?? 0),
  )[0];
  const aliases = new Set([...(Array.isArray(survivor.aliases) ? survivor.aliases : []), survivor.title, survivor.titleAr].filter(Boolean));
  for (const row of list) {
    if (row === survivor) continue;
    for (const name of [row.title, row.titleAr, ...(Array.isArray(row.aliases) ? row.aliases : [])]) if (name) aliases.add(name);
    if (!survivor.cover && row.cover) survivor.cover = row.cover;
    if (!survivor.readSource && row.readSource) survivor.readSource = row.readSource;
    if (!survivor.description && row.description) survivor.description = row.description;
    if (!survivor.titleAr && row.titleAr) survivor.titleAr = row.titleAr;
  }
  survivor.aliases = [...aliases];
  return survivor;
}

async function main() {
  const redirects = {};
  const removed = [];
  let before = 0;
  let after = 0;

  // The library: one row per work per section.
  for (const { file, rows } of await libraryFiles()) {
    before += rows.length;
    const groups = group(rows, (r) => [r.title_arabic, r.title_english, r.title_original], (r) => r.section ?? file);
    const drop = new Set();
    for (const list of groups) {
      const survivor = mergeLibrary(list);
      for (const row of list) {
        if (row === survivor) continue;
        if (KEEP_APART.has(row.id)) continue;
        drop.add(row.id);
        redirects[row.id] = survivor.id;
        removed.push({ section: survivor.section, removedId: row.id, removedName: row.title_arabic || row.title_english, keptId: survivor.id, keptName: survivor.title_arabic || survivor.title_english, reason: 'نفس الاسم في نفس القسم' });
      }
    }
    const kept = rows.filter((row) => !drop.has(row.id));
    after += kept.length;
    if (WRITE && kept.length !== rows.length) await writeFile(path.join(DIR, 'library', file), JSON.stringify(kept, null, 1), 'utf8');
  }

  // The catalogue: one row per work, whatever the source called it.
  const shards = await shardFiles();
  const all = shards.flatMap((s) => s.rows);
  const catalogBefore = all.length;
  const groups = group(all, (r) => [r.title, r.titleAr], () => 'catalog');
  const drop = new Set();
  for (const list of groups) {
    const survivor = mergeCatalog(list);
    for (const row of list) {
      if (row === survivor) continue;
      drop.add(row.id);
      redirects[row.id] = survivor.id;
      removed.push({ section: 'catalog', removedId: row.id, removedName: row.titleAr || row.title, keptId: survivor.id, keptName: survivor.titleAr || survivor.title, reason: 'نفس الاسم في الكتالوج' });
    }
  }
  const catalogAfter = all.length - drop.size;
  if (WRITE && drop.size) {
    for (const shard of shards) {
      const kept = shard.rows.filter((row) => !drop.has(row.id));
      if (kept.length !== shard.rows.length) await writeFile(path.join(DIR, 'catalog', shard.file), JSON.stringify(kept), 'utf8');
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    library: { before, after, removed: before - after },
    catalog: { before: catalogBefore, after: catalogAfter, removed: catalogBefore - catalogAfter },
    removed,
  };
  if (WRITE) {
    await writeFile(path.join(DIR, 'dedupe-log.json'), JSON.stringify(report, null, 1), 'utf8');
    let previous = {};
    try {
      previous = JSON.parse(await readFile(path.join(DIR, 'redirects.json'), 'utf8'));
    } catch {
      /* first merge */
    }
    await writeFile(path.join(DIR, 'redirects.json'), JSON.stringify({ ...previous, ...redirects }, null, 1), 'utf8');
  }
  console.log(JSON.stringify({ write: WRITE, library: report.library, catalog: report.catalog, redirects: Object.keys(redirects).length }, null, 2));
  for (const row of removed) console.log(`${row.section}: ${row.removedName} [${row.removedId}] → ${row.keptName} [${row.keptId}]`);
}

main().catch((err) => {
  console.error('dedupe failed:', err);
  process.exit(1);
});
