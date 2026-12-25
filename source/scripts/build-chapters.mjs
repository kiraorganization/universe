/**
 * The chapter list of every work the site can read.
 *
 * A source that draws its list with JavaScript answers an HTML fetch with only
 * the first page of chapters, which is why a work with 953 chapters stopped at
 * 32. The library already carries the real number, so the list is built from it:
 * chapter numbers 1..N for a work with a source of its own. A chapter whose
 * pictures fail to load is reported on that chapter, never by shortening the
 * list.
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const PUBLIC = 'public';
const dir = path.join(PUBLIC, 'library');
const files = existsSync(dir) ? (await readdir(dir)).filter((n) => n.endsWith('.json') && n !== 'index.json' && n !== 'dedupe-report.json') : [];

const out = {};
// Entries already published for a source whose list we know exactly are kept.
try {
  const existing = JSON.parse(await readFile(path.join(PUBLIC, 'chapters.json'), 'utf8'));
  if (existing && typeof existing === 'object') Object.assign(out, existing);
} catch {
  /* first build */
}
let works = 0;
let total = 0;
for (const file of files) {
  const rows = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  if (!Array.isArray(rows)) continue;
  for (const row of rows) {
    const count = Number(row?.chapters);
    const source = row?.read_source;
    if (!row?.id || !source?.kind || !Number.isFinite(count) || count <= 0) continue;
    if (source.kind !== 'static' && !source.slug) continue;
    if (source.kind === 'static') {
      const pages = {};
      for (const entry of row.chapter_pages ?? []) {
        if (Number.isFinite(Number(entry.number)) && Array.isArray(entry.urls)) pages[Number(entry.number)] = entry.urls;
      }
      out[row.id] = {
        title: row.title_arabic ?? row.title_english ?? row.id,
        source: 'static',
        slug: row.id,
        kind: 'manhwa',
        base: source.base ?? null,
        chapters: (source.chapters ?? Object.keys(pages).map(Number)).map(Number).sort((a, b) => a - b),
        pages,
      };
      works += 1;
      total += Object.keys(pages).length;
      continue;
    }
    const numbers = Array.from({ length: Math.min(count, 5000) }, (_, i) => i + 1);
    out[row.id] = {
      title: row.title_arabic ?? row.title_english ?? row.id,
      source: source.kind,
      slug: source.slug,
      kind: source.kindParam ?? 'manhwa',
      base: row.source_url ?? null,
      chapters: numbers,
    };
    works += 1;
    total += numbers.length;
  }
}
await writeFile(path.join(PUBLIC, 'chapters.json'), JSON.stringify(out), 'utf8');
console.log(`chapters: ${works} works, ${total} chapters`);
