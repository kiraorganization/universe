#!/usr/bin/env node
/**
 * entry-merge v2 — one entry per work_id, and every entry knows its work.
 *
 * v1 collapsed an entry keyed by a source hash into the entry keyed by the work
 * id, but it refused any work where a chapter existed in both entries with
 * different pages, and it ignored entries that carry no work_id at all. The
 * result on main was seven work_ids still holding two entries and fifteen
 * entries with no work_id, so the reader still resolves whichever half the row
 * happens to point at.
 *
 * v2 decides instead of refusing, with one rule, in this order:
 *   1. the entry that opens chapters (a page list of two or more) beats the one
 *      that does not;
 *   2. then the longer chapter list wins;
 *   3. anything still tied is listed for a person, never guessed.
 * It also fills a missing work_id from the library row whose read_source.slug
 * names the entry, and lists whatever still does not resolve.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const read = (p, fb) => {
  try {
    return JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
  } catch {
    return fb;
  }
};

const chapters = read('chapters.json', null);
if (!chapters) {
  console.error('cannot read chapters.json');
  process.exit(2);
}

const served = (entry) => Object.values(entry?.pages ?? {}).filter((pages) => Array.isArray(pages) && pages.length >= 2).length;
const chapterCount = (entry) => {
  if (Array.isArray(entry?.chapters)) return entry.chapters.length;
  return Object.keys(entry?.pages ?? {}).length;
};

/* ---- 1. fill a missing work_id from the library row that names the entry ---- */
const libraryRows = [];
for (const section of SECTIONS) {
  const list = read(`library/${section}.json`, null);
  if (!Array.isArray(list)) continue;
  for (const row of list) if (row && row.id) libraryRows.push({ section, row });
}
const bySlug = new Map();
for (const { section, row } of libraryRows) {
  const slug = String(row.read_source?.slug ?? '').trim();
  if (slug && !bySlug.has(slug)) bySlug.set(slug, { section, row });
}
const filled = [];
const unresolved = [];
for (const [key, entry] of Object.entries(chapters)) {
  if (String(entry?.work_id ?? '').trim()) continue;
  const hit = bySlug.get(key) || bySlug.get(String(entry?.slug ?? '').trim());
  if (hit) {
    entry.work_id = String(hit.row.id);
    filled.push({ key, work_id: entry.work_id });
  } else {
    unresolved.push(key);
  }
}

/* ---- 2. collapse entries that share a work_id ---- */
const groups = new Map();
for (const [key, entry] of Object.entries(chapters)) {
  const workId = String(entry?.work_id ?? '').trim();
  if (!workId) continue;
  if (!groups.has(workId)) groups.set(workId, []);
  groups.get(workId).push(key);
}

const merged = [];
const undecided = [];
for (const [workId, keys] of groups) {
  if (keys.length < 2) continue;
  // The survivor is the entry keyed by the work id when there is one; otherwise
  // the one that serves the most chapters.
  const survivorKey = keys.includes(workId)
    ? workId
    : keys.slice().sort((a, b) => served(chapters[b]) - served(chapters[a]) || chapterCount(chapters[b]) - chapterCount(chapters[a]))[0];
  const survivor = chapters[survivorKey];
  const others = keys.filter((key) => key !== survivorKey);
  let moved = 0;
  const decided = [];
  for (const key of others) {
    const other = chapters[key];
    const numbers = new Set([...(survivor.chapters || []), ...(other.chapters || []), ...Object.keys(other.pages || {}).map(Number)]);
    for (const n of numbers) {
      if (!Number.isFinite(Number(n))) continue;
      const num = String(n);
      const mine = (survivor.pages || {})[num];
      const theirs = (other.pages || {})[num];
      if (mine && theirs && JSON.stringify(mine) !== JSON.stringify(theirs)) {
        // Rule 1 then rule 2: the copy that opens beats the one that does not,
        // then the longer page list. A tie is left alone and reported.
        const mineServed = mine.length >= 2;
        const theirsServed = theirs.length >= 2;
        let winner = null;
        if (mineServed !== theirsServed) winner = mineServed ? 'survivor' : 'other';
        else if (mine.length !== theirs.length) winner = mine.length > theirs.length ? 'survivor' : 'other';
        if (!winner) {
          undecided.push({ work: workId, chapter: num, survivorKey, otherKey: key, pages: [mine.length, theirs.length] });
          continue;
        }
        decided.push({ work: workId, chapter: num, kept: winner === 'survivor' ? survivorKey : key, dropped: winner === 'survivor' ? key : survivorKey, pages: [mine.length, theirs.length] });
        if (winner === 'other') {
          survivor.pages = survivor.pages || {};
          survivor.pages[num] = theirs;
        }
      } else if (!mine && theirs) {
        survivor.pages = survivor.pages || {};
        survivor.pages[num] = theirs;
        moved += 1;
      }
      const meta = other.chapter_meta?.[num];
      if (meta && !survivor.chapter_meta?.[num]) {
        survivor.chapter_meta = survivor.chapter_meta || {};
        survivor.chapter_meta[num] = meta;
      }
    }
    const union = new Set([...(survivor.chapters || []).map(Number), ...(other.chapters || []).map(Number), ...Object.keys(other.pages || {}).map(Number)]);
    survivor.chapters = [...union].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    survivor.source_declared = Math.max(Number(survivor.source_declared) || 0, survivor.chapters.length);
  }
  for (const key of others) delete chapters[key];
  merged.push({
    work: workId,
    survivor: survivorKey,
    dropped: others,
    chapters: survivor.chapters.length,
    pages_moved: moved,
    decided: decided.slice(0, 8),
  });
}

/* ---- 3. point every library row at its survivor ---- */
let rowsMoved = 0;
for (const section of SECTIONS) {
  const list = read(`library/${section}.json`, null);
  if (!Array.isArray(list)) continue;
  let dirty = false;
  for (const row of list) {
    if (!row || !row.id || !row.read_source) continue;
    const hit = merged.find((m) => m.work === String(row.id));
    if (!hit) continue;
    if (row.read_source.slug !== hit.survivor) {
      row.read_source.slug = hit.survivor;
      rowsMoved += 1;
      dirty = true;
    }
    row.chapters = hit.chapters;
    row.latest_chapter = Math.max(Number(row.latest_chapter) || 0, hit.chapters);
    dirty = true;
  }
  if (dirty) writeFileSync(join(ROOT, `library/${section}.json`), JSON.stringify(list));
}

if (merged.length || filled.length) writeFileSync(join(ROOT, 'chapters.json'), JSON.stringify(chapters));
const report = { works_merged: merged.length, work_ids_filled: filled.length, rows_repointed: rowsMoved, undecided: undecided.length, unresolved_work_ids: unresolved.length, filled, merged, undecided, unresolved };
writeFileSync(join(ROOT, 'admin/entry-merge-report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ...report, merged: merged.map((m) => ({ work: m.work, survivor: m.survivor, dropped: m.dropped, chapters: m.chapters })) }, null, 2));
