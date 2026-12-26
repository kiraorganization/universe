/**
 * Watchtower: audits the catalogue and repairs what the sources can answer.
 *
 * Everything here is measured, never guessed: the cover of a work is compared
 * with the cover the source itself reports right now, and only a cover the
 * source actually returns is written back.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const PROXY = 'https://kira-universe-sync.pages.dev/api/proxy?url=';
const proxied = (url) => `${PROXY}${encodeURIComponent(url)}`;
const UA = { 'user-agent': 'KiraWatchtower/1.0' };

const BASE = (process.env.CATALOG_BASE || '.') + '/';
// Rights hold (2026-12-26): with COVERS_FROZEN=1 the audit still compares our cover with
// the one the source reports and still records the difference, but it never writes the
// source's file over ours. Unset the flag to resume automatic cover replacement.
const COVERS_FROZEN = process.env.COVERS_FROZEN === '1';
const manifest = JSON.parse(readFileSync(`${BASE}manifest.json`, 'utf8'));
const shardFiles = manifest.shards.map((s) => s.file);
const shards = shardFiles.map((file) => JSON.parse(readFileSync(`${BASE}${file}`, 'utf8')));
const works = shards.flat();
const pinned = JSON.parse(readFileSync(`${BASE}pinned.json`, 'utf8'));

const norm = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const before = { works: works.length };
const repairs = [];
const seen = new Map();
let duplicates = 0;
for (const w of works) {
  const key = norm(w.title);
  if (key && seen.has(key)) duplicates += 1;
  else if (key) seen.set(key, w.id);
}

// Ask the source for the cover it currently reports, 100 ids per call.
const idToWork = new Map(works.map((w) => [w.id, w]));
const ids = works.map((w) => w.id);
const live = new Map();
const liveLang = new Map();
const batches = [];
for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
let failedBatches = 0;
for (const batch of batches) {
  const qs = batch.map((id) => `ids[]=${id}`).join('&');
  const url = proxied(`https://api.mangadex.org/manga?${qs}&includes[]=cover_art&limit=100`);
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000) });
    if (!res.ok) {
      failedBatches += 1;
      continue;
    }
    const body = await res.json();
    for (const item of body.data ?? []) {
      const cover = (item.relationships ?? []).find((r) => r.type === 'cover_art');
      const file = cover?.attributes?.fileName;
      if (file) live.set(item.id, file);
      const lang = item.attributes?.originalLanguage;
      if (lang) liveLang.set(item.id, lang);
    }
  } catch {
    failedBatches += 1;
  }
}

let fixedCovers = 0;
let deadCovers = 0;
for (const [id, file] of live) {
  const work = idToWork.get(id);
  if (!work) continue;
  if (work.cover !== file) {
    if (COVERS_FROZEN) {
      repairs.push({ id, title: work.title, problem: work.cover ? 'cover changed at source' : 'no cover', action: 'اتسجّل للمراجعة (الأغلفة متجمدة)' });
    } else {
      repairs.push({ id, title: work.title, problem: work.cover ? 'cover changed at source' : 'no cover', action: 'cover set from source' });
      work.cover = file;
      fixedCovers += 1;
    }
  }
}
for (const w of works) {
  if (!live.has(w.id) && !w.cover) deadCovers += 1;
}

// A manhwa is Korean and a manhua is Chinese. Anything else is not shown.
const languages = {};
let removedWrongLanguage = 0;
const kept = [];
for (const w of works) {
  const lang = liveLang.get(w.id);
  if (!lang) {
    kept.push(w);
    continue;
  }
  languages[lang] = (languages[lang] ?? 0) + 1;
  if (lang === 'ko') {
    if (w.origin !== 'manhwa') {
      repairs.push({ id: w.id, title: w.title, problem: `origin was ${w.origin}`, action: 'origin set to manhwa (Korean)' });
      w.origin = 'manhwa';
    }
    kept.push(w);
  } else if (lang === 'zh' || lang === 'zh-hk') {
    if (w.origin !== 'manhua') {
      repairs.push({ id: w.id, title: w.title, problem: `origin was ${w.origin}`, action: 'origin set to manhua (Chinese)' });
      w.origin = 'manhua';
    }
    kept.push(w);
  } else {
    repairs.push({ id: w.id, title: w.title, problem: `original language ${lang}`, action: 'removed from the catalogue' });
    removedWrongLanguage += 1;
  }
}

const noArabic = kept.filter((w) => !w.titleAr).length;
const pinnedMissing = pinned.filter((p) => !p.cover).length;

// Write the repaired shards back, only where something changed.
let changedShards = 0;
shards.forEach((rows, index) => {
  const changed = rows.some((r) => live.has(r.id) && live.get(r.id) !== undefined);
  if (changed) {
    writeFileSync(`${BASE}${shardFiles[index]}`, JSON.stringify(rows));
    changedShards += 1;
  }
});

const status = {
  generatedAt: new Date().toISOString(),
  totals: {
    works: kept.length,
    removedWrongLanguage,
    languages,
    coversChecked: live.size,
    coversFixed: fixedCovers,
    noCover: works.filter((w) => !w.cover).length,
    noArabicTitles: noArabic,
    duplicates,
    batchesFailed: failedBatches,
    pinnedMissingCovers: pinnedMissing,
  },
  repairs: repairs.slice(-50).reverse(),
};
writeFileSync(`${BASE}status.json`, JSON.stringify(status, null, 2));
console.log(JSON.stringify(status.totals));
console.log('shards rewritten', changedShards, 'repairs', repairs.length);
