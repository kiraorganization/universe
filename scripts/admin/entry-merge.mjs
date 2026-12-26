#!/usr/bin/env node
/**
 * entry-merge — one entry per work_id, with every chapter and its pages inside it.
 *
 * 22 work_ids carry two chapters.json entries: one keyed by the work id and one keyed by the
 * source's opaque hash. The reader resolves one of them, so a work shows whichever half the
 * row happens to point at. This moves every chapter and its pages from the hash key into the
 * entry keyed by the work id, points the row's read_source.slug at the survivor, and drops
 * the emptied entry.
 *
 * A chapter present in BOTH entries with different pages is not a clean duplicate: that work
 * is skipped and reported, never guessed.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const read = (p, fb) => { try { return JSON.parse(readFileSync(join(ROOT, p), 'utf8')); } catch { return fb; } };

const chapters = read('chapters.json', null);
if (!chapters) { console.error('cannot read chapters.json'); process.exit(2); }

const groups = new Map();
for (const [key, entry] of Object.entries(chapters)) {
  const workId = entry?.work_id;
  if (!workId) continue;
  if (!groups.has(workId)) groups.set(workId, []);
  groups.get(workId).push(key);
}

const merged = [];
const skipped = [];
for (const [workId, keys] of groups) {
  if (keys.length < 2) continue;
  const survivorKey = keys.includes(workId)
    ? workId
    : keys.slice().sort((a, b) => (chapters[b].chapters || []).length - (chapters[a].chapters || []).length)[0];
  const survivor = chapters[survivorKey];
  const others = keys.filter((k) => k !== survivorKey);
  const conflict = [];
  let moved = 0;
  for (const key of others) {
    const other = chapters[key];
    for (const n of other.chapters || []) {
      const num = String(n);
      const mine = (survivor.pages || {})[num];
      const theirs = (other.pages || {})[num];
      if (mine && theirs && JSON.stringify(mine) !== JSON.stringify(theirs)) { conflict.push(`${key}#${num}`); continue; }
      if (!mine && theirs) { survivor.pages = survivor.pages || {}; survivor.pages[num] = theirs; moved += 1; }
      if (other.chapter_meta && other.chapter_meta[num] && (!survivor.chapter_meta || !survivor.chapter_meta[num])) {
        survivor.chapter_meta = survivor.chapter_meta || {};
        survivor.chapter_meta[num] = other.chapter_meta[num];
      }
    }
    const union = new Set([...(survivor.chapters || []).map(Number), ...(other.chapters || []).map(Number)]);
    survivor.chapters = [...union].sort((a, b) => a - b);
    survivor.source_declared = Math.max(Number(survivor.source_declared) || 0, survivor.chapters.length);
  }
  if (conflict.length) { skipped.push({ work: workId, conflict: conflict.slice(0, 6) }); continue; }
  for (const key of others) delete chapters[key];
  merged.push({ work: workId, survivor: survivorKey, dropped: others, chapters: survivor.chapters.length, pages_moved: moved });
}

/* point every row at its survivor */
let rowsMoved = 0;
for (const section of SECTIONS) {
  const list = read(`library/${section}.json`, null);
  if (!Array.isArray(list)) continue;
  let dirty = false;
  for (const row of list) {
    if (!row || !row.id || !row.read_source) continue;
    const hit = merged.find((m) => m.work === String(row.id));
    if (!hit) continue;
    if (row.read_source.slug !== hit.survivor) { row.read_source.slug = hit.survivor; rowsMoved += 1; dirty = true; }
    row.chapters = hit.chapters;
    row.latest_chapter = Math.max(Number(row.latest_chapter) || 0, hit.chapters);
    dirty = true;
  }
  if (dirty) writeFileSync(join(ROOT, `library/${section}.json`), JSON.stringify(list));
}

if (merged.length) writeFileSync(join(ROOT, 'chapters.json'), JSON.stringify(chapters));
writeFileSync(join(ROOT, 'admin/entry-merge-report.json'), `${JSON.stringify({ merged, skipped }, null, 2)}\n`);
console.log(JSON.stringify({ works_merged: merged.length, rows_repointed: rowsMoved, skipped: skipped.length, merged, skipped }, null, 2));
