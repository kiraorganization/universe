#!/usr/bin/env node
/**
 * workid.fill — the join the site needs, written once.
 *
 * The page holds a work id when it looks for a chapters.json entry, and 1,031 of the 1,377
 * entries are keyed by an opaque m_ hash, so the lookup missed and the work rendered empty.
 * work_id is that work id, stored on the entry, so the lookup becomes a scan with no name in it.
 *
 * Joins, strongest first: the page URL path (…/chapters/<slug>/… names the work whatever the
 * key says), then a library row whose read_source.slug points at this entry, then the key
 * itself. Anything left is null and listed in admin/workid-unmapped.json, never guessed.
 *
 * The same pass lowers source_declared to the chapters an entry actually holds: the command
 * layer only ever raised it, so 423 entries promise more than they serve and the page prints
 * the promise. Rows with chapters 0 are left alone — their number is a claim about a source
 * we have not opened yet, which is honest.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const read = (p, fb) => { try { return JSON.parse(readFileSync(join(ROOT, p), 'utf8')); } catch { return fb; } };

const chapters = read('chapters.json', null);
if (!chapters) { console.error('cannot read chapters.json'); process.exit(2); }

const sections = {};
const rows = [];
for (const section of SECTIONS) {
  const list = read(`library/${section}.json`, []);
  if (!Array.isArray(list)) continue;
  sections[section] = list;
  for (const row of list) if (row && row.id) rows.push(row);
}
const workIds = new Set(rows.map((row) => String(row.id)));
const rowKey = new Map();
for (const row of rows) {
  const slug = String(row.read_source?.slug || '');
  if (!slug) continue;
  if (!rowKey.has(slug)) rowKey.set(slug, new Set());
  rowKey.get(slug).add(String(row.id));
}

const URL_SLUG = /\/chapters\/([^/]+)\//;
const counts = { url: 0, rowSlug: 0, key: 0, null: 0 };
const unmapped = [];
let entryFixed = 0;
let entryExcess = 0;

for (const [key, entry] of Object.entries(chapters)) {
  let workId = null;
  let slug = null;
  for (const list of Object.values(entry.pages || {})) {
    if (!Array.isArray(list) || !list.length) continue;
    const m = URL_SLUG.exec(String(list[0]));
    if (m) { slug = m[1]; break; }
  }
  if (slug && workIds.has(slug)) { workId = slug; counts.url += 1; }
  else {
    const ids = rowKey.get(key);
    if (ids && ids.size === 1) { workId = [...ids][0]; counts.rowSlug += 1; }
    else if (workIds.has(key)) { workId = key; counts.key += 1; }
    else {
      counts.null += 1;
      unmapped.push({ key, url_slug: slug, chapters: (entry.chapters || []).length, rows: ids ? [...ids] : [] });
    }
  }
  entry.work_id = workId;

  const served = (entry.chapters || []).length;
  const declared = Number(entry.source_declared);
  if (Number.isFinite(declared) && declared > served) {
    entryExcess += declared - served;
    entryFixed += 1;
    entry.source_declared = served;
  }
}

let rowFixed = 0;
let rowExcess = 0;
const dirty = new Set();
for (const [section, list] of Object.entries(sections)) {
  for (const row of list) {
    if (!row || !row.id) continue;
    const served = Number(row.chapters);
    const declared = Number(row.source_declared);
    if (!Number.isFinite(served) || !Number.isFinite(declared)) continue;
    if (served <= 0 || declared <= served) continue;
    rowExcess += declared - served;
    rowFixed += 1;
    row.source_declared = served;
    dirty.add(section);
  }
}
for (const section of dirty) writeFileSync(join(ROOT, `library/${section}.json`), JSON.stringify(sections[section]));
writeFileSync(join(ROOT, 'chapters.json'), JSON.stringify(chapters));
writeFileSync(join(ROOT, 'admin/workid-unmapped.json'), `${JSON.stringify(unmapped, null, 2)}\n`);

console.log(JSON.stringify({
  entries: Object.keys(chapters).length,
  mapped_by_url: counts.url,
  mapped_by_row_slug: counts.rowSlug,
  mapped_by_key: counts.key,
  unmapped: counts.null,
  declared_entries_fixed: entryFixed,
  declared_entry_excess: entryExcess,
  declared_rows_fixed: rowFixed,
  declared_row_excess: rowExcess,
}, null, 2));
