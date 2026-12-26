#!/usr/bin/env node
/**
 * novel-entries â one chapters.json entry for every novels/<id>/ folder.
 *
 * A novel is imported as files under novels/<id>/ and its library row is created,
 * but nothing links the two: chapters.json has no entry, so the reader resolves no
 * chapter list and the work never reaches the catalogue. This creates the missing
 * entry from novels/<id>/index.json and sets the row's chapter count to what the
 * folder can actually serve. It never touches an entry that already exists.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['web_novels', 'light_novels', 'novels', 'books', 'korean_manhwa', 'chinese_manhua', 'comics', 'anime'];
const read = (p, fb) => { try { return JSON.parse(readFileSync(join(ROOT, p), 'utf8')); } catch { return fb; } };

const chapters = read('chapters.json', {});
const library = {};
for (const section of SECTIONS) {
  const rows = read(`library/${section}.json`, null);
  if (Array.isArray(rows)) library[section] = rows;
}

const dirs = existsSync(join(ROOT, 'novels'))
  ? readdirSync(join(ROOT, 'novels'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  : [];

const created = [];
const already = [];
const failed = [];
const touched = new Set();

for (const id of dirs) {
  if (chapters[id]) { already.push(id); continue; }
  const indexPath = join(ROOT, 'novels', id, 'index.json');
  if (!existsSync(indexPath)) { failed.push({ id, reason: 'no-index' }); continue; }
  let index;
  try { index = JSON.parse(readFileSync(indexPath, 'utf8')); } catch { failed.push({ id, reason: 'bad-index' }); continue; }
  const raw = Array.isArray(index.chapters) ? index.chapters : [];
  const numbers = raw.map((c) => Number(c && typeof c === 'object' ? c.n : c)).filter((n) => Number.isFinite(n));
  if (!numbers.length) { failed.push({ id, reason: 'no-chapters' }); continue; }
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  chapters[id] = {
    title: String(index.title || id),
    source: 'novel',
    slug: id,
    kind: 'novel',
    base: '',
    chapters: sorted,
    source_declared: sorted.length,
    work_id: id,
  };
  created.push({ id, chapters: sorted.length });
  for (const section of SECTIONS) {
    const rows = library[section];
    if (!rows) continue;
    const row = rows.find((r) => r && r.id === id);
    if (!row) continue;
    if (Number(row.chapters) !== sorted.length) {
      row.chapters = sorted.length;
      touched.add(`library/${section}.json`);
    }
  }
}

if (created.length) writeFileSync(join(ROOT, 'chapters.json'), JSON.stringify(chapters));
for (const file of touched) {
  const section = file.slice('library/'.length, -'.json'.length);
  writeFileSync(join(ROOT, file), JSON.stringify(library[section]));
}

const total = created.reduce((n, c) => n + c.chapters, 0);
console.log(JSON.stringify({ folders: dirs.length, already: already.length, created: created.length, failed: failed.length, chaptersReachable: total, failedList: failed.slice(0, 25) }, null, 2));
