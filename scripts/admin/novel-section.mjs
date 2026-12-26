#!/usr/bin/env node
/**
 * novel-section — file every imported novel row under the novels section.
 *
 * A novel is imported as novels/<id>/ plus a library row, but the row is written into
 * whichever section its source declared: on 2026-12-26 that left 104 imported novels in
 * books, 13 in korean_manhwa, 13 in web_novels and 3 in light_novels, so the novels
 * section showed 195 rows and could open only 47 of them.
 *
 * This moves a row into the novels section only when its id has a novels/<id>/index.json,
 * so a book that merely sits in books stays there. The row object is copied untouched:
 * id, title, cover, read_source and every other field stay exactly as they were, and only
 * the file it lives in changes. Idempotent: a second run moves nothing.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['web_novels', 'light_novels', 'novels', 'books', 'korean_manhwa', 'chinese_manhua', 'comics', 'anime'];
const TARGET = 'novels';

const read = (p, fb) => { try { return JSON.parse(readFileSync(join(ROOT, p), 'utf8')); } catch { return fb; } };
const write = (p, value) => writeFileSync(join(ROOT, p), JSON.stringify(value));

const imported = new Set(
  existsSync(join(ROOT, 'novels'))
    ? readdirSync(join(ROOT, 'novels'), { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(ROOT, 'novels', d.name, 'index.json')))
        .map((d) => d.name)
    : [],
);

const sections = {};
for (const section of SECTIONS) {
  const rows = read(`library/${section}.json`, null);
  if (Array.isArray(rows)) sections[section] = rows;
}

const target = sections[TARGET];
if (!target) {
  console.error(`refusing: library/${TARGET}.json is not a list of rows`);
  process.exit(2);
}

const targetIds = new Set(target.map((r) => r && r.id));
const moved = [];
const skipped = [];

for (const section of SECTIONS) {
  if (section === TARGET) continue;
  const rows = sections[section];
  if (!rows) continue;
  const keep = [];
  for (const row of rows) {
    const id = row && row.id;
    if (!id || !imported.has(id)) { keep.push(row); continue; }
    if (targetIds.has(id)) { skipped.push({ id, from: section, why: 'already in novels' }); continue; }
    target.push(row);
    targetIds.add(id);
    moved.push({ id, from: section });
  }
  if (keep.length !== rows.length) sections[section] = keep;
}

for (const section of SECTIONS) {
  if (!sections[section]) continue;
  write(`library/${section}.json`, sections[section]);
}

const bySection = moved.reduce((acc, m) => { acc[m.from] = (acc[m.from] || 0) + 1; return acc; }, {});
console.log(JSON.stringify({
  imported_folders: imported.size,
  moved: moved.length,
  by_section: bySection,
  skipped: skipped.slice(0, 20),
  novels_rows_after: target.length,
}, null, 2));
