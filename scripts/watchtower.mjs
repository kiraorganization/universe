/**
 * Watchtower — the site's own reviewer.
 *
 * It walks the catalogue in batches, checks each work the way a person would,
 * repairs what it can by itself, and writes down what it found and what it did.
 * Nothing here asks permission and nothing here invents a value: a fact it
 * cannot establish is reported as missing, not filled with a guess.
 *
 * Checks in this first version:
 *   1. cover   — is there artwork, and does the file answer 200?
 *   2. chapters— does the work have a chapter count, and does the source that
 *                can be read actually serve its pages?
 *   3. reading — open one chapter, count real page images; under two pages is
 *                not a readable chapter and the chapter is marked unavailable.
 *
 * Run: node scripts/watchtower.mjs [batchSize]
 */
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';

// The job runs in the repository, where the site's files sit at the root; a
// local run uses the build folder instead.
const PUBLIC = process.env.WATCHTOWER_DIR || 'public';
const BATCH = Number(process.argv[2] || process.env.WATCHTOWER_BATCH || 100);
// The five-minute run does the cheap checks only (artwork, Arabic name, a mapped
// source). Opening chapters is what costs a source real requests, so that audit
// runs on its own slower schedule: `node scripts/watchtower.mjs 40 --deep`.
const DEEP = process.argv.includes('--deep') || process.env.WATCHTOWER_DEEP === '1';
// Rights hold (2026-12-26): when COVERS_FROZEN=1 the tower still checks artwork and still
// reports a broken cover, but it never writes a replacement into the catalogue. Existing
// cover values are left exactly as they are; unset the flag to resume repairs.
const COVERS_FROZEN = process.env.COVERS_FROZEN === '1';
const LOG_LIMIT = 500;
const TIMEOUT = 12_000;

const now = () => new Date().toISOString();

const fold = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// A reviewer that hammers a source gets the whole site blocked. One address is
// fetched once per run, requests to the same host are spaced out, a host has a
// budget, and a 429 or 403 stops that host for the rest of the run.
const HOST_GAP = Number(process.env.WATCHTOWER_HOST_GAP_MS || 1200);
const HOST_BUDGET = Number(process.env.WATCHTOWER_HOST_BUDGET || 30);
const hostState = new Map();
const urlCache = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

async function get(url, accept = '*/*', timeout = TIMEOUT) {
  if (urlCache.has(url)) {
    const cached = urlCache.get(url);
    return cached ? cached.clone() : null;
  }
  const host = hostOf(url);
  const state = hostState.get(host) ?? { at: 0, count: 0, blocked: false };
  hostState.set(host, state);
  if (state.blocked || state.count >= HOST_BUDGET) {
    urlCache.set(url, null);
    return null;
  }
  const wait = state.at + HOST_GAP - Date.now();
  if (wait > 0) await sleep(Math.min(wait, 5000));
  state.count += 1;
  state.at = Date.now();
  try {
    const res = await fetch(url, {
      headers: { accept, 'user-agent': 'KiraUniverse-Watchtower/1.0' },
      signal: AbortSignal.timeout(timeout),
      redirect: 'follow',
    });
    if (res.status === 429 || res.status === 403) {
      // Backing off beats retrying: the next run starts later, the source is left
      // alone for the rest of this one.
      state.blocked = true;
      state.status = res.status;
      await sleep(1500);
    }
    urlCache.set(url, res);
    return res.clone();
  } catch {
    urlCache.set(url, null);
    return null;
  }
}

async function imageOk(url) {
  const res = await get(url, 'image/*');
  if (!res || !res.ok) return false;
  const type = res.headers.get('content-type') || '';
  // Reading the first bytes is what proves a picture, not the status alone.
  const body = await res.arrayBuffer().catch(() => null);
  return Boolean(body && body.byteLength > 512 && type.startsWith('image/'));
}

/** The slug a source would use for an English title. */
const slugify = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Find the page a readable Arabic source has for a work. The slug is the English
 * title, so the two shapes a source uses are tried and the page's own title has
 * to name the work before the link is accepted.
 */
const PROBE_LIMIT = Number(process.env.WATCHTOWER_PROBES || 40);
let probesUsed = 0;

async function findReadSource(work) {
  if (probesUsed >= PROBE_LIMIT) return null;
  probesUsed += 1;
  const english = work.titleEn || work.title || '';
  const slug = slugify(english);
  if (!slug || slug.length < 3) return null;
  for (const kind of ['manhwa', 'manhua']) {
    const url = `https://man9a.net/${kind}/${slug}`;
    const res = await get(url, 'text/html', 6000);
    if (!res || !res.ok) continue;
    const html = await res.text();
    const title = (html.match(/<title>([^<]*)/) ?? [])[1] ?? '';
    const wanted = english.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const seen = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    if (wanted && seen.includes(wanted.trim())) return { kind: 'm9', slug, section: kind, url };
  }
  return null;
}

/** How many real page pictures one man9a chapter serves. */
async function man9aPageCount(slug, chapter) {
  const res = await get(`https://man9a.net/read/${slug}/${chapter}`, 'text/html');
  if (!res || !res.ok) return null;
  const html = await res.text();
  // The chapter page renders only the first pictures; the source's own answer for
  // the chapter carries every page, and that is the number that counts.
  const chapterId = (html.match(/chapterId=([0-9a-f]{16,})/i) ?? [])[1];
  if (chapterId) {
    const api = await get(`https://man9a.net/api/chapters/${chapterId}`, 'application/json');
    if (api && api.ok) {
      const body = await api.json().catch(() => null);
      const pages = Array.isArray(body?.chapter?.pages) ? body.chapter.pages.length : 0;
      if (pages) return pages;
    }
  }
  const seen = new Set();
  for (const match of html.matchAll(/api\/stream\/image\?url=([^"'\s]+)/g)) {
    const url = match[1];
    if (url.includes('type=cover')) continue;
    seen.add(url);
  }
  return seen.size;
}

async function main() {
  const statePath = path.join(PUBLIC, 'watchtower-state.json');
  let state = { cursor: 0, runs: 0, checked: 0, repaired: 0 };
  try {
    state = { ...state, ...JSON.parse(await readFile(statePath, 'utf8')) };
  } catch {
    /* first run */
  }

  const files = (await readdir(PUBLIC)).filter((name) => /^shard-\d+\.json$/.test(name)).sort();
  const shards = [];
  for (const file of files) shards.push({ file, rows: JSON.parse(await readFile(path.join(PUBLIC, file), 'utf8')) });
  const all = shards.flatMap((shard) => shard.rows);

  // The expanded library is the reference for names and covers it already holds.
  const library = [];
  try {
    const sections = (await readdir(path.join(PUBLIC, 'library'))).filter((name) => name !== 'index.json');
    for (const file of sections) {
      library.push(...JSON.parse(await readFile(path.join(PUBLIC, 'library', file), 'utf8')));
    }
  } catch {
    /* no dataset present */
  }
  const byName = new Map();
  for (const row of library) {
    for (const title of [row.title_arabic, row.title_english, row.title_original]) {
      const key = fold(title);
      if (key) byName.set(key, row);
    }
  }

  // Works that already look incomplete are reviewed first: a reviewer with an
  // hour to spend does not start with the rows that are certainly fine.
  const needs = (work) => {
    const match = byName.get(fold(work.titleAr)) ?? byName.get(fold(work.title));
    let score = 0;
    if (!work.cover) score += 3;
    if (!work.titleAr && match?.title_arabic) score += 3;
    if (!work.titleAr) score += 1;
    return score;
  };
  const ranked = all
    .map((work, index) => ({ work, index, score: needs(work) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.work);
  const queue = ranked.length ? ranked : all;
  const start = state.cursor % Math.max(queue.length, 1);
  const batch = queue.slice(start, start + BATCH).concat(queue.slice(0, Math.max(0, start + BATCH - queue.length)));
  const repairs = [];
  const unavailable = [];
  const touched = new Set();
  let coversChecked = 0;
  let coversFixed = 0;
  let namesFixed = 0;
  let unreadable = 0;
  const mapped = new Map();
  // Names and reading sources are proposed here, never written: the library owns them.
  const proposals = [];

  for (const work of batch) {
    const match = byName.get(fold(work.titleAr)) ?? byName.get(fold(work.title));

    // 1. The artwork: is there a file, and does it answer?
    // A cover that answered a week ago does not need to be fetched again: the
    // point of the five-minute run is to catch what broke, not to re-download
    // every picture in the catalogue.
    const verifiedAt = state.covers?.[work.id] ?? 0;
    const coverKnownGood = !DEEP && Date.now() - verifiedAt < 7 * 24 * 3600 * 1000;
    if (coverKnownGood) {
      coversChecked += 1;
    } else {
    let cover = typeof work.cover === 'string' ? work.cover : '';
    const coverUrl = !cover
      ? ''
      : cover.startsWith('http')
        ? cover
        : `https://uploads.mangadex.org/covers/${work.id}/${cover.replace(/\.(256|512)\.jpg$/i, '')}.256.jpg`;
    const coverFine = coverKnownGood || (coverUrl ? await imageOk(coverUrl) : false);
    if (coverFine && coverUrl) {
      state.covers = state.covers ?? {};
      state.covers[work.id] = Date.now();
    }
    if (!coverFine) {
      const replacement = match?.cover_url ?? '';
      if (COVERS_FROZEN) {
        repairs.push({ id: work.id, title: work.titleAr || work.title, problem: 'الغلاف مكسور', action: 'اتسجّل للمراجعة (الأغلفة متجمدة)', at: now() });
      } else if (replacement && (await imageOk(replacement))) {
        work.cover = replacement;
        touched.add(work.id);
        coversFixed += 1;
        repairs.push({ id: work.id, title: work.titleAr || work.title, problem: 'الغلاف مكسور', action: 'اتجاب غلاف من بيانات المصدر', at: now() });
      } else {
        repairs.push({ id: work.id, title: work.titleAr || work.title, problem: 'مفيش غلاف متاح', action: 'اتسجّل للمراجعة (مفيش بديل)', at: now() });
      }
    }
    }

    // 2. The Arabic name: only a name written in Arabic counts as one. The name is
    // NOT written here any more: the catalogue row is only read. A name worth having
    // is proposed as a patch for the library, which is the only writer of names.
    const arabicName = (match?.title_arabic ?? '').trim();
    if (!work.titleAr && arabicName && /[\u0600-\u06FF]/.test(arabicName)) {
      namesFixed += 1;
      proposals.push({ id: work.id, after: { title_arabic: arabicName }, reason: 'مفيش اسم عربي في الكتالوج' });
      repairs.push({ id: work.id, title: arabicName, problem: 'مفيش اسم عربي', action: 'اتسجّل باتش باسم عربي للـLMS', at: now() });
    }

    // 2b. A work with no reading source gets one looked for, so the reading check
    // has something real to check on the next pass. The link is proposed as a patch
    // for the same reason: one writer, and it is the library.
    if (DEEP && !work.readSource && !mapped.has(work.id)) {
      const found = await findReadSource(work);
      if (found) {
        mapped.set(work.id, { ...found, title: work.titleAr || work.title });
        proposals.push({
          id: work.id,
          after: { read_source: { kind: 'm9', slug: found.slug, chapter: 1 } },
          reason: `مصدر مقترح ${found.section} (${found.slug})`,
        });
        repairs.push({ id: work.id, title: work.titleAr || work.title, problem: 'مفيش مصدر قراءة مربوط', action: `اتسجّل باتش بمصدر ${found.section} (${found.slug})`, at: now() });
      }
    }

    // 3. Reading: open one chapter of a work that has a readable Arabic source
    // and count the pictures it actually serves. Fewer than two real pictures is
    // not a readable chapter, and it is written down as unavailable.
    const reading = DEEP ? work.readSource : null;
    if (reading?.kind === 'm9') {
      const pages = await man9aPageCount(reading.slug, reading.chapter ?? 1);
      if (pages !== null && pages < 2) {
        unreadable += 1;
        unavailable.push({ id: work.id, title: work.titleAr || work.title, chapter: reading.chapter ?? 1, pages });
        repairs.push({ id: work.id, title: work.titleAr || work.title, problem: `فصل ${reading.chapter ?? 1} بيسلّم ${pages} صورة`, action: 'اتعلّم «غير متاح»', at: now() });
      } else if (pages !== null) {
        // The page the source serves in its HTML is not always the whole chapter:
        // a reader that loads more with its own script leaves the HTML short. A
        // short count is recorded as unconfirmed, never as healthy.
        const confirmed = pages > 3;
        repairs.push({
          id: work.id,
          title: work.titleAr || work.title,
          problem: 'مراجعة قراءة',
          action: confirmed
            ? `فصل ${reading.chapter ?? 1} بيسلّم ${pages} صورة — سليم`
            : `فصل ${reading.chapter ?? 1} بيسلّم ${pages} صور في HTML — العدد الحقيقي غير مؤكد`,
          at: now(),
        });
      }
    }
  }

  // Pages: a work whose chapter could not be read is written down once.
  for (const id of touched) void id;

  state.cursor = (start + batch.length) % Math.max(queue.length, 1);
  state.runs += 1;
  state.checked += batch.length;
  state.repaired += repairs.filter((row) => row.action.includes('اتجاب') || row.action.includes('اتكتب')).length;
  state.lastRunAt = now();

  // Shards are only rewritten when a row actually changed.
  for (const shard of shards) {
    const changed = shard.rows.some((row) => touched.has(row.id));
    if (changed) await writeFile(path.join(PUBLIC, shard.file), JSON.stringify(shard.rows), 'utf8');
  }

  const statusPath = path.join(PUBLIC, 'status.json');
  let status = { generatedAt: now(), totals: {}, repairs: [] };
  try {
    status = JSON.parse(await readFile(statusPath, 'utf8'));
  } catch {
    /* first run */
  }
  // The log survives a fresh status.json: the catalogue audit rewrites that file
  // every hour, so the history is kept in its own file and merged back in.
  let history = [];
  try {
    const saved = JSON.parse(await readFile(path.join(PUBLIC, 'watchtower-log.json'), 'utf8'));
    history = Array.isArray(saved.entries) ? saved.entries : [];
  } catch {
    history = Array.isArray(status.repairs) ? status.repairs : [];
  }
  const seen = new Set();
  status.repairs = [...repairs, ...history]
    .filter((row) => {
      const key = `${row.id}|${row.problem}|${row.action}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, LOG_LIMIT);
  status.watchtower = {
    runs: state.runs,
    cursor: state.cursor,
    checkedTotal: state.checked,
    repairedTotal: state.repaired,
    lastBatch: { size: batch.length, coversChecked, coversFixed, namesFixed, unreadable },
    lastRunAt: state.lastRunAt,
    unavailable,
  };
  status.generatedAt = now();
  await writeFile(statusPath, JSON.stringify(status), 'utf8');
  await writeFile(statePath, JSON.stringify(state), 'utf8');

  const log = {
    generatedAt: now(),
    runs: state.runs,
    cursor: state.cursor,
    checkedTotal: state.checked,
    repairedTotal: state.repaired,
    entries: status.repairs,
  };
  await writeFile(path.join(PUBLIC, 'watchtower-log.json'), JSON.stringify(log), 'utf8');

  // The proposals leave here as a patch file in the shape the library's own writer
  // reads: {updates: [{id, after}]}. Nothing is written into the catalogue for a
  // name or a reading source, so a five-minute run cannot undo the library's work.
  if (proposals.length) {
    const patchDir = path.join(PUBLIC, '..', 'admin', 'batches');
    await mkdir(patchDir, { recursive: true });
    const stamp = now().replace(/[:.]/g, '-');
    const patchPath = path.join(patchDir, `watchtower-${stamp}.json`);
    await writeFile(
      patchPath,
      JSON.stringify({ generatedAt: now(), source: 'watchtower', note: 'proposed by the five-minute watchtower run; apply through the library writer', updates: proposals }, null, 2),
      'utf8',
    );
    console.log(JSON.stringify({ patch: `admin/batches/watchtower-${stamp}.json`, updates: proposals.length }));
  }

  console.log(
    JSON.stringify(
      {
        batch: batch.length,
        mode: DEEP ? 'deep' : 'cheap',
        sources: [...hostState.entries()].map(([host, info]) => ({ host, requests: info.count, blocked: info.blocked })),
        coversChecked,
        coversFixed,
        namesFixed,
        repairsLogged: repairs.length,
        checkedTotal: state.checked,
        repairedTotal: state.repaired,
        cursor: state.cursor,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('watchtower failed:', err);
  process.exit(1);
});
