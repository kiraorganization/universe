/**
 * One work, one section.
 *
 * The delivered dataset carried the same work in more than one section: classic
 * fiction sat in both "روايات أدبية" and "كتب", and prose classics sat in "قصص
 * مصورة". This pass decides each work's own section and keeps it only there.
 * Nothing is deleted from the library: a work that leaves one section is placed
 * in the section it belongs to.
 *
 * A comic and its web novel are two different works that share a name, so they
 * are left alone: one is a comic, the other is a novel.
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const DIR = process.env.LIBRARY_DIR || 'public/library';
const FICTION = ['خيال', 'فانتازيا', 'خيال علمي', 'دراما', 'تراجيديا', 'مغامرة', 'رومانسية', 'كوميديا', 'غموض', 'رعب', 'أدب ناشئة'];
const COMIC = ['كوميكس وروايات مصورة', 'كوميكس فرنسي بلجيكي', 'أبطال خارقون', 'مانجا', 'كوميك', 'قصص مصورة أوروبية'];

const fold = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0645\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const keysOf = (row) => new Set([fold(row.title_arabic), fold(row.title_english), fold(row.title_original)].filter(Boolean));
const isFiction = (row) => (row.genres ?? []).some((genre) => FICTION.includes(genre));
const isComic = (row) => (row.genres ?? []).some((genre) => COMIC.includes(genre));

const files = (await readdir(DIR)).filter((name) => name.endsWith('.json') && name !== 'index.json');
const sections = {};
for (const file of files) {
  const id = file.replace('.json', '');
  sections[id] = JSON.parse(await readFile(path.join(DIR, file), 'utf8'));
}

const report = { at: new Date().toISOString(), moved: [], dropped: [], keptBothMediums: [] };

// 1. Prose works that sit in both "كتب" and "روايات أدبية": fiction belongs to
// novels, everything else to books.
const novelKeys = new Map();
for (const row of sections.novels ?? []) for (const key of keysOf(row)) novelKeys.set(key, row);
const bookKeys = new Map();
for (const row of sections.books ?? []) for (const key of keysOf(row)) bookKeys.set(key, row);

const bookIds = new Set();
for (const row of sections.books ?? []) {
  const shared = [...keysOf(row)].some((key) => novelKeys.has(key));
  if (!shared) continue;
  if (isFiction(row)) {
    // It stays in novels; the books copy goes.
    bookIds.add(row.id);
    report.dropped.push({ id: row.id, title: row.title_english || row.title_arabic, from: 'books', keptIn: 'novels' });
  } else {
    // Non-fiction: it stays in books, and the novels copy goes.
    const twin = [...keysOf(row)].map((key) => novelKeys.get(key)).find(Boolean);
    if (twin) {
      report.dropped.push({ id: twin.id, title: twin.title_english || twin.title_arabic, from: 'novels', keptIn: 'books' });
      sections.novels = sections.novels.filter((candidate) => candidate.id !== twin.id);
    }
  }
}
sections.books = (sections.books ?? []).filter((row) => !bookIds.has(row.id));

// 2. "قصص مصورة" keeps comics. A prose work there moves to the section it
// belongs to, so the section never shows a novel as a comic.
const comicsKept = [];
const comicsMoved = [];
for (const row of sections.comics ?? []) {
  if (isComic(row)) {
    comicsKept.push(row);
    continue;
  }
  const moved = { ...row, section: isFiction(row) ? 'novels' : 'books' };
  comicsMoved.push(moved);
  report.moved.push({ id: row.id, title: row.title_english || row.title_arabic, from: 'comics', to: moved.section });
}
sections.comics = comicsKept;
for (const row of comicsMoved) {
  const target = row.section === 'novels' ? sections.novels : sections.books;
  const already = target.some((candidate) => [...keysOf(candidate)].some((key) => keysOf(row).has(key)));
  if (!already) target.push(row);
}

// 3. A comic and a web novel that share a name are two works, not a duplicate.
const comicKeys = new Set((sections.comics ?? []).flatMap((row) => [...keysOf(row)]));
for (const [id, rows] of Object.entries(sections)) {
  if (id !== 'web_novels') continue;
  for (const row of rows) {
    if ([...keysOf(row)].some((key) => comicKeys.has(key))) {
      report.keptBothMediums.push({ id: row.id, title: row.title_english || row.title_arabic, sections: ['web_novels', 'comics'] });
    }
  }
}

for (const [id, rows] of Object.entries(sections)) {
  await writeFile(path.join(DIR, `${id}.json`), JSON.stringify(rows), 'utf8');
  console.log(id, rows.length);
}
await writeFile(path.join(DIR, 'dedupe-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(
  JSON.stringify({ dropped: report.dropped.length, moved: report.moved.length, keptBothMediums: report.keptBothMediums.length }, null, 2),
);
