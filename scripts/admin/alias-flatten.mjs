#!/usr/bin/env node
/**
 * alias-flatten — one pass over the alias lists a merge wrote.
 *
 * work.merge was given merge as a one-item array, so every alias it wrote is an array inside
 * the alias array: [['the-warrior-returns'], 'عودة المحارب']. A reader that expects strings
 * sees nothing there. This flattens every alias list in the catalogue, drops duplicates, and
 * drops any entry that names the row itself.
 *
 * It also finishes the merge that did not complete: sss-class-revival-hunter was aliased onto
 * sss-class-suicide-hunter but its row stayed behind because its chapter count was null and
 * the merge compares counts. Anything it still holds moves to the survivor first.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const read = (p, fb) => { try { return JSON.parse(readFileSync(join(ROOT, p), 'utf8')); } catch { return fb; } };

const flat = (list) => {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'string' && v.trim()) out.push(v.trim());
  };
  walk(list);
  return out;
};

let flattened = 0;
let dropped = 0;
const sections = {};
for (const section of SECTIONS) {
  const list = read(`library/${section}.json`, null);
  if (!Array.isArray(list)) continue;
  sections[section] = list;
  for (const row of list) {
    if (!row || !row.id || !Array.isArray(row.aliases)) continue;
    const before = JSON.stringify(row.aliases);
    const next = [...new Set(flat(row.aliases))].filter((a) => a !== row.id);
    if (JSON.stringify(next) !== before) { row.aliases = next; flattened += 1; dropped += Math.max(0, row.aliases.length - next.length); }
  }
}

/* finish the revival merge: the row that should have gone */
const KEEP = 'sss-class-suicide-hunter';
const GONE = 'sss-class-revival-hunter';
let finished = false;
for (const [section, list] of Object.entries(sections)) {
  const survivor = list.find((r) => r && r.id === KEEP);
  const index = list.findIndex((r) => r && r.id === GONE);
  if (!survivor || index === -1) continue;
  const absorbed = list[index];
  for (const field of ['title_arabic', 'title_english', 'description_arabic', 'cover_url', 'source_url', 'source_label', 'read_source']) {
    if ((survivor[field] === undefined || survivor[field] === null || survivor[field] === '') && absorbed[field]) survivor[field] = absorbed[field];
  }
  survivor.aliases = [...new Set([...(survivor.aliases || []).map(String), GONE, ...flat(absorbed.aliases || [])])].filter((a) => a !== KEEP);
  list.splice(index, 1);
  finished = true;
}

for (const [section, list] of Object.entries(sections)) writeFileSync(join(ROOT, `library/${section}.json`), JSON.stringify(list));

const cp = join(ROOT, 'chapters.json');
if (existsSync(cp)) {
  const chapters = JSON.parse(readFileSync(cp, 'utf8'));
  for (const entry of Object.values(chapters)) {
    if (Array.isArray(entry.aliases)) entry.aliases = [...new Set(flat(entry.aliases))];
  }
  writeFileSync(cp, JSON.stringify(chapters));
}

const remainingNested = Object.values(sections).flat().filter((r) => Array.isArray(r?.aliases) && r.aliases.some((a) => typeof a !== 'string')).length;
console.log(JSON.stringify({ rows_flattened: flattened, entries_dropped: dropped, revival_merge_finished: finished, nested_left: remainingNested }, null, 2));
