#!/usr/bin/env node
/**
 * Automatic multi-source chapter sync for KIRA Universe (مانجا فلاش).
 *
 * One work, several sources. For every work the run asks each source in
 * priority order what it publishes, merges the chapter numbers, and publishes
 * only the numbers that are new. A chapter number is served by the
 * highest-priority source that actually returns a usable chapter; if that
 * source fails, the next one answers (fallback). When two sources carry the
 * same number with different page counts the conflict is recorded and the
 * fuller chapter wins, because a short chapter is never published.
 *
 * Gates before a chapter is published:
 *   1. page count equal to the count the source reports (when it reports one)
 *   2. every probed page answers with an image
 *   3. advert pages dropped: very wide banner (w/h >= 4.5) or placeholder < 3 KB,
 *      the scanlation credit page (last page) is always kept
 *   4. an empty or single-image chapter is rejected
 *
 * A dead source never stops the run: it is written to admin/import-log.json and
 * the next source is tried. Nothing is deleted automatically.
 *
 *   node scripts/admin/import-chapters.mjs                  # dry run, prints the plan
 *   node scripts/admin/import-chapters.mjs --write           # writes the files
 *   node scripts/admin/import-chapters.mjs --only magic-emperor --limit 5
 *   node scripts/admin/import-chapters.mjs --sources mr,mt --budget 6
 *   node scripts/admin/import-chapters.mjs --link-sources    # try the same slug on every source
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adapterFor, probeImage } from './sources.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[i + 1];
};
const flag = (name) => argv.includes(`--${name}`);

const ROOT = String(arg('repo-root', '.'));
const WRITE = flag('write');
const LIMIT = Number(arg('limit', 0)) || 0;
const BUDGET_MIN = Number(arg('budget', 8));
const MAX_NEW_PER_WORK = Number(arg('max-new', 3));
const MAX_PROBES_PER_CHAPTER = Number(arg('max-probes', 45));
const ONLY = arg('only', '') ? String(arg('only')).split(',').map((s) => s.trim()).filter(Boolean) : [];
// the user's order: mangarabi -> mangatime -> fareeqx -> manja9 -> riwaq (mangadex only arrives through mangatime)
const PRIORITY = String(arg('sources', '') || 'mr,mt,fx,m9,rq').split(',').map((s) => s.trim()).filter(Boolean);
// pages come from sources that actually serve images: mangatime first (it states its
// own page count), then mangarabi, then riwaq. manja9 and fareeqx give numbers only.
const PAGE_PRIORITY = String(arg('page-sources', '') || 'mt,mr,rq').split(',').map((s) => s.trim()).filter(Boolean);
const NUMBER_ONLY = new Set(['m9', 'fx']);
const VERBOSE = flag('verbose');
const PROBE_ALL = flag('probe-all'); // try the work's own slug on every source and remember the ones that answer

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const SECTION_KIND = { korean_manhwa: 'manhwa', chinese_manhua: 'manhua', comics: 'manhwa', anime: 'manhwa' };
const SOURCE_BASE = { mr: 'https://mangarabi.com', m9: 'https://man9a.net', mt: 'https://mangatime.org', rq: 'https://riwaqmanhwa.com', fx: 'https://fareeqx.com', az: 'https://azorafly.com' };

const started = Date.now();
const deadline = started + BUDGET_MIN * 60 * 1000;
const now = () => new Date().toISOString();
const log = (...a) => console.log(...a);
const overBudget = () => Date.now() > deadline;

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (path, value) => writeFileSync(join(ROOT, path), JSON.stringify(value));

/* ------------------------------------------------------------------ load state */
const chapters = readJson('chapters.json', {});
const state = readJson('admin/import-state.json', { cursor: 0, failures: {}, updatedAt: null });
const importLog = readJson('admin/import-log.json', { updatedAt: null, runs: [], errors: [], conflicts: [] });

const library = {};
for (const section of SECTIONS) {
  const rows = readJson(`library/${section}.json`, null);
  if (Array.isArray(rows)) library[section] = rows;
}

const bySlug = new Map();
for (const [section, rows] of Object.entries(library)) {
  for (const work of rows) {
    const slug = work?.read_source?.slug;
    if (slug) bySlug.set(String(slug), { section, work });
  }
}

/* ------------------------------------------------------------- build the work list */
const queue = [];
const knownSourceSlugs = new Set();
for (const [key, entry] of Object.entries(chapters)) {
  const source = String(entry?.source || '');
  const sourceSlug = String(entry?.slug || key);
  knownSourceSlugs.add(sourceSlug);
  if (!SOURCE_BASE[source]) continue;
  queue.push({ key, slug: sourceSlug, source, entry, created: false });
}
for (const [slug, { section, work }] of bySlug) {
  const source = String(work?.read_source?.kind || '');
  if (!SOURCE_BASE[source]) continue;
  if (chapters[slug] || knownSourceSlugs.has(slug)) continue;
  queue.push({
    key: slug,
    slug,
    source,
    created: true,
    section,
    entry: {
      title: work.title_arabic || work.title_english || work.id,
      source,
      slug,
      kind: SECTION_KIND[section] || 'manhwa',
      base: SOURCE_BASE[source],
      chapters: [],
      slugs: { [source]: slug },
    },
  });
}

queue.sort((a, b) => (a.created === b.created ? a.slug.localeCompare(b.slug) : a.created ? -1 : 1));
let work;
if (ONLY.length) {
  work = queue.filter((item) => ONLY.includes(item.slug) || ONLY.includes(item.key));
} else {
  const start = Number(state.cursor || 0) % Math.max(1, queue.length);
  work = [...queue.slice(start), ...queue.slice(0, start)];
}
const totalQueued = queue.length;
if (LIMIT) work = work.slice(0, LIMIT);
let processed = 0;

/* ------------------------------------------------------- source slugs for one work */
/** The slug this work uses on each source: explicit map first, then the work's own slug. */
function sourceSlugs(item) {
  const map = { ...(item.entry.slugs || {}) };
  const primary = item.entry.source || item.source;
  if (primary && !map[primary]) map[primary] = item.slug;
  const out = {};
  for (const source of PRIORITY) {
    if (map[source]) out[source] = String(map[source]);
    else if (source === primary) out[source] = item.slug;
    else if (PROBE_ALL) out[source] = item.slug;
  }
  return out;
}

/* ------------------------------------------------------------------- the gates */
async function gateChapter({ pages, sourcePageCount }) {
  const raw = pages.length;
  if (raw < 2) return { ok: false, reason: `few-pages:${raw}` };
  if (sourcePageCount && raw !== sourcePageCount) return { ok: false, reason: `count-mismatch:source=${sourcePageCount},got=${raw}` };

  const probes = [];
  const probeList = raw <= MAX_PROBES_PER_CHAPTER ? pages.map((url, i) => [url, i]) : [...pages.slice(0, 3).map((u, i) => [u, i]), ...pages.slice(-3).map((u, i) => [u, raw - 3 + i])];
  for (const [url, index] of probeList) {
    const probe = await probeImage(url);
    probes.push({ index, ...probe });
    if (!probe.ok) return { ok: false, reason: `broken-page:${index + 1}:${probe.status || probe.error || 'no-answer'}` };
  }

  const dropped = [];
  const kept = [];
  pages.forEach((url, index) => {
    const probe = probes.find((p) => p.index === index);
    const isLast = index === raw - 1;
    if (probe && !isLast) {
      const dims = probe.dimensions;
      const ratio = dims && dims.height > 0 ? dims.width / dims.height : 0;
      if (probe.size > 0 && probe.size < 3000 && raw - dropped.length > 2) {
        dropped.push({ page: index + 1, why: `placeholder:${probe.size}b` });
        return;
      }
      if (ratio >= 4.5 && raw - dropped.length > 2) {
        dropped.push({ page: index + 1, why: `banner:${dims.width}x${dims.height}` });
        return;
      }
    }
    kept.push(url);
  });
  if (kept.length < 2) return { ok: false, reason: `empty-after-filter:${kept.length}` };
  return { ok: true, pages: kept, dropped, raw };
}

/* ------------------------------------------------------------ resolve one chapter */
/** Try each source in priority order until one returns a chapter that passes the gates. */
async function resolveChapter(item, number, slugsBySource, hints) {
  const attempts = [];
  for (const source of PAGE_PRIORITY) {
    const slug = slugsBySource[source];
    if (!slug) continue;
    const adapter = adapterFor(source);
    if (!adapter || adapter.external) {
      if (adapter?.external) attempts.push({ source, result: 'external-link' });
      continue;
    }
    const hint = hints[source]?.get(Number(number));
    if (hints[source] && !hint && hints[source].size > 0) continue; // this source does not carry that number
    try {
      const listed = await adapter.listPages(slug, number);
      const gate = await gateChapter({ pages: listed.pages, sourcePageCount: listed.pageCount || hint?.pageCount });
      if (!gate.ok) {
        attempts.push({ source, result: 'gate', reason: gate.reason });
        continue;
      }
      return { ok: true, source, pages: gate.pages, pageCount: gate.pages.length, raw: gate.raw, dropped: gate.dropped, attempts };
    } catch (error) {
      attempts.push({ source, result: 'error', reason: String(error.message || error) });
    }
  }
  return { ok: false, attempts };
}

/* --------------------------------------------------------------------- the run */
const run = { at: now(), dryRun: !WRITE, checked: 0, sourcesTried: 0, worksUpdated: 0, chaptersAdded: 0, entriesCreated: 0, unavailable: 0, skipped: 0, deferred: 0, sourceFailures: 0, conflicts: 0, libraryCountsUpdated: 0, chapters: [] };
const errors = [];
const conflicts = [];

for (const item of work) {
  if (overBudget()) {
    log(`⏱  budget reached — stopping before ${item.slug}`);
    break;
  }
  run.checked += 1;
  processed += 1;

  // image chapters only: a novel work is read from the site's own novel files,
  // not from an image source, so it is not an importer job
  if (item.entry.kind && !['manhwa', 'manhua'].includes(String(item.entry.kind))) continue;

  const slugsBySource = sourceSlugs(item);
  const hints = {}; // source -> Map(number -> {pageCount})
  const health = { ...(item.entry.source_health || {}) };
  let sawAnySource = false;

  for (const source of PRIORITY) {
    const slug = slugsBySource[source];
    const adapter = adapterFor(source);
    if (!slug || !adapter) continue;
    if (overBudget()) break;
    run.sourcesTried += 1;
    try {
      const list = await adapter.listChapters(slug);
      sawAnySource = true;
      hints[source] = new Map(list.map((c) => [Number(c.number), c]));
      health[source] = { ok: true, at: now(), chapters: list.length };
      if (PROBE_ALL && (item.entry.slugs?.[source] || item.entry.source) !== source) {
        item.entry.slugs = { ...(item.entry.slugs || {}), [source]: slug }; // this slug exists on that source
      }
    } catch (error) {
      const reason = String(error.message || error);
      health[source] = { ok: false, at: now(), error: reason };
      errors.push({ at: now(), work: item.slug, source, stage: 'list', reason });
      run.sourceFailures += 1;
      if (VERBOSE) log(`✗ ${item.slug} [${source}] list: ${reason}`);
    }
  }
  item.entry.source_health = health;
  if (!sawAnySource) continue;

  /* merge the numbers every live source reports */
  const merged = new Set((item.entry.chapters || []).map(Number));
  for (const map of Object.values(hints)) for (const n of map.keys()) merged.add(Number(n));

  /* conflicts: same number, different page counts, where a source states its count */
  const meta = { ...(item.entry.chapter_meta || {}) };
  for (const n of merged) {
    const counts = PRIORITY.map((s) => ({ source: s, pages: hints[s]?.get(n)?.pageCount })).filter((c) => Number(c.pages) > 0);
    if (counts.length < 2) continue;
    const distinct = [...new Set(counts.map((c) => Number(c.pages)))];
    if (distinct.length < 2) continue;
    const fullest = counts.reduce((a, b) => (Number(b.pages) > Number(a.pages) ? b : a));
    run.conflicts += 1;
    conflicts.push({ at: now(), work: item.slug, chapter: n, counts, kept: fullest.source, keptPages: Number(fullest.pages) });
    if (Number(meta[String(n)]?.pages || 0) < Number(fullest.pages)) {
      meta[String(n)] = { ...(meta[String(n)] || {}), source: fullest.source, pages: Number(fullest.pages), at: now(), note: 'conflict: fuller chapter kept' };
    }
  }

  const known = new Set([...(item.entry.chapters || []).map(Number), ...(item.entry.unavailable || []).map(Number)]);
  const parked = new Set([...(item.entry.pending_pages || []), ...(item.entry.unavailable || [])].map(Number)); // numbers waiting for a page source
  const fresh = [...merged].filter((n) => !known.has(n) && !item.entry.pages?.[String(n)]).sort((a, b) => a - b);
  const retry = [...parked].filter((n) => !item.entry.pages?.[String(n)]).sort((a, b) => a - b);
  if (!fresh.length) {
    if (VERBOSE) log(`· ${item.slug}: up to date (${merged.size} numbers across ${Object.keys(hints).length} source(s))`);
    continue;
  }

  const added = [];
  for (const number of [...fresh, ...retry].slice(0, MAX_NEW_PER_WORK + retry.length)) {
    if (overBudget()) break;
    const key = `${item.slug}#${number}`;
    if ((state.failures?.[key]?.attempts || 0) >= 3) continue; // three strikes, then a human decides
    const resolved = await resolveChapter(item, number, slugsBySource, hints);
    if (!resolved.ok) {
      const reason = resolved.attempts.map((a) => `${a.source}:${a.reason || a.result}`).join(' | ') || 'no-source';
      if (/429|rate-limited/i.test(reason)) {
        // throttled, not broken: leave the chapter exactly as it was and let a
        // later run (when the host has calmed down) pick it up
        run.deferred = (run.deferred || 0) + 1;
        if (VERBOSE) log(`… ${item.slug} ch${number}: throttled, retrying next run (${reason})`);
        continue;
      }
      const numberSource = [...NUMBER_ONLY].find((s) => hints[s]?.has(Number(number)));
      if (numberSource) {
        // the number exists but no source serves its images: it stays visible as
        // "chapter listed, images unavailable" and a later run retries it
        // Waiting for pages is internal: the number is not declared and not shown, so it
        // cannot produce «الفصل ده مش متاح» on a chapter nobody can open.
        const parkedSet = new Set([...(item.entry.pending_pages || []).map(Number), Number(number)]);
        item.entry.pending_pages = [...parkedSet].sort((a, b) => a - b);
        if (Array.isArray(item.entry.unavailable) && item.entry.unavailable.length) item.entry.unavailable = [];
        meta[String(number)] = { source: numberSource, pages: null, availability: 'images-unavailable', at: now(), note: reason.slice(0, 200) };
        item.entry.chapter_meta = meta;
        run.unavailable += 1;
        if (VERBOSE) log(`◐ ${item.slug} ch${number}: listed by ${numberSource}, images unavailable (${reason})`);
        continue;
      }
      run.skipped += 1;
      state.failures = { ...(state.failures || {}), [key]: { attempts: (state.failures?.[key]?.attempts || 0) + 1, reason, at: now() } };
      errors.push({ at: now(), work: item.slug, chapter: number, stage: 'resolve', reason });
      if (VERBOSE) log(`✗ ${item.slug} ch${number}: ${reason}`);
      continue;
    }
    if (state.failures) delete state.failures[key];
    if (item.entry.pending_pages?.includes(Number(number))) {
      item.entry.pending_pages = item.entry.pending_pages.filter((n) => Number(n) !== Number(number));
    }
    if (item.entry.unavailable?.includes(Number(number))) {
      item.entry.unavailable = item.entry.unavailable.filter((n) => Number(n) !== Number(number));
    }
    added.push({ number, ...resolved });
    if (VERBOSE) log(`✓ ${item.slug} ch${number} ← ${resolved.source} (${resolved.pageCount} pages${resolved.dropped?.length ? `, dropped ${resolved.dropped.length}` : ''})`);
  }

  if (!added.length) continue;

  item.entry.chapters = [...new Set([...(item.entry.chapters || []).map(Number), ...added.map((c) => c.number)])].sort((a, b) => a - b);
  // Kira's rule: what the source claims stays in source_declared, what we can open is the
  // declared list. Nothing is lost, nothing unopenable is advertised.
  item.entry.source_declared = Math.max(Number(item.entry.source_declared) || 0, merged.size, item.entry.chapters.length);
  for (const chapter of added) {
    item.entry.pages = { ...(item.entry.pages || {}), [String(chapter.number)]: chapter.pages };
    meta[String(chapter.number)] = { source: chapter.source, pages: chapter.pageCount, at: now(), alternates: chapter.attempts.filter((a) => a.result !== 'external-link') };
  }
  item.entry.chapter_meta = meta;
  if (item.created) {
    chapters[item.key] = item.entry;
    run.entriesCreated += 1;
  }
  run.worksUpdated += 1;
  run.chaptersAdded += added.length;
  run.chapters.push({ key: item.key, slug: item.slug, added: added.map((c) => ({ n: c.number, source: c.source, pages: c.pageCount, dropped: c.dropped?.length || 0 })) });
}

/* ---------------------------------------------------------------- library counts */
// Only the two counter fields of the rows this run actually touched are written back,
// and they are written onto a fresh read of the file: a run takes minutes, and another
// commit (a work.add, a description patch) can land while it works. Writing the whole
// in-memory copy back would silently drop those rows.
const countUpdates = new Map(); // section -> Map(work id -> { latest_chapter, chapters })
if (WRITE) {
  for (const item of run.chapters) {
    const found = bySlug.get(item.slug);
    const entry = chapters[item.key] ?? chapters[item.slug];
    if (!found || !entry) continue;
    const max = Math.max(0, ...(entry.chapters || []).map(Number));
    // A counter only goes up. A source that lists fewer chapters for a moment must
    // not make a work of 172 chapters claim three, so the larger value wins.
    const count = Math.max(Number(found.work.chapters) || 0, (entry.chapters || []).length);
    const latest = Math.max(Number(found.work.latest_chapter) || 0, max);
    if (max && (found.work.latest_chapter !== latest || found.work.chapters !== count)) {
      found.work.latest_chapter = latest;
      found.work.chapters = count;
      run.libraryCountsUpdated += 1;
      const bucket = countUpdates.get(found.section) || new Map();
      bucket.set(String(found.work.id), { latest_chapter: latest, chapters: count });
      countUpdates.set(found.section, bucket);
    }
  }
}

function rebuildIndex() {
  const previous = readJson('library/index.json', {});
  const sections = {};
  let total = 0;
  for (const section of SECTIONS) {
    const rows = library[section];
    if (!Array.isArray(rows)) continue;
    total += rows.length;
    sections[section] = {
      count: rows.length,
      with_rating: rows.filter((w) => w.rating !== null && w.rating !== undefined).length,
      with_cover: rows.filter((w) => Boolean(w.cover_url)).length,
      with_description: rows.filter((w) => Boolean(w.description_arabic)).length,
      with_chapters: rows.filter((w) => Number(w.chapters || 0) > 0).length,
      sources: [...new Set(rows.flatMap((w) => (w.sources || []).map((s) => s.provider)).filter(Boolean))],
      with_arabic_title: rows.filter((w) => Boolean(w.title_arabic)).length,
    };
  }
  return { ...previous, generated_at: new Date().toISOString().slice(0, 19), sections, total };
}

/* ---------------------------------------------------------------------- write out */
run.seconds = Math.round((Date.now() - started) / 1000);

if (WRITE) {
  // chapters.json is written the same way as the library files: only the entries this run
  // touched are copied onto a fresh read, so a command that landed mid-run is not lost.
  {
    const fresh = readJson('chapters.json', {});
    const touchedKeys = new Set((run.chapters || []).map((item) => item.key).filter(Boolean));
    let changed = false;
    for (const key of touchedKeys) {
      if (!chapters[key]) continue;
      if (JSON.stringify(fresh[key]) === JSON.stringify(chapters[key])) continue;
      fresh[key] = chapters[key];
      changed = true;
    }
    if (changed) writeJson('chapters.json', fresh);
  }
  for (const [section, updates] of countUpdates) {
    const fresh = readJson(`library/${section}.json`, null);
    if (!Array.isArray(fresh)) continue;
    let changed = false;
    const rows = fresh.map((row) => {
      const next = updates.get(String(row.id));
      if (!next) return row;
      const latest = Math.max(Number(row.latest_chapter) || 0, Number(next.latest_chapter) || 0);
      const count = Math.max(Number(row.chapters) || 0, Number(next.chapters) || 0);
      if (row.latest_chapter === latest && row.chapters === count) return row;
      changed = true;
      return { ...row, latest_chapter: latest, chapters: count };
    });
    if (changed) writeJson(`library/${section}.json`, rows);
  }
  writeJson('library/index.json', rebuildIndex());
  const cursorBase = Number(state.cursor || 0) % Math.max(1, totalQueued);
  state.cursor = processed ? (cursorBase + processed) % Math.max(1, totalQueued) : cursorBase;
  state.updatedAt = now();
  state.failures = state.failures || {};
  writeJson('admin/import-state.json', state);
  importLog.updatedAt = now();
  importLog.runs = [run, ...(importLog.runs || [])].slice(0, 50);
  importLog.errors = [...errors, ...(importLog.errors || [])].slice(0, 300);
  importLog.conflicts = [...conflicts, ...(importLog.conflicts || [])].slice(0, 200);
  writeJson('admin/import-log.json', importLog);
}

log(JSON.stringify({ run, chapters: run.chapters.slice(0, 30), errors: errors.slice(0, 25), conflicts: conflicts.slice(0, 10) }, null, 2));
if (!WRITE) log('\n(dry run — nothing written; add --write to publish)');
process.exit(0);
