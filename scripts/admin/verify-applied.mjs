#!/usr/bin/env node
/**
 * verify-applied — did the queue actually land at the new HEAD?
 *
 * The afternoon of 2026-12-26 produced four green runs whose writes were gone by the
 * time anyone looked: two applies overlapped, each pulled and rebased, and the later
 * run's chapters.json replaced the earlier run's. apply-batch was honest; the file was
 * overwritten afterwards. A run can only be trusted if it reads the committed file back
 * after the push, which is what this does.
 *
 * Usage: node scripts/admin/verify-applied.mjs <head-chapters.json> <command-files.txt>
 * The command files are the effective ones the run applied (a batch, or a fetched patch).
 */
import { readFileSync } from 'node:fs';

const [headPath, listPath] = process.argv.slice(2);
if (!headPath || !listPath) {
  console.error('usage: verify-applied.mjs <head-chapters.json> <command-files.txt>');
  process.exit(2);
}

const chapters = JSON.parse(readFileSync(headPath, 'utf8'));
const files = readFileSync(listPath, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const entries = Object.entries(chapters);

/* The library rows, so a patch that claims chapters for a work whose row still shows none
 * is caught. A page list under some key proves nothing if the reader's page for that work
 * reads its count from a row that says zero. */
const SECTIONS = ['web_novels', 'light_novels', 'novels', 'books', 'korean_manhwa', 'chinese_manhua', 'comics', 'anime'];
const rows = new Map();
for (const section of SECTIONS) {
  try {
    const list = JSON.parse(readFileSync(`library/${section}.json`, 'utf8'));
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      if (!row || !row.id) continue;
      const id = String(row.id);
      if (!rows.has(id)) rows.set(id, []);
      rows.get(id).push(row);
    }
  } catch { /* a section that does not exist is not an error */ }
}

const rowFor = (payload) => {
  for (const name of [payload.id, payload.slug, payload.key]) {
    if (!name) continue;
    const direct = rows.get(String(name));
    if (direct) return direct[0];
    const bySlug = [...rows.values()].flat().find((r) => String((r.read_source || {}).slug || '') === String(name));
    if (bySlug) return bySlug;
  }
  return null;
};

let checked = 0;
const missing = [];

for (const file of files) {
  let doc;
  try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch { missing.push(`${file}: unreadable`); continue; }
  const list = Array.isArray(doc) ? doc : Array.isArray(doc.commands) ? doc.commands : [doc];
  for (const item of list) {
    const name = String(item?.command || '');
    const p = item?.payload || {};
    if (name === 'chapter.pages') {
      checked += 1;
      const pages = p.pages;
      const number = String(p.number);
      const found = entries.some(([, entry]) => entry && entry.pages && same(entry.pages[number], pages));
      if (!found) missing.push(`chapter.pages ${p.id || p.slug || p.key} #${number} (${(pages || []).length} pages) is not in the committed chapters.json`);
      const row = rowFor(p);
      if (row) {
        const served = Number(row.chapters) || 0;
        if (served < Number(number)) {
          missing.push(`chapter.pages ${p.id || p.slug || p.key} #${number}: the work's library row says ${served} chapter(s), so the reader will not show chapter ${number}`);
        }
      }
    } else if (name === 'chapter.add' || name === 'chapter.declare') {
      checked += 1;
      const numbers = (p.numbers || []).map(Number);
      const key = String(p.key || p.slug || p.id || '');
      const entry = chapters[key] || entries.find(([, e]) => e && (e.slug === key || e.work_id === key))?.[1];
      if (!entry) { missing.push(`${name} ${key}: no entry in the committed chapters.json`); continue; }
      const have = new Set((entry.chapters || []).map(Number));
      const lost = numbers.filter((n) => !have.has(n));
      if (lost.length) missing.push(`${name} ${key}: chapters ${lost.slice(0, 8).join(', ')} missing from the committed list`);
    } else if (name === 'novel.replace') {
      /* A novel batch writes novels/<id>/index.json and the chapter pages beside it. The reader
       * resolves its list from that file, so the count in the tree is what has to match the batch.
       * The library row count is set by the entries run that follows, so a row that still says 0
       * is a note here, not a failure. */
      checked += 1;
      const id = String(p.id || p.slug || p.key || '');
      const carried = p.files && p.files['index.json'] && Array.isArray(p.files['index.json'].chapters)
        ? p.files['index.json'].chapters.length
        : 0;
      let served = null;
      try {
        const disk = JSON.parse(readFileSync(`novels/${id}/index.json`, 'utf8'));
        served = Array.isArray(disk.chapters) ? disk.chapters.length : 0;
      } catch { served = null; }
      if (served === null) missing.push(`novel.replace ${id}: novels/${id}/index.json is not in the tree`);
      else if (carried && served < carried) missing.push(`novel.replace ${id}: the tree serves ${served} chapter(s), the batch carried ${carried}`);
      else console.log(`verify: ok — novel.replace ${id}: ${served} chapter(s) in the tree`);
      const row = rowFor(p);
      if (row && !Number(row.chapters)) console.log(`verify: note — ${id}: the library row count is still empty; the entries run fills it`);
    } else if (name === 'entry.ensure') {
      checked += 1;
      const key = String(p.key || '');
      if (!chapters[key]) missing.push(`entry.ensure ${key}: the entry is not in the committed chapters.json`);
    }
  }
}

console.log(`verify: ${checked} command(s) checked against the committed chapters.json (${Object.keys(chapters).length} entries)`);
if (missing.length) {
  console.error(`verify: ${missing.length} command(s) did not land:`);
  for (const line of missing.slice(0, 40)) console.error(' - ' + line);
  process.exit(1);
}
console.log('verify: every command in this run is present at HEAD');
