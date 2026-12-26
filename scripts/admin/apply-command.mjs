#!/usr/bin/env node
/**
 * The admin command layer for KIRA Universe (مانجا فلاش).
 *
 * One command in, one change out. Everything runs inside the GitHub workflow,
 * so the only credential involved is the workflow's own GITHUB_TOKEN — there is
 * no personal token anywhere. The command arrives as JSON in ADMIN_COMMAND:
 *
 *   {"command":"work.update","payload":{"id":"fx-...","fields":{"title_arabic":"..."}}}
 *
 * Commands (see admin/README.md for the full reference):
 *   work.add            {section, work}
 *   work.update         {id, fields}
 *   work.delete         {id}                      explicit only, never automatic
 *   work.cover          {id, cover_url}
 *   work.source         {id, source, slug, chapter}
 *   chapter.add         {id | slug, numbers:[..]}
 *   chapter.delete      {id | slug, numbers:[..]}
 *   chapter.unavailable {id | slug, numbers:[..]}   (available:false parks them, true frees them)
 *   chapter.pages       {id | slug, number, pages:[url]}   (manual page list)
 *   quality.report      {}                        writes admin/quality.json
 *   export              {}                        writes admin/export.json
 *   import.apply        {data, dryRun?}           validates, diffs, then writes
 *   patch.batch         {file, overwrite?}        applies admin/batches/<name>.json updates
 *
 *   node scripts/admin/apply-command.mjs --command '{"command":"..."}'      # dry run
 *   node scripts/admin/apply-command.mjs --command '...' --write            # applies
 *   ADMIN_COMMAND='...' node scripts/admin/apply-command.mjs --write        # workflow path
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { adapterFor, sourceFromUrl, seriesFor, imageSize } from './sources.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[i + 1];
};
const flag = (name) => argv.includes(`--${name}`);

const ROOT = String(arg('repo-root', '.'));
const WRITE = flag('write');
// A command can be far larger than one argument may be: the kernel refuses any
// single argv entry over 131,072 bytes (MAX_ARG_STRLEN) and the child process
// then never starts at all, with no error of its own. So a big command travels
// as a file path, and this is the only path a batch uses.
const commandFile = arg('command-file', '');
const raw =
  commandFile && commandFile !== true
    ? readFileSync(String(commandFile), 'utf8')
    : arg('command', process.env.ADMIN_COMMAND || '');
if (!raw || raw === true) {
  console.error('no command: pass --command JSON or set ADMIN_COMMAND');
  process.exit(2);
}

let command;
try {
  command = typeof raw === 'string' ? JSON.parse(raw) : raw;
} catch (error) {
  console.error(`command is not valid JSON: ${error.message}`);
  process.exit(2);
}

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  } catch {
    return fallback;
  }
};
/**
 * Nothing that looks like a credential may ever reach a committed file.
 * Checked on every write, not just on the validate command.
 */
const SECRET_MARKERS = [/ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /\bBearer\s+[A-Za-z0-9._-]{20,}/, /cfut[A-Za-z0-9_-]{10,}/, /CLOUDFLARE_API_TOKEN/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

function assertNoSecrets(path, text) {
  for (const marker of SECRET_MARKERS) {
    if (marker.test(text)) throw new Error(`refusing to write ${path}: it contains what looks like a credential (${marker.source})`);
  }
}

const writeJson = (path, value) => {
  const text = JSON.stringify(value);
  assertNoSecrets(path, text);
  writeFileSync(join(ROOT, path), text);
};
const now = () => new Date().toISOString();

const chapters = readJson('chapters.json', {});
const library = {};
for (const section of SECTIONS) {
  const rows = readJson(`library/${section}.json`, null);
  if (Array.isArray(rows)) library[section] = rows;
}


/** A record that arrived wrapped in {set:{...}} is flattened once, inner fields winning. */
function unwrapRecord(record) {
  if (!record || typeof record !== 'object') return record;
  if (!record.set || typeof record.set !== 'object') return record;
  const { set, ...rest } = record;
  return { ...rest, ...set };
}

const isWrapped = (record) => Boolean(record && typeof record === 'object' && record.set && typeof record.set === 'object');

const touched = { files: new Set(), notes: [] };
const note = (text) => {
  touched.notes.push(text);
  console.log(text);
};

function findWork(id, onlySection) {
  for (const [section, rows] of Object.entries(library)) {
    if (onlySection && section !== onlySection) continue;
    const index = rows.findIndex((w) => String(w.id) === String(id));
    if (index !== -1) return { section, rows, index, work: rows[index] };
  }
  return null;
}

function findEntry({ id, slug }) {
  if (slug && chapters[slug]) return { key: slug, entry: chapters[slug] };
  if (id) {
    const found = findWork(id);
    const sourceSlug = found?.work?.read_source?.slug;
    if (sourceSlug && chapters[sourceSlug]) return { key: sourceSlug, entry: chapters[sourceSlug] };
    const key = Object.keys(chapters).find((k) => k === id || chapters[k]?.slug === id || chapters[k]?.slug === sourceSlug);
    if (key) return { key, entry: chapters[key] };
  }
  return null;
}

/**
 * A chapter list only grows.
 *
 * A source that suddenly lists three chapters where the file holds 172 is having a
 * bad day, not a work that lost 169 chapters, so a shorter list is refused instead
 * of overwriting the record. A longer list is merged, so no number is ever dropped.
 */
/**
 * Kira's rule, 2026-12-26: a chapter is declared only when its pages are on our hosts.
 *
 * A source that claims 3,855 chapters and serves none of them used to put 3,855 numbers
 * on the page, and every one of them answered «الفصل ده مش متاح». The declared list is now
 * exactly the chapters we can open, and the number the source claims is kept in
 * `source_declared` so the page can still say «من أصل Y» instead of looking dead.
 */
const servedOf = (entry) =>
  Object.entries(entry?.pages || {})
    .filter(([, list]) => Array.isArray(list) && list.length)
    .map(([n]) => Number(n))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

function applyDeclaredRule(entry, sourceNumbers) {
  const served = servedOf(entry);
  const declaredBefore = (entry.chapters || []).map(Number);
  const incoming = Array.isArray(sourceNumbers) ? [...new Set(sourceNumbers.map(Number).filter((n) => Number.isFinite(n) && n >= 0))] : [];
  const sourceMax = Math.max(Number(entry.source_declared) || 0, declaredBefore.length, incoming.length);
  entry.source_declared = Math.max(sourceMax, served.length);
  entry.chapters = served;
  entry.unavailable = [];
  return { before: declaredBefore.length, after: served.length, source_declared: entry.source_declared };
}

function mergeChapterList(existing, incoming) {
  const clean = (list) =>
    [...new Set((list || []).map(Number))].filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  const before = clean(existing);
  const after = clean(incoming);
  if (after.length < before.length) return before;
  return clean([...before, ...after]);
}

/**
 * The Arabic description we wrote is never replaced by a source blurb.
 *
 * Source descriptions arrive cut off with "..." and used to overwrite a full Arabic
 * one on every import. The text already in the record wins unless it is empty or
 * itself cut off; every other field still updates normally.
 */
const CUT_OFF = /(\.\.\.|…)\s*$/;
function keepArabicDescription(existing, incoming) {
  const before = String(existing ?? '').trim();
  const next = String(incoming ?? '').trim();
  if (!next) return before || null;
  if (before && !CUT_OFF.test(before)) return before;
  return next;
}

/** After a chapter change, bring the work's own counters in line with chapters.json. */
/**
 * routes.json is the 404 router's index: a work has a public URL only if it is in here.
 * It used to be generated from a snapshot and fell behind the library, so works added
 * since landed on the home page. It is now derived from the library in the same write,
 * the way the declared list is derived from the pages.
 */
function rebuildRoutes() {
  const routes = {};
  for (const section of SECTIONS) {
    for (const row of library[section] || []) {
      if (!row || !row.id) continue;
      routes[String(row.id)] = [section, String(row.id)];
    }
  }
  return routes;
}

function syncLibraryCounts(key) {
  const entry = chapters[key];
  if (!entry) return;
  const numbers = (entry.chapters || []).map(Number);
  const max = numbers.length ? Math.max(...numbers) : 0;
  // The row shows what the reader can open, and what the source claims beside it:
  // a work of 3,855 chapters we cannot serve reads as «0 من أصل 3855», not «3855».
  const sourceDeclared = Math.max(Number(entry.source_declared) || 0, numbers.length);
  entry.source_declared = sourceDeclared;
  for (const [section, rows] of Object.entries(library)) {
    const index = rows.findIndex((w) => String(w.read_source?.slug || '') === String(key));
    if (index === -1) continue;
    rows[index] = {
      ...rows[index],
      latest_chapter: max,
      chapters: numbers.length,
      source_declared: Math.max(Number(rows[index].source_declared) || 0, sourceDeclared),
    };
    touched.files.add(`library/${section}.json`);
    return;
  }
}

const PATCH_FIELDS = [
  'title_arabic', 'title_english', 'title_original', 'description_arabic', 'cover_url', 'author', 'artist',
  'genres', 'country', 'year', 'status', 'chapters', 'volumes', 'rating', 'rating_source', 'rating_count',
  'language', 'source_url', 'sources', 'latest_chapter', 'chapter1_pages', 'read_source', 'source_label', 'section',
  'unavailable', 'unavailable_reason', 'chapters_original', 'source_declared', 'read_status', 'read_status_note', 'watch_links',
  'status_arabic', 'next_episode', 'episodes', 'aired_episodes',
];

const requireWork = (payload) => {
  const found = findWork(payload?.id, payload?.section);
  if (!found) throw new Error(`work not found: ${payload?.id}${payload?.section ? ` in ${payload.section}` : ''}`);
  return found;
};

/* ---------------------------------------------------------------- the commands */
/* ------------------------------------------------------------- the page gate */
// Kira's rule, 2026-12-26: a chapter is declared only when its pages open. Every page URL
// that is about to be written is fetched with a cache-buster, because a stale edge cache
// answers 200 for a file that no longer exists. A patch that fails is refused whole, with
// the dead URLs named — a guard that only runs when someone remembers is how the site got
// a chapter of 404s in the first place.
const PAGE_CONCURRENCY = Number(process.env.PAGE_CHECK_CONCURRENCY || 16);
const PAGE_TIMEOUT_MS = Number(process.env.PAGE_CHECK_TIMEOUT_MS || 20000);
const MIN_PAGE_BYTES = 200;

const cacheBuster = () => `cb=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

async function checkPage(url) {
  const target = url.includes('?') ? `${url}&${cacheBuster()}` : `${url}?${cacheBuster()}`;
  try {
    const res = await fetch(target, {
      headers: { 'user-agent': 'KiraWatchtower/1.0 (+https://kiraorganization.github.io/universe/)', accept: 'image/*', 'cache-control': 'no-cache', pragma: 'no-cache' },
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      redirect: 'follow',
    });
    const type = String(res.headers.get('content-type') || '');
    if (!res.ok) return { ok: false, url, status: res.status, type, why: `http-${res.status}` };
    if (!type.startsWith('image/')) return { ok: false, url, status: res.status, type, why: `not-an-image (${type || 'no content-type'})` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < MIN_PAGE_BYTES) return { ok: false, url, status: res.status, type, why: `too-small (${buf.length} bytes)` };
    return { ok: true, url, status: res.status, type, bytes: buf.length };
  } catch (error) {
    return { ok: false, url, status: 0, type: '', why: error.message };
  }
}

async function verifyPages(urls) {
  const list = [...new Set((urls || []).map((u) => String(u || '').trim()).filter(Boolean))];
  const dead = [];
  let ok = 0;
  for (let i = 0; i < list.length; i += PAGE_CONCURRENCY) {
    const results = await Promise.all(list.slice(i, i + PAGE_CONCURRENCY).map(checkPage));
    for (const result of results) {
      if (result.ok) ok += 1;
      else dead.push(result);
    }
  }
  return { checked: list.length, ok, dead };
}

const describeDead = (dead) =>
  dead
    .slice(0, 20)
    .map((d) => `${d.url} → ${d.why || d.status}`)
    .join(' | ');

/** Try the same page name with the other extensions a source might have used. */
const PAGE_EXTENSIONS = ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif'];
async function twinOf(url) {
  const match = url.match(/^(.*)\.([a-z0-9]{2,5})(\?.*)?$/i);
  if (!match) return null;
  const [, base, ext, query] = match;
  const candidates = PAGE_EXTENSIONS.filter((e) => e !== ext.toLowerCase()).map((e) => `${base}.${e}${query || ''}`);
  const found = [];
  for (let i = 0; i < candidates.length; i += PAGE_CONCURRENCY) {
    const slice = candidates.slice(i, i + PAGE_CONCURRENCY);
    const results = await Promise.all(slice.map(checkPage));
    for (const result of results) if (result.ok) found.push(result.url.replace(/[?&]cb=[^&]*$/, ''));
    if (found.length > 1) break;
  }
  const unique = [...new Set(found)];
  return unique.length === 1 ? unique[0] : null;
}

const COMMANDS = {
  'work.add'({ section, work }) {
    if (!SECTIONS.includes(section)) throw new Error(`unknown section: ${section}`);
    work = unwrapRecord(work);
    if (isWrapped(work)) throw new Error('work still carries a set wrapper after unwrapping');
    if (!work?.id) throw new Error('work.id is required');
    if (findWork(work.id)) throw new Error(`work already exists: ${work.id}`);
    const row = { section, ...work };
    library[section] = [...library[section], row];
    touched.files.add(`library/${section}.json`);
    note(`added ${work.id} to ${section}`);
    return { id: work.id, section };
  },

  'work.update'({ id, fields }) {
    if (!fields || typeof fields !== 'object') throw new Error('fields is required');
    if (fields.set && typeof fields.set === 'object') fields = { ...fields, ...fields.set, set: undefined };
    delete fields.set;
    const { section, rows, index, work } = requireWork({ id });
    const allowed = [
      'title_arabic', 'title_english', 'title_original', 'description_arabic', 'cover_url', 'author', 'artist',
      'genres', 'country', 'year', 'status', 'chapters', 'volumes', 'rating', 'rating_source', 'rating_count',
      'language', 'source_url', 'sources', 'latest_chapter', 'chapter1_pages', 'read_source', 'source_label', 'section',
      'unavailable', 'unavailable_reason', 'chapters_original', 'read_status', 'read_status_note', 'watch_links',
      'count_verified', 'hidden', 'is_hidden', 'kind', 'license', 'description_append',
    ];
    const rejected = Object.keys(fields).filter((k) => !allowed.includes(k) && k !== 'id' && k !== 'title');
    if (rejected.length) throw new Error(`fields not allowed: ${rejected.join(', ')}`);
    // 'title' is not a library field: it is the heading of the chapters.json entry, so the
    // reader and the catalogue show the same name.
    const chapterTitle = fields.title === undefined ? null : String(fields.title).trim();
    delete fields.title;
    if (chapterTitle !== null) {
      const entry = findEntry({ id });
      if (entry) {
        entry.entry.title = chapterTitle;
        touched.files.add('chapters.json');
        note(`chapters.json: ${entry.key} title = ${chapterTitle}`);
      } else {
        note(`chapters.json: no entry for ${id}, title left alone`);
      }
    }
    if (fields.section && fields.section !== section) {
      if (!SECTIONS.includes(fields.section)) throw new Error(`unknown section: ${fields.section}`);
      const moved = { ...work, ...fields };
      library[section] = rows.filter((_, i) => i !== index);
      library[fields.section] = [...library[fields.section], moved];
      touched.files.add(`library/${section}.json`);
      touched.files.add(`library/${fields.section}.json`);
      note(`moved ${id}: ${section} -> ${fields.section}`);
      return { id, moved: fields.section };
    }
    if (fields.description_arabic !== undefined) {
      const kept = keepArabicDescription(work.description_arabic, fields.description_arabic);
      if (kept === (String(work.description_arabic ?? '').trim() || null)) {
        delete fields.description_arabic;
        note(`kept the Arabic description of ${id}: the incoming one is a source blurb`);
      } else {
        fields.description_arabic = kept;
      }
      if (!Object.keys(fields).length) return { id, updated: [] };
    }
    // Kira reads a book's page: a description that keeps the old Arabic but loses the
    // source and the edition hides them where nobody looks. The kept text stays, and the
    // edition is appended to it instead of living only in the license field.
    if (fields.description_append !== undefined) {
      const extra = String(fields.description_append || '').trim();
      delete fields.description_append;
      const base = String(fields.description_arabic ?? work.description_arabic ?? '').trim();
      if (extra && !base.includes(extra)) {
        fields.description_arabic = `${base} ${extra}`.trim();
        note(`appended the edition to the description of ${id}`);
      }
    }
    if (!Object.keys(fields).length) return { id, updated: [] };
    rows[index] = { ...work, ...fields };
    touched.files.add(`library/${section}.json`);
    note(`updated ${id}: ${Object.keys(fields).join(', ')}`);
    return { id, updated: Object.keys(fields) };
  },

  'work.delete'({ id }) {
    const { section, rows, index, work } = requireWork({ id });
    const answer = rows[index];
    library[section] = rows.filter((_, i) => i !== index);
    touched.files.add(`library/${section}.json`);
    note(`deleted ${id} from ${section}`);
    return { id, deleted: answer.title_arabic || answer.title_english || id, section };
  },

  'work.cover'({ id, cover_url }) {
    if (!cover_url) throw new Error('cover_url is required');
    const { section, rows, index } = requireWork({ id });
    rows[index] = { ...rows[index], cover_url: String(cover_url) };
    touched.files.add(`library/${section}.json`);
    note(`cover of ${id} -> ${cover_url}`);
    return { id, cover_url };
  },

  /**
   * Point one work at a source. The slug is the caller's: a work id is not a slug
   * on any source, so it is never used as one (that is how nine fx -> rq works
   * ended up asking riwaq for a work id and getting 404).
   */
  async 'work.source'(payload) {
    const { id, source, slug, chapter } = payload || {};
    const { section, rows, index } = requireWork({ id });
    const row = rows[index];
    const kind = String(source || '').trim();
    if (!kind) throw new Error('source is required');
    const previous = row.read_source || {};
    const previousKind = previous.kind ? String(previous.kind) : '';
    const previousSlug = previous.slug ? String(previous.slug) : '';
    const given = slug === undefined || slug === null ? '' : String(slug).trim();
    if (given && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(given)) throw new Error(`slug "${given}" is not a source slug`);
    let nextSlug = given;
    if (!nextSlug) {
      if (previousSlug && (!previousKind || previousKind === kind)) nextSlug = previousSlug;
      else if (previousSlug) throw new Error(`slug is required: ${id} moves from ${previousKind}:${previousSlug} to ${kind} — pass the ${kind} slug, never the work id`);
      else throw new Error(`slug is required: ${id} has no ${kind} slug yet — pass the ${kind} slug`);
    }
    const warning = nextSlug === id ? 'slug equals the work id: the source answers 404 unless the work really is keyed by its id' : null;
    const base = { mr: 'https://mangarabi.com', m9: 'https://man9a.net', mt: 'https://mangatime.org', rq: 'https://riwaqmanhwa.com', fx: 'https://fareeqx.com', az: 'https://azorafly.com' }[kind] || '';
    // Optional explicit base for the chapters.json entry (mangatime series urls, for example).
    // Anything that is not a plain http(s) url is refused instead of written.
    const requestedBase = payload.base === undefined || payload.base === null || payload.base === ''
      ? ''
      : String(payload.base).trim();
    if (requestedBase && !/^https?:\/\/[^\s]+$/i.test(requestedBase)) {
      throw new Error(`base "${requestedBase}" is not an http(s) url`);
    }
    // A work pointed at a source that answers no chapters is a work the reader cannot open.
    // The list is fetched first, so a source that returns nothing refuses the whole command
    // and the row keeps its previous source.
    let listedNumbers = null;
    if (payload.fill !== false) {
      const adapter = adapterFor(kind);
      if (!adapter) throw new Error(`no adapter for source ${kind}`);
      let listed = [];
      try {
        listed = await adapter.listChapters(nextSlug);
      } catch (error) {
        throw new Error(`source ${kind}:${nextSlug} listed no chapters (${error.message}) — source change refused`);
      }
      const numbers = listed.map((c) => Number(c.number)).filter((n) => Number.isFinite(n) && n >= 0);
      if (!numbers.length) throw new Error(`source ${kind}:${nextSlug} returned zero chapters — source change refused`);
      listedNumbers = [...new Set(numbers)].sort((a, b) => a - b);
    }

    const read_source = { kind, slug: nextSlug, chapter: Number(chapter || previous.chapter || 1) };
    const nextRow = { ...row, read_source };
    if (payload.source_url) nextRow.source_url = String(payload.source_url);
    if (payload.source_label) nextRow.source_label = String(payload.source_label);
    rows[index] = nextRow;
    touched.files.add(`library/${section}.json`);

    // chapters.json is keyed by the source slug. Move the entry this work owned
    // onto the new slug so the importer stops reading the stale key.
    let oldKey = null;
    let moved = null;
    if (previousSlug && previousSlug !== nextSlug) {
      oldKey = Object.keys(chapters).find((key) => key === previousSlug || key === id || String(chapters[key]?.slug || '') === previousSlug) || null;
      if (oldKey && oldKey !== nextSlug) {
        moved = chapters[oldKey];
        delete chapters[oldKey];
      }
    }
    const existing = chapters[nextSlug];
    if (existing || moved) {
      const entry = existing || moved;
      const numbers = [...new Set([...(moved?.chapters || []), ...(existing?.chapters || [])].map(Number))].filter((n) => n > 0).sort((a, b) => a - b);
      const parked = [...new Set([...(moved?.unavailable || []), ...(existing?.unavailable || [])].map(Number))].filter((n) => n > 0).sort((a, b) => a - b);
      chapters[nextSlug] = {
        ...entry,
        source: kind,
        slug: nextSlug,
        base: requestedBase || entry.base || base,
        chapters: numbers.length ? numbers : entry.chapters || [],
        slugs: { ...(entry.slugs || {}), [kind]: nextSlug },
      };
      if (parked.length) chapters[nextSlug].unavailable = parked;
      touched.files.add('chapters.json');
      if (moved && !existing) note(`chapters.json: moved ${oldKey} -> ${nextSlug} (${numbers.length} chapters kept)`);
      else note(`chapters.json: ${nextSlug} now reads from ${kind}`);
    } else {
      chapters[nextSlug] = {
        title: nextRow.title_arabic || nextRow.title_english || nextRow.id,
        source: kind,
        slug: nextSlug,
        kind: section.includes('manhua') ? 'manhua' : 'manhwa',
        base: requestedBase || base,
        chapters: [],
        slugs: { [kind]: nextSlug },
      };
      touched.files.add('chapters.json');
      note(`chapters.json: created entry for ${nextSlug} (${kind})`);
    }
    if (listedNumbers) {
      const entry = chapters[nextSlug] || (chapters[nextSlug] = {
        title: nextRow.title_arabic || nextRow.title_english || nextRow.id,
        source: kind,
        slug: nextSlug,
        kind: section.includes('manhua') ? 'manhua' : 'manhwa',
        base: requestedBase || base,
      });
      entry.chapters = mergeChapterList(entry.chapters, listedNumbers);
      entry.source = kind;
      entry.slug = nextSlug;
      if (!entry.base) entry.base = requestedBase || base;
      touched.files.add('chapters.json');
      syncLibraryCounts(nextSlug);
      note(`chapters.json: ${nextSlug} holds ${listedNumbers.length} chapters from ${kind}`);
    }
    note(`linked ${id} -> ${kind}:${nextSlug} (chapter ${read_source.chapter})`);
    if (warning) note(`warning: ${id} ${warning}`);
    return { id, read_source, chaptersKey: nextSlug, chapters: listedNumbers ? listedNumbers.length : null, migratedFrom: moved && !existing ? oldKey : null, warning };
  },

  /**
   * Merge one work row into another. Nothing is lost: the absorbed row's id and
   * titles become aliases on the surviving row, and every field it carried that
   * the survivor was missing is copied over. Chapters and page lists are unioned
   * into the chapters.json entry. The whole thing is written to admin/merge-log.json.
   */
  'work.merge'({ keep, merge, keepSection, mergeSection }) {
    if (!keep || !merge) throw new Error('keep and merge are required');
    if (keep === merge && keepSection === mergeSection) throw new Error('keep and merge are the same row');
    const survivor = requireWork({ id: keep, section: keepSection });
    const absorbed = requireWork({ id: merge, section: mergeSection });
    if (survivor.section === absorbed.section && survivor.index === absorbed.index) throw new Error('keep and merge are the same row');
    const rowA = survivor.work;
    const rowB = absorbed.work;
    const merged = { ...rowB, ...rowA };

    const fillIfEmpty = ['title_arabic', 'title_english', 'title_original', 'description_arabic', 'cover_url', 'author', 'artist', 'country', 'year', 'status', 'language', 'source_url', 'source_label'];
    const copied = [];
    for (const field of fillIfEmpty) {
      if ((merged[field] === undefined || merged[field] === null || merged[field] === '') && rowB[field]) {
        merged[field] = rowB[field];
        copied.push(field);
      }
    }
    merged.genres = [...new Set([...(rowA.genres || []), ...(rowB.genres || [])])];
    merged.sources = [...(rowA.sources || []), ...(rowB.sources || [])].filter((s, i, all) => all.findIndex((x) => x?.url === s?.url) === i);
    merged.aliases = [...new Set([...(rowA.aliases || []), ...(rowB.aliases || []), merge, ...(rowB.title_arabic ? [rowB.title_arabic] : []), ...(rowB.title_english ? [rowB.title_english] : [])])].filter((a) => a !== keep);

    // keep a real reading source over a placeholder one
    const rank = (source) => (source?.kind === 'static' || !source?.kind ? 0 : 1);
    merged.read_source = rank(rowA.read_source) >= rank(rowB.read_source) ? rowA.read_source : rowB.read_source;

    // union any chapter numbers either row carried inline
    const inline = [...new Set([...(rowA.read_source?.chapters || []), ...(rowB.read_source?.chapters || [])].map(Number))].filter((n) => n > 0);
    const slug = merged.read_source?.slug;
    if (slug) {
      const entry = chapters[slug] || (chapters[slug] = { title: merged.title_arabic || merged.title_english || keep, source: merged.read_source.kind, slug, kind: survivor.section.includes('manhua') ? 'manhua' : 'manhwa', base: '', chapters: [] });
      if (inline.length) entry.chapters = [...new Set([...(entry.chapters || []).map(Number), ...inline])].sort((a, b) => a - b);
      merged.latest_chapter = entry.chapters?.length ? Math.max(...entry.chapters.map(Number)) : merged.latest_chapter;
      merged.chapters = (entry.chapters || []).length || merged.chapters;
      touched.files.add('chapters.json');
    }

    // A merged-away work can own hosted pages or a cover the survivor lacks. Neither may
    // vanish with the row: hosted pages move onto the survivor's entry, and the cover entry
    // is handed over before the absorbed key is dropped from covers.json.
    const absorbedSlug = absorbed.work.read_source?.slug;
    const absorbedEntry = absorbedSlug ? chapters[absorbedSlug] : null;
    const survivorEntry = slug ? chapters[slug] : null;
    let pagesMoved = 0;
    if (absorbedEntry && survivorEntry && absorbedSlug !== slug) {
      const held = Object.keys(absorbedEntry.pages || {});
      if (held.length && !Object.keys(survivorEntry.pages || {}).length) {
        survivorEntry.pages = { ...absorbedEntry.pages };
        if (absorbedEntry.chapter_meta) survivorEntry.chapter_meta = { ...absorbedEntry.chapter_meta };
        if (absorbedEntry.hosted) survivorEntry.hosted = absorbedEntry.hosted;
        survivorEntry.chapters = [...new Set([...(survivorEntry.chapters || []).map(Number), ...held.map(Number), ...(absorbedEntry.chapters || []).map(Number)])].sort((a, b) => a - b);
        // the entry's list can be shorter than the row's real count: never lower it
        merged.chapters = Math.max(Number(merged.chapters) || 0, survivorEntry.chapters.length);
        merged.latest_chapter = Math.max(Number(merged.latest_chapter) || 0, ...survivorEntry.chapters.map(Number));
        pagesMoved = held.length;
        touched.files.add('chapters.json');
        note(`${keep}: took ${held.length} hosted pages from ${absorbedSlug}`);
      }
    }
    const coverMap = coversWrite || readJson('covers.json', {});
    const absorbedCover = coverMap[merge];
    let coverMoved = false;
    if (absorbedCover) {
      if (!coverMap[keep]) { coverMap[keep] = absorbedCover; coverMoved = true; }
      delete coverMap[merge];
      coversWrite = coverMap;
      touched.files.add('covers.json');
      note(`covers.json: ${merge} -> ${keep}${coverMoved ? ' (moved)' : ' (survivor already had one)'}`);
    }

    merged.merged_from = [...(rowA.merged_from || []), { id: merge, at: now(), copied }];
    library[survivor.section][survivor.index] = merged;
    library[absorbed.section] = absorbed.rows.filter((_, i) => i !== absorbed.index);
    touched.files.add(`library/${survivor.section}.json`);
    if (absorbed.section !== survivor.section) touched.files.add(`library/${absorbed.section}.json`);

    // accumulate in memory: several merges in one batch must all reach the log
    mergeLogWrite = mergeLogWrite || readJson('admin/merge-log.json', { entries: [] });
    mergeLogWrite.entries = [{ at: now(), keep, merge, copied, pagesMoved, coverMoved, chapters: merged.chapters, latest_chapter: merged.latest_chapter, aliases: merged.aliases }, ...(mergeLogWrite.entries || [])].slice(0, 200);
    touched.files.add('admin/merge-log.json');
    note(`merged ${merge} into ${keep} (copied ${copied.length} fields, ${merged.chapters} chapters)`);
    return { keep, merge, copied, pagesMoved, coverMoved, chapters: merged.chapters, latest_chapter: merged.latest_chapter, aliases: merged.aliases };
  },

  /**
   * Create or merge one chapters.json entry from a full entry object, so the reader has a
   * record for every work that has a readable source before any page is hosted.
   */
  'entry.ensure'({ key, entry }) {
    const target = String(key || entry?.slug || '').trim();
    if (!target) throw new Error('key is required');
    if (!entry || typeof entry !== 'object') throw new Error('entry is required');
    const existing = chapters[target];
    const next = { ...(existing || {}), ...entry };
    if (Array.isArray(next.chapters)) {
      next.chapters = [...new Set(next.chapters.map(Number))].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    }
    chapters[target] = next;
    touched.files.add('chapters.json');
    syncLibraryCounts(target);
    return { key: target, created: !existing, chapters: (next.chapters || []).length };
  },

  /** Remove one whole chapters.json entry. Explicit only: nothing else ever drops an entry. */
  'entry.delete'({ key, slug }) {
    const target = String(key || slug || '').trim();
    if (!target) throw new Error('key is required');
    if (!chapters[target]) throw new Error(`no chapters.json entry for ${target}`);
    const had = (chapters[target].chapters || []).length;
    delete chapters[target];
    touched.files.add('chapters.json');
    note(`entry.delete: ${target} removed (${had} chapters)`);
    return { key: target, removed: true, chapters: had };
  },

  'chapter.add'({ id, slug, numbers }) {
    const found = findEntry({ id, slug });
    if (!found) throw new Error(`no chapters.json entry for ${id || slug}`);
    // The numbers a source lists are a claim, not a chapter: they are recorded as the
    // source's own count and only the ones we can actually serve enter the declared list.
    const incoming = (Array.isArray(numbers) ? numbers : []).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
    const r = applyDeclaredRule(found.entry, incoming);
    touched.files.add('chapters.json');
    syncLibraryCounts(found.key);
    note(`${found.key}: source claims ${r.source_declared}, declaring ${r.after}`);
    return { key: found.key, chapters: r.after, source_declared: r.source_declared, before: r.before };
  },

  'chapter.delete'({ id, slug, numbers }) {
    const found = findEntry({ id, slug });
    if (!found) throw new Error(`no chapters.json entry for ${id || slug}`);
    const drop = new Set(numbers.map(Number));
    found.entry.chapters = (found.entry.chapters || []).filter((n) => !drop.has(Number(n)));
    for (const n of drop) {
      if (found.entry.pages) delete found.entry.pages[String(n)];
      if (found.entry.chapter_meta) delete found.entry.chapter_meta[String(n)];
    }
    touched.files.add('chapters.json');
    syncLibraryCounts(found.key);
    note(`${found.key}: removed ${[...drop].join(', ')}`);
    return { key: found.key, removed: [...drop] };
  },

  'chapter.unavailable'({ id, slug, numbers, available }) {
    const found = findEntry({ id, slug });
    if (!found) throw new Error(`no chapters.json entry for ${id || slug}`);
    const list = new Set((found.entry.unavailable || []).map(Number));
    for (const n of numbers.map(Number)) {
      if (available) list.delete(n);
      else list.add(n);
    }
    found.entry.unavailable = [...list].sort((a, b) => a - b);
    touched.files.add('chapters.json');
    note(`${found.key}: unavailable = ${found.entry.unavailable.join(', ') || '(none)'}`);
    return { key: found.key, unavailable: found.entry.unavailable };
  },

  async 'chapter.pages'({ id, slug, key, number, pages }) {
    // `key` names the chapters.json entry itself: a work whose read_source.slug points at
    // another source still keeps its chapter list under its own entry.
    const found = key && chapters[String(key)] ? { key: String(key), entry: chapters[String(key)] } : findEntry({ id, slug });
    if (!found) throw new Error(`no chapters.json entry for ${id || slug}`);
    if (!Array.isArray(pages) || pages.length < 1) throw new Error('pages must hold at least one url');
    const verdict = await verifyPages(pages);
    pageChecks.push({ key: found.key, number: Number(number), checked: verdict.checked, dead: verdict.dead.length, at: now() });
    if (verdict.dead.length) {
      throw new Error(`pages failed the 200 check: ${verdict.dead.length}/${verdict.checked} dead — ${describeDead(verdict.dead)}`);
    }
    found.entry.pages = { ...(found.entry.pages || {}), [String(number)]: pages };
    found.entry.chapter_meta = { ...(found.entry.chapter_meta || {}), [String(number)]: { source: 'manual', pages: pages.length, at: now() } };
    found.entry.chapters = [...new Set([...(found.entry.chapters || []).map(Number), Number(number)])].sort((a, b) => a - b);
    touched.files.add('chapters.json');
    syncLibraryCounts(found.key);
    note(`${found.key}: chapter ${number} -> ${pages.length} pages (manual)`);
    return { key: found.key, number, pages: pages.length };
  },


  /**
   * chapter.declare — set a work's declared list to a contiguous 1..k.
   *
   * Kira's rule, 2026-12-26: a work's chapters run from 1 to the last one, in order, with
   * no gaps and no jumps. A list with a hole in it is refused here rather than shown on
   * the page. The pages of a chapter above the hole stay in the file, so the day the hole
   * is filled one run declares them; nothing is thrown away to satisfy the rule.
   */
  'chapter.declare'({ id, key, slug, upto, numbers }) {
    const found = findEntry({ id, key, slug });
    if (!found) throw new Error(`no chapters.json entry for ${id || key || slug || '(none)'}`);
    const entry = found.entry;
    const list = Array.isArray(numbers) && numbers.length
      ? [...new Set(numbers.map(Number))].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
      : Array.from({ length: Math.max(0, Number(upto) || 0) }, (_, i) => i + 1);
    if (!list.length) throw new Error('pass numbers or upto');
    const last = list[list.length - 1];
    if (list.length !== last) {
      const missing = [];
      for (let n = 1; n <= last; n += 1) if (!list.includes(n)) missing.push(n);
      throw new Error(`the list has a hole at ${missing.slice(0, 8).join(', ')} — a work declares 1..k, never a range with a gap`);
    }
    const before = (entry.chapters || []).length;
    const served = new Set(servedOf(entry));
    const notServed = list.filter((n) => !served.has(n));
    entry.chapters = list;
    touched.files.add('chapters.json');
    syncLibraryCounts(found.key);
    note(`chapter.declare ${found.key}: 1..${last} (was ${before})${notServed.length ? `, ${notServed.length} without pages yet` : ''}`);
    return { key: found.key, before, after: list.length, last, heldAbove: Math.max(0, (entry.source_declared || 0) - last), withoutPages: notServed.slice(0, 20) };
  },

  /**
   * pending.apply — apply every patch dropped into admin/batches/pending-*.json, in name
   * order, in one run.
   *
   * The harvest now produces patches faster than a run can be written by hand: each one is
   * 100-120KB, so it travels as a file, and a run per file left the queue growing. Files
   * named pending-… are the queue; this opens the door once and lets them all through.
   */
  async 'pending.apply'({ prefix, limit, files }) {
    const dir = join(ROOT, 'admin/batches');
    const pre = String(prefix || 'pending-');
    const listed = Array.isArray(files) ? files.map((f) => String(f).replace(/^admin\/batches\//, '')) : null;
    const names = listed
      ? listed.filter((n) => /^[A-Za-z0-9._-]+\.json$/.test(n))
      : existsSync(dir)
        ? readdirSync(dir).filter((n) => n.startsWith(pre) && n.endsWith('.json')).sort()
        : [];
    const cap = Math.max(1, Number(limit) || 20);
    const picked = names.slice(0, cap);
    if (!picked.length) return { files: 0, applied: 0, skipped: 0, results: [] };
    const results = [];
    let applied = 0;
    let skipped = 0;
    for (const name of picked) {
      const loaded = readJson(`admin/batches/${name}`, null);
      const commands = Array.isArray(loaded) ? loaded : loaded?.commands;
      if (!Array.isArray(commands) || !commands.length) {
        results.push({ file: name, error: 'no commands' });
        continue;
      }
      const result = await COMMANDS['batch']({ commands });
      applied += result.applied;
      skipped += result.skippedCount;
      results.push({ file: name, applied: result.applied, skipped: result.skippedCount, skippedDetail: result.skipped.slice(0, 6) });
    }
    note(`pending.apply: ${picked.length} file(s), ${applied} applied, ${skipped} skipped, ${names.length - picked.length} left for the next run`);
    return { files: picked.length, applied, skipped, remaining: names.length - picked.length, results };
  },

  /**
   * count.reconcile — every row counts what we serve, and keeps the source's number beside it.
   *
   * The rows carried the source's claim while chapters.json carried what we can open: 15,386
   * against 4,774, with 91 works promising more than twenty chapters they do not serve. The
   * app reads the rows, so the promise was on the page. This is the one pass that makes the
   * row agree with the served list, and it keeps the old number in source_declared so the
   * page can still say «متاح من أصل Y».
   */
  'count.reconcile'({ sections, dryRun }) {
    const targets = Array.isArray(sections) && sections.length ? sections : SECTIONS;
    const report = { changed: 0, sections: {}, before: 0, after: 0 };
    for (const section of targets) {
      const rows = library[section];
      if (!Array.isArray(rows)) continue;
      let changed = 0;
      library[section] = rows.map((row) => {
        if (!row || !row.id) return row;
        const slug = String(row.read_source?.slug || '');
        const entry = slug ? chapters[slug] : null;
        let served = null;
        if (entry) served = (entry.chapters || []).length;
        else {
          // a text work keeps its chapters in novels/<id>/index.json, not in chapters.json
          try {
            served = (JSON.parse(readFileSync(join(ROOT, 'novels', String(row.id), 'index.json'), 'utf8')).chapters || []).length;
          } catch {
            served = null;
          }
        }
        // A row with a count and no entry at all is the 324: the page promises chapters
        // nobody can open. For an image work the honest count is zero, and the source's
        // number moves to source_declared. Text and anime rows are left alone.
        if (served === null) {
          const imageSection = ['korean_manhwa', 'chinese_manhua', 'comics'].includes(section);
          if (!imageSection) return row;
          served = 0;
        }
        const before = Number(row.chapters) || 0;
        const sourceDeclared = Math.max(Number(row.source_declared) || 0, before, Number(entry?.source_declared) || 0, served);
        if (before === served && Number(row.source_declared) === sourceDeclared) return row;
        changed += 1;
        report.before += before;
        report.after += served;
        return { ...row, chapters: served, source_declared: sourceDeclared };
      });
      if (changed) touched.files.add(`library/${section}.json`);
      report.sections[section] = changed;
      report.changed += changed;
    }
    note(`count.reconcile: ${report.changed} row(s) now count what we serve (${report.before} -> ${report.after} across the changed rows)`);
    return { ...report, dryRun: Boolean(dryRun) };
  },

  /** A batch too big for the ~65KB command input: read admin/batches/<name>.json ({commands:[...]}). */
  async 'batch.file'({ file }) {
    const name = String(file || '').trim();
    if (!/^admin\/batches\/[A-Za-z0-9._-]+\.json$/.test(name)) throw new Error('file must be admin/batches/<name>.json');
    const loaded = readJson(name, null);
    if (!loaded) throw new Error(`cannot read ${name}`);
    const commands = Array.isArray(loaded) ? loaded : loaded.commands;
    if (!Array.isArray(commands) || !commands.length) throw new Error(`${name} holds no commands`);
    return await COMMANDS['batch']({ commands });
  },

  /**
   * Several commands in one run, applied in order. A bad item is skipped and reported
   * instead of killing the whole batch: one malformed chapter must not cost the other 900.
   */
  async 'batch'({ commands }) {
    if (!Array.isArray(commands) || !commands.length) throw new Error('commands must be a non-empty array');
    const results = [];
    const skipped = [];
    for (const [i, item] of commands.entries()) {
      const handler = COMMANDS[String(item?.command || '')];
      if (!handler) { skipped.push({ index: i, command: item?.command || '(none)', reason: 'unknown command' }); continue; }
      if (item.command === 'batch') { skipped.push({ index: i, command: 'batch', reason: 'nested batch' }); continue; }
      try {
        // novel.zip and novel.import are async: awaiting them is what makes their file
        // writes happen before the command's own write phase
        results.push({ index: i, command: item.command, result: await handler(item.payload || {}) });
      } catch (error) {
        skipped.push({ index: i, command: item.command, id: item?.payload?.id || item?.payload?.key || null, reason: error.message });
      }
    }
    note(`batch: ${results.length} applied, ${skipped.length} skipped`);
    return { applied: results.length, skippedCount: skipped.length, skipped: skipped.slice(0, 60), results };
  },


  /**
   * Apply a patch file that travelled with the repo instead of inside the command.
   * The workflow input caps a command at ~65KB, so a 900-work description batch cannot
   * ride in the command: it is committed as admin/batches/<name>.json and read here.
   * Each entry is {id, section?, after:{field:value}}; a field is only written when it is
   * still empty unless overwrite:true. One bad id never stops the batch.
   */
  'patch.batch'(payload) {
    const file = String((payload && payload.file) || '').trim();
    if (!/^admin\/batches\/[A-Za-z0-9._-]+\.json$/.test(file)) throw new Error('file must be admin/batches/<name>.json');
    const batch = readJson(file, null);
    if (!batch) throw new Error(`cannot read ${file}`);
    const updates = Array.isArray(batch) ? batch : batch.updates;
    if (!Array.isArray(updates) || !updates.length) throw new Error(`${file} holds no updates`);
    const overwrite = payload && payload.overwrite === true;
    // Off by default: a complete Arabic description is never replaced by a patch unless the
    // caller says so explicitly, because most incoming text is a cut-off source blurb.
    const forceDescription = payload && payload.force_description === true;
    const applied = [];
    const skipped = [];
    const failed = [];
    for (const item of updates) {
      // an item with {key, chapters} updates a chapters.json entry's number list and the
      // library row's count; pages are left exactly as they are
      const entryKey = String(item?.key || '').trim();
      if (entryKey && Array.isArray(item?.chapters)) {
        const entry = chapters[entryKey];
        if (!entry) { failed.push({ id: entryKey, reason: 'no-chapters-entry' }); continue; }
        // A {key, chapters} row carries the source's chapter numbers: they become the
        // source count, and the declared list stays what we can serve.
        const r = applyDeclaredRule(entry, item.chapters);
        touched.files.add('chapters.json');
        syncLibraryCounts(entryKey);
        applied.push(`${entryKey}:${r.after}/${r.source_declared}`);
        continue;
      }
      const id = String(item?.id || '').trim();
      const fields = item?.after && typeof item.after === 'object' ? item.after : item?.fields;
      if (!id || !fields) { failed.push({ id: id || '(none)', reason: 'missing id or fields' }); continue; }
      // the batch's own section label can be stale: fall back to a search across sections
      const found = findWork(id, item.section) || (item.section ? findWork(id) : null);
      if (!found) { failed.push({ id, reason: 'not-found' }); continue; }
      const changes = {};
      for (const [key, value] of Object.entries(fields)) {
        const current = found.work[key];
        const empty = current === undefined || current === null || String(current).trim() === '';
        if (!overwrite && !empty) continue;
        if (key === 'description_arabic' && !forceDescription) {
          // A batch never swaps a full Arabic description for a cut-off source blurb.
          const kept = keepArabicDescription(current, value);
          if (kept === (String(current ?? '').trim() || null)) continue;
          changes[key] = kept;
          continue;
        }
        changes[key] = value;
      }
      if (!Object.keys(changes).length) { skipped.push(id); continue; }
      try {
        // write the row this batch resolved, not whatever work.update finds by id alone:
        // the same id can exist in two sections (anime + manhwa) and the second would be missed
        const rejected = Object.keys(changes).filter((k) => !PATCH_FIELDS.includes(k));
        if (rejected.length) { failed.push({ id, reason: `fields not allowed: ${rejected.join(', ')}` }); continue; }
        found.rows[found.index] = { ...found.work, ...changes };
        touched.files.add(`library/${found.section}.json`);
        note(`patched ${id} (${found.section}): ${Object.keys(changes).join(', ')}`);
        applied.push(id);
      } catch (error) {
        failed.push({ id, reason: error.message });
      }
    }
    note(`patch.batch ${file}: ${applied.length} applied, ${skipped.length} already filled, ${failed.length} failed`);
    return { file, applied: applied.length, skipped: skipped.length, failedCount: failed.length, failed: failed.slice(0, 40) };
  },

  /** Flatten every record that still carries a {set:{...}} wrapper. */
  'set.fix'() {
    const fixed = [];
    for (const section of Object.keys(library)) {
      let count = 0;
      library[section] = library[section].map((record) => {
        if (!isWrapped(record)) return record;
        count += 1;
        const flat = unwrapRecord(record);
        delete flat.set;
        return flat;
      });
      if (count) {
        touched.files.add(`library/${section}.json`);
        fixed.push({ section, count });
      }
    }
    const total = fixed.reduce((n, f) => n + f.count, 0);
    note(`set.fix: flattened ${total} records ${JSON.stringify(fixed)}`);
    return { total, bySection: fixed };
  },

  /** Read-only check: how many records still carry a wrapper, or any known field as an object. */
  validate() {
    const problems = [];
    let wrapped = 0;
    for (const [section, rows] of Object.entries(library)) {
      for (const record of rows) {
        if (isWrapped(record)) {
          wrapped += 1;
          problems.push({ id: record.id, section, problem: 'set-wrapper' });
          continue;
        }
        for (const field of ['title_arabic', 'title_english', 'title_original', 'description_arabic', 'cover_url', 'status', 'language']) {
          if (record[field] && typeof record[field] === 'object') problems.push({ id: record.id, section, problem: `object-in-${field}` });
        }
      }
    }
    // credential scan over everything we own
    const scanTargets = ['chapters.json', 'library/index.json', 'admin/import-log.json', 'admin/merge-log.json', 'admin/quality.json', 'admin/duplicates.json'];
    for (const section of Object.keys(library)) scanTargets.push(`library/${section}.json`);
    let secrets = 0;
    for (const target of scanTargets) {
      let text = '';
      try {
        text = readFileSync(join(ROOT, target), 'utf8');
      } catch {
        continue;
      }
      for (const marker of SECRET_MARKERS) {
        if (marker.test(text)) {
          secrets += 1;
          problems.push({ file: target, problem: 'credential-like-value' });
        }
      }
    }
    note(`validate: ${wrapped} wrapped records, ${problems.length} problems, ${secrets} files with credentials`);
    return { wrapped, secrets, problems: problems.slice(0, 100), problemCount: problems.length };
  },


  /**
   * Write one novel chapter as a repo file: novels/<work>/<chapter>.json plus the
   * work's index.json. Text never goes to D1 — git holds it and Pages serves it.
   */
  'novel.write'(payload) {
    return writeNovelFile(payload);
  },

  'novel.import': (payload) => novelImport(payload),
  'novel.az': (payload) => novelAzImport(payload),
  'novel.rt': (payload) => novelRtImport(payload),

  'source.probe': (payload) => sourceProbe(payload),

  'covers.set': (payload) => coversSet(payload),

  'novel.zip': (payload) => novelZip(payload),
  'novel.replace': async (payload) => (await import('./novel-replace.mjs')).novelReplace(payload, { pendingNovelFiles, touched, note, ROOT }),


  /**
   * Paste a link, get a work.
   *
   * The panel posts one URL and reads the answer back from admin/source-add-log.json,
   * because the worker only ever returns 202 (the run has not happened yet). Everything
   * that could make a blank card is checked here, before a single file is staged:
   * the source must list chapters, and the cover must be a real image of usable size.
   * A host we do not support is not a failure, it is a row in source-requests.json.
   */
  async 'source.add'(payload) {
    const rawUrl = String((payload && payload.url) || '').trim();
    const log = readJson('admin/source-add-log.json', { entries: [] });
    if (!Array.isArray(log.entries)) log.entries = [];
    const stamp = () => now();
    const entryId = `add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const finish = (fields) => {
      const record = { id: entryId, at: stamp(), url: rawUrl, ...fields };
      log.entries = [record, ...log.entries].slice(0, 200);
      sourceLogWrite = log;
      touched.files.add('admin/source-add-log.json');
      return record;
    };

    if (!/^https?:\/\//i.test(rawUrl)) {
      return finish({ ok: false, reason: 'الرابط غير صالح: يجب أن يبدأ بـ http أو https', reason_code: 'bad-url' });
    }

    const info = sourceFromUrl(rawUrl);
    if (!info || info.known === false) {
      const requests = readJson('admin/source-requests.json', { requests: [] });
      if (!Array.isArray(requests.requests)) requests.requests = [];
      const host = (info && info.host) || new URL(rawUrl).host;
      const already = requests.requests.find((r) => r.url === rawUrl && r.status === 'pending');
      if (!already) {
        requests.requests = [
          { id: `req-${Date.now().toString(36)}`, at: stamp(), url: rawUrl, host, status: 'pending', note: '' },
          ...requests.requests,
        ].slice(0, 500);
      }
      sourceRequestsWrite = requests;
      touched.files.add('admin/source-requests.json');
      return finish({
        ok: false,
        host,
        reason: `المضيف ${host} غير مدعوم بعد. سُجّل الطلب في قائمة المصادر المطلوبة.`,
        reason_code: 'unsupported-host',
      });
    }
    if (!info.slug) {
      return finish({ ok: false, host: info.host, source: info.key, reason: info.pathError || 'الرابط لا يشير إلى عمل', reason_code: 'no-work-in-url' });
    }

    const series = seriesFor(info.key);
    if (!series) {
      return finish({ ok: false, host: info.host, source: info.key, reason: `لا يوجد محوّل للمصدر ${info.key}`, reason_code: 'no-adapter' });
    }

    let work;
    try {
      work = await series(info.slug);
    } catch (error) {
      return finish({ ok: false, host: info.host, source: info.key, slug: info.slug, reason: `المصدر لم يعطِ عملاً بفصول: ${error.message}`, reason_code: 'source-no-work' });
    }
    const chapterNumbers = (work.chapters || []).map((c) => Number(c.number)).filter((n) => Number.isFinite(n) && n > 0);
    if (!chapterNumbers.length) {
      return finish({ ok: false, host: info.host, source: info.key, slug: info.slug, reason: 'المصدر لم يعلن أي فصل لهذا العمل', reason_code: 'no-chapters' });
    }

    // The cover is checked here, not trusted: a row without a working cover is a blank card.
    let coverCheck = { ok: false, why: 'missing', url: work.cover || '' };
    if (!work.cover) {
      coverCheck = { ok: false, why: 'المصدر لا يعطي رابط غلاف', url: '' };
    } else {
      try {
        const res = await fetch(work.cover, { headers: { 'user-agent': 'KiraWatchtower/1.0', accept: 'image/*' }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) coverCheck = { ok: false, why: `الغلاف غير قابل للوصول (HTTP ${res.status})`, url: work.cover };
        else {
          const type = String(res.headers.get('content-type') || '');
          const buf = Buffer.from(await res.arrayBuffer());
          const size = imageSize(buf);
          if (!type.startsWith('image/') || !size) coverCheck = { ok: false, why: `الرابط لا يعطي صورة (${type || 'بلا نوع'})`, url: work.cover };
          else if (size.width < 200 || size.height < 300) coverCheck = { ok: false, why: `الغلاف صغير جداً للبطاقة (${size.width}×${size.height})`, url: work.cover };
          else coverCheck = { ok: true, width: size.width, height: size.height, url: work.cover, bytes: buf.length };
        }
      } catch (error) {
        coverCheck = { ok: false, why: `تعذّر تحميل الغلاف: ${error.message}`, url: work.cover };
      }
    }
    if (!coverCheck.ok) {
      return finish({ ok: false, host: info.host, source: info.key, slug: info.slug, title: work.title, chapters: chapterNumbers.length, reason: `لم يُضف: ${coverCheck.why}`, reason_code: 'cover-failed', cover: coverCheck });
    }

    // Already in the catalogue? Say so instead of adding a second row.
    const existing = findWork(info.slug) || findWork(info.slug, '') || null;
    const bySource = (() => {
      for (const section of SECTIONS) {
        const row = (library[section] || []).find((r) => r && String(r.read_source?.slug || '') === info.slug && String(r.read_source?.kind || '') === info.key);
        if (row) return { section, row };
      }
      return null;
    })();
    if (existing || bySource) {
      const row = bySource ? bySource.row : existing;
      return finish({ ok: true, already: true, host: info.host, source: info.key, slug: info.slug, work_id: row.id, title: row.title_arabic || row.title_english || row.id, chapters: chapterNumbers.length, reason: 'العمل موجود في الكتالوج بالفعل' });
    }

    const slugify = (text) => String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/[\u0600-\u06FF]+/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    let id = slugify(work.titleLatin || work.titleEnglish || work.title || '');
    if (!id || id.length < 3) id = `${info.key}-${info.slug}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    let candidate = id;
    for (let n = 2; findWork(candidate) && n < 50; n += 1) candidate = `${id}-${n}`;
    id = candidate;

    const arabicTitle = /[\u0600-\u06FF]/.test(String(work.title || '')) ? String(work.title).trim() : '';
    const row = {
      section: work.section || 'korean_manhwa',
      id,
      title_original: work.titleLatin || work.title || id,
      title_english: work.titleLatin || work.title || id,
      title_arabic: arabicTitle || work.titleLatin || work.title || id,
      description_arabic: '',
      author: [],
      artist: [],
      genres: [],
      country: '',
      year: (work.meta && work.meta.year) || null,
      status: (work.meta && work.meta.status) || 'ongoing',
      chapters: chapterNumbers.length,
      volumes: null,
      rating: null,
      rating_source: null,
      rating_count: null,
      language: 'ar',
      source_url: rawUrl,
      kind: 'manga',
      read_source: { kind: info.key, slug: info.slug },
      source_label: info.label || info.host,
      cover_url: coverCheck.url,
    };
    COMMANDS['work.add']({ section: row.section, work: row });
    COMMANDS['entry.ensure']({
      key: info.slug,
      entry: {
        title: arabicTitle || work.titleLatin || work.title || id,
        source: info.key,
        slug: info.slug,
        kind: 'manhwa',
        chapters: chapterNumbers,
      },
    });
    COMMANDS['covers.set']({ id, cover_url: coverCheck.url });

    // Front of the harvest queue: the importer reads admin/import-state.json.
    const state = readJson('admin/import-state.json', { cursor: 0, failures: {} });
    state.priority = [...new Set([info.slug, ...(Array.isArray(state.priority) ? state.priority : [])])].slice(0, 50);
    state.updatedAt = now();
    writeJson('admin/import-state.json', state);
    touched.files.add('admin/import-state.json');

    return finish({
      ok: true,
      host: info.host,
      source: info.key,
      slug: info.slug,
      work_id: id,
      title: row.title_arabic,
      title_is_latin: !arabicTitle,
      chapters: chapterNumbers.length,
      cover: { width: coverCheck.width, height: coverCheck.height },
      reason: arabicTitle
        ? `أُضيف: ${row.title_arabic}`
        : `أُضيف بالاسم اللاتيني «${row.title_arabic}»: المصدر لا يعطي عنواناً عربياً، ويحتاج تسمية`,
      reason_code: arabicTitle ? 'added' : 'added-no-arabic-title',
    });
  },

  /**
   * chapter.reconcile — declared equals served.
   *
   * Payload: {all:true} for the whole catalogue, or {id|slug|key} for one work.
   * Every entry keeps the number its source claims in `source_declared`, so nothing is
   * forgotten and the page can show «من أصل Y». Run it with no --write for a dry run.
   */
  'chapter.reconcile'({ all, id, slug, key, exclude }) {
    // An explicit exclusion list wins over "the pages are in the file": a page URL that
    // 404s is not a served chapter, whoever says otherwise. [{key, numbers:[...]}]
    const excluded = new Map();
    if (Array.isArray(exclude)) {
      for (const item of exclude) {
        const target = String(item?.key || item?.slug || item?.id || '').trim();
        const numbers = (item?.numbers || []).map(Number).filter((n) => Number.isFinite(n));
        if (target && numbers.length) excluded.set(target, new Set(numbers));
      }
    }
    const targets = [];
    if (all) targets.push(...Object.keys(chapters));
    else {
      const found = findEntry({ id, slug });
      const target = String(key || found?.key || '').trim();
      if (!target || !chapters[target]) throw new Error(`no chapters.json entry for ${key || id || slug}`);
      targets.push(target);
    }
    const items = [];
    let advertisedBefore = 0;
    let declaredAfter = 0;
    let moreThanServed = 0;
    let clearedUnavailable = 0;
    const excludedApplied = [];
    for (const target of targets) {
      const entry = chapters[target];
      const drop = excluded.get(target);
      if (drop) {
        entry.pages = entry.pages || {};
        for (const number of drop) {
          delete entry.pages[String(number)];
          if (entry.chapter_meta) delete entry.chapter_meta[String(number)];
        }
        entry.pending_pages = [...new Set([...(entry.pending_pages || []).map(Number), ...drop])].sort((a, b) => a - b);
        excludedApplied.push({ key: target, numbers: [...drop].sort((a, b) => a - b) });
      }
      const hadUnavailable = Array.isArray(entry.unavailable) && entry.unavailable.length ? entry.unavailable.length : 0;
      const r = applyDeclaredRule(entry, []);
      advertisedBefore += r.before;
      declaredAfter += r.after;
      clearedUnavailable += hadUnavailable;
      if (r.before > r.after) moreThanServed += 1;
      if (r.before !== r.after || hadUnavailable) items.push({ key: target, before: r.before, after: r.after, source_declared: r.source_declared, unavailable_cleared: hadUnavailable });
      touched.files.add('chapters.json');
      syncLibraryCounts(target);
    }
    const report = {
      at: now(),
      works: targets.length,
      works_declaring_more_than_served: moreThanServed,
      advertised_before: advertisedBefore,
      declared_after: declaredAfter,
      chapters_withheld: Math.max(0, advertisedBefore - declaredAfter),
      unavailable_rows_cleared: clearedUnavailable,
      excluded: excludedApplied,
      items: items.slice(0, 2000),
    };
    declaredReportWrite = report;
    touched.files.add('admin/declared-report.json');
    note(`chapter.reconcile: ${targets.length} works, declared ${advertisedBefore} -> ${declaredAfter}, ${moreThanServed} were declaring more than they serve`);
    return {
      works: targets.length,
      works_declaring_more_than_served: moreThanServed,
      advertised_before: advertisedBefore,
      declared_after: declaredAfter,
      chapters_withheld: report.chapters_withheld,
      unavailable_rows_cleared: clearedUnavailable,
      excluded: excludedApplied,
      changed: items.length,
    };
  },

  /** pages.verify — the same check the gate runs, without writing anything. */
  async 'pages.verify'({ urls, id, slug, key, numbers }) {
    let list = Array.isArray(urls) ? urls.map(String) : [];
    if (!list.length) {
      const target = String(key || '').trim() || findEntry({ id, slug })?.key;
      const entry = target ? chapters[target] : null;
      if (!entry) throw new Error('pass urls, or a work that has chapters.json pages');
      const wanted = Array.isArray(numbers) && numbers.length ? numbers.map(Number) : Object.keys(entry.pages || {}).map(Number);
      for (const number of wanted) list.push(...((entry.pages || {})[String(number)] || []));
    }
    const verdict = await verifyPages(list);
    return { checked: verdict.checked, ok: verdict.ok, dead: verdict.dead.map((d) => ({ url: d.url, status: d.status, why: d.why, type: d.type })) };
  },

  /** pages.repair — a dead page whose twin extension is alive is rewritten, not dropped. */
  async 'pages.repair'({ id, slug, key, numbers, limit, all }) {
    // all:true walks the catalogue a slice at a time (limit = chapters per run), so the
    // first sweep can be finished across several runs instead of one long one.
    if (all) {
      const slice = Number(limit) || 200;
      const keys = Object.keys(chapters).filter((k) => Object.keys(chapters[k].pages || {}).length);
      const totals = { works: 0, chapters_checked: 0, repaired: 0, dropped: 0, works_touched: [] };
      for (const target of keys) {
        if (totals.chapters_checked >= slice) break;
        const entry = chapters[target];
        const wanted = Object.keys(entry.pages || {}).map(Number).sort((a, b) => a - b);
        const room = slice - totals.chapters_checked;
        const one = await COMMANDS['pages.repair']({ key: target, numbers: wanted.slice(0, room) });
        totals.chapters_checked += one.checked_chapters || 0;
        totals.repaired += one.repaired.length;
        totals.dropped += one.dropped.length;
        totals.works += 1;
        if (one.repaired.length || one.dropped.length) totals.works_touched.push({ key: target, repaired: one.repaired.length, dropped: one.dropped.length });
      }
      return totals;
    }
    const target = String(key || '').trim() || findEntry({ id, slug })?.key;
    const entry = target ? chapters[target] : null;
    if (!entry) throw new Error(`no chapters.json entry for ${key || id || slug}`);
    const wanted = Array.isArray(numbers) && numbers.length ? numbers.map(Number) : Object.keys(entry.pages || {}).map(Number);
    const max = Number(limit) || wanted.length;
    const repaired = [];
    const dropped = [];
    const stillDead = [];
    let seen = 0;
    let checkedChapters = 0;
    for (const number of wanted.sort((a, b) => a - b)) {
      if (seen >= max) break;
      const pages = (entry.pages || {})[String(number)] || [];
      if (!pages.length) continue;
      const verdict = await verifyPages(pages);
      checkedChapters += 1;
      if (!verdict.dead.length) continue;
      seen += 1;
      const next = [...pages];
      let fixed = 0;
      for (const dead of verdict.dead) {
        const twin = await twinOf(dead.url);
        if (twin) {
          const at = next.indexOf(dead.url);
          if (at !== -1) { next[at] = twin; fixed += 1; }
        }
      }
      if (fixed) {
        entry.pages[String(number)] = next;
        repaired.push({ number: Number(number), fixed, dead: verdict.dead.length });
      } else {
        // Not hidden: the chapter stays visible as «قيد التجهيز» with the reason, and only
        // leaves the served count until its pages exist.
        stillDead.push({ number: Number(number), dead: verdict.dead.length, sample: describeDead(verdict.dead) });
        delete entry.pages[String(number)];
        entry.pending_pages = [...new Set([...(entry.pending_pages || []).map(Number), Number(number)])].sort((a, b) => a - b);
        entry.chapter_meta = {
          ...(entry.chapter_meta || {}),
          [String(number)]: { availability: 'pages-pending', reason: describeDead(verdict.dead).slice(0, 200), at: now() },
        };
        dropped.push(Number(number));
      }
      if (fixed && verdict.dead.length - fixed > 0) {
        const again = await verifyPages(next);
        if (again.dead.length) {
          delete entry.pages[String(number)];
          entry.pending_pages = [...new Set([...(entry.pending_pages || []).map(Number), Number(number)])].sort((a, b) => a - b);
          dropped.push(Number(number));
          repaired.pop();
        }
      }
    }
    applyDeclaredRule(entry, []);
    touched.files.add('chapters.json');
    syncLibraryCounts(target);
    note(`pages.repair ${target}: ${repaired.length} repaired, ${dropped.length} dropped, ${stillDead.length} unrecoverable`);
    return { key: target, repaired, dropped, still_dead: stillDead.slice(0, 20), checked_chapters: checkedChapters, declared: (entry.chapters || []).length, source_declared: entry.source_declared };
  },

  /**
   * novel.index — rebuild novels/<id>/index.json from the chapter files on disk.
   *
   * The text is already in the repository; only the index lines are missing, so eleven
   * novels open one chapter out of thirteen while the rest sit on disk. Nothing needs to
   * travel through a dispatch: read the files, count them, write the index.
   */
  'novel.index'({ id, dir, ids, all }) {
    let targets = Array.isArray(ids) && ids.length ? ids.map(String) : [String(id || dir || '').trim()].filter(Boolean);
    if (!targets.length && all) {
      const root = join(ROOT, 'novels');
      targets = existsSync(root) ? readdirSync(root).filter((n) => existsSync(join(root, n)) && !n.includes('.')) : [];
    }
    if (!targets.length) throw new Error('pass id, dir or ids');
    const report = [];
    for (const raw of targets) {
      const work = String(raw).replace(/^novels\//, '').replace(/\/+$/, '');
      const folder = join(ROOT, 'novels', work);
      if (!existsSync(folder)) { report.push({ id: work, error: 'no-folder' }); continue; }
      const names = readdirSync(folder).filter((n) => /^\d+(\.\d+)?\.json$/.test(n));
      if (!names.length) { report.push({ id: work, error: 'no-chapter-files' }); continue; }
      const previous = (() => {
        try { return JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')); } catch { return null; }
      })();
      const rows = [];
      for (const name of names) {
        const number = Number(name.replace(/\.json$/, ''));
        let body;
        try { body = JSON.parse(readFileSync(join(folder, name), 'utf8')); } catch { continue; }
        const paras = Array.isArray(body.paras) ? body.paras : [];
        rows.push({ n: number, title: body.title || `${work} — ${number}`, paras: paras.length, chars: paras.join('').length });
      }
      rows.sort((a, b) => a.n - b.n);
      const title = (previous && previous.title) || (() => {
        for (const section of SECTIONS) {
          const row = (library[section] || []).find((r) => r && String(r.id) === work);
          if (row) return row.title_arabic || row.title_english || work;
        }
        return work;
      })();
      const index = { title, chapters: rows };
      pendingNovelFiles.set(`novels/${work}/index.json`, JSON.stringify(index));
      touched.files.add(`novels/${work}/index.json`);
      note(`novel.index ${work}: ${rows.length} chapters indexed (was ${(previous?.chapters || []).length})`);
      report.push({ id: work, before: (previous?.chapters || []).length, after: rows.length, chars: rows.reduce((sum, r) => sum + r.chars, 0) });
    }
    return { rebuilt: report.filter((r) => !r.error).length, failed: report.filter((r) => r.error).length, items: report };
  },

  /**
   * novel.declared — a novel row declares only the chapters it can actually serve.
   *
   * 256 web and light novel rows claimed 62,490 chapters and held no text: the card said
   * 52,707 chapters and opened none. The row's count becomes the number of chapters in
   * novels/<id>/index.json, and the number the source claimed is kept in source_declared
   * so the page can still say «متاح من أصل Y».
   */
  'novel.declared'({ sections, all }) {
    const targets = Array.isArray(sections) && sections.length ? sections : ['web_novels', 'light_novels', 'novels', 'books'];
    const report = [];
    for (const section of targets) {
      const rows = library[section] || [];
      let changed = 0;
      library[section] = rows.map((row) => {
        if (!row || !row.id) return row;
        const kind = String(row.read_source?.kind || '');
        const isNovel = kind === 'novel' || kind === 'md' || String(row.kind || '') === 'book' || section === 'web_novels' || section === 'light_novels';
        if (!isNovel) return row;
        const folder = join(ROOT, 'novels', String(row.id));
        let served = 0;
        try {
          // a text this same run just imported is still in memory, not on disk yet
          const cached = pendingNovelFiles.get(`novels/${row.id}/index.json`);
          const index = JSON.parse(cached ?? readFileSync(join(folder, 'index.json'), 'utf8'));
          served = (index.chapters || []).length;
        } catch {
          served = 0;
        }
        const before = Number(row.chapters) || 0;
        const sourceDeclared = Math.max(Number(row.source_declared) || 0, before, served);
        if (before === served && Number(row.source_declared) === sourceDeclared) return row;
        changed += 1;
        return { ...row, chapters: served, source_declared: sourceDeclared };
      });
      if (changed) touched.files.add(`library/${section}.json`);
      report.push({ section, changed });
    }
    note(`novel.declared: ${report.map((r) => `${r.section}=${r.changed}`).join(' ')}`);
    return { sections: report, changed: report.reduce((n, r) => n + r.changed, 0) };
  },

  'quality.report'() {
    return qualityReport();
  },

  export() {
    const payload = {
      app: 'kira-universe',
      exportedAt: now(),
      library: Object.fromEntries(SECTIONS.filter((s) => library[s]).map((s) => [s, library[s]])),
      chapters,
    };
    touched.files.add('admin/export.json');
    note(`export: ${Object.values(library).reduce((n, rows) => n + rows.length, 0)} works, ${Object.keys(chapters).length} chapter entries`);
    return { bytes: JSON.stringify(payload).length, path: 'admin/export.json' };
  },

  'import.apply'({ data, dryRun }) {
    if (!data || typeof data !== 'object') throw new Error('data is required');
    const report = { sections: {}, chapters: 0 };
    for (const [section, rows] of Object.entries(data.library || {})) {
      if (!SECTIONS.includes(section) || !Array.isArray(rows)) continue;
      rows = rows.map(unwrapRecord);
      const before = library[section]?.length || 0;
      // An imported row does not carry a source blurb over the Arabic description we hold.
      const held = new Map((library[section] || []).map((row) => [String(row.id), row.description_arabic]));
      rows = rows.map((row) => {
        const existing = held.get(String(row.id));
        if (existing === undefined) return row;
        return { ...row, description_arabic: keepArabicDescription(existing, row.description_arabic) };
      });
      library[section] = rows;
      report.sections[section] = { before, after: rows.length };
      touched.files.add(`library/${section}.json`);
    }
    if (data.chapters && typeof data.chapters === 'object') {
      const before = Object.keys(chapters).length;
      for (const [key, entry] of Object.entries(data.chapters)) {
        const existing = chapters[key];
        chapters[key] = existing ? { ...entry, chapters: mergeChapterList(existing.chapters, entry.chapters) } : entry;
      }
      report.chapters = { before, after: Object.keys(chapters).length };
      touched.files.add('chapters.json');
    }
    note(`import: ${JSON.stringify(report)}${dryRun ? ' (dry run)' : ''}`);
    return report;
  },
};

/* ------------------------------------------------------------- novel text */
// man9a serves a novel chapter as an <article> of <p> lines: text, no images. The
// reader serves novels from the repo (`novels/<work>/index.json` + `<n>.json`), so an
// import writes files and the reader never calls the source.
const NOVEL_JUNK = [/^ترجمة\s*:/, /^المصدر\s*:/, /^نهاية الفصل\s*[0-9.]*\s*$/, /^يتبع/, /^فريق الترجمة/, /^رابط الترجمة/];

const decodeEntities = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url, timeoutMs = 30000) {
  const response = await fetch(url, {
    headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; kira-universe-importer)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function novelParagraphs(html) {
  const article = html.match(/<article[^>]*>([\s\S]*?)<\/article>/);
  if (!article) return [];
  const paras = [];
  for (const match of article[1].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)) {
    const text = decodeEntities(match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!text || NOVEL_JUNK.some((re) => re.test(text))) continue;
    paras.push(text);
  }
  return paras;
}

function novelChapterTitle(html, number) {
  const heading = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  if (heading) {
    const text = decodeEntities(heading[1].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^رواية\s+/, '')
      .replace(/\s*مترجم(ة)?\s*للعربية\s*$/, '')
      .replace(/\s*مترجم(ة)?\s*$/, '');
    // "the return of the mount hua sect — الفصل 5": the work title is already on the
    // page, so keep the chapter part only.
    const tail = text.split(/\s+—\s+/).pop();
    if (tail && tail !== text) return tail;
    if (text) return text;
  }
  return `الفصل ${number}`;
}

/**
 * Write one novel chapter as a repo file: novels/<work>/<chapter>.json plus the
 * work's index.json. Text never goes to D1 — git holds it and Pages serves it.
 */
function writeNovelFile(payload) {
  const { work, chapter, title, paras, work_title } = payload || {};
  if (!work || !/^[a-z0-9-]+$/i.test(String(work))) throw new Error('work must be a simple slug');
  const number = Number(chapter);
  if (!Number.isFinite(number) || number <= 0) throw new Error('chapter must be a positive number');
  if (!Array.isArray(paras) || !paras.length) throw new Error('paras must be a non-empty array');
  if (paras.some((p) => typeof p !== 'string')) throw new Error('paras must hold strings only');

  const chapterBody = { title: String(title || `Chapter ${number}`), paras };
  const chapterText = JSON.stringify(chapterBody);
  if (chapterText.length > 200 * 1024) throw new Error(`chapter is ${Math.round(chapterText.length / 1024)}KB — the cap is 200KB`);

  let index = { title: '', chapters: [] };
  try {
    // the index this run has already built, then the one on disk: chapter files are only
    // written at the end of the run, so reading the disk alone would lose every chapter
    // but the last one and a work of thirty chapters would open one.
    const cached = pendingNovelFiles.get(`novels/${work}/index.json`);
    index = JSON.parse(cached ?? readFileSync(join(ROOT, `novels/${work}/index.json`), 'utf8'));
  } catch {
    /* first chapter of a new work */
  }
  const storedTitle = String(index.title || '');
  const givenWorkTitle = work_title ? String(work_title).trim() : '';
  if (givenWorkTitle && (!storedTitle || storedTitle === String(work))) index.title = givenWorkTitle;
  if (!index.title) index.title = String(work);
  const chars = paras.reduce((n, p) => n + p.length, 0);
  const rows = (index.chapters || []).filter((row) => Number(row.n) !== number);
  rows.push({ n: number, title: chapterBody.title, paras: paras.length, chars });
  index.chapters = rows.sort((a, b) => Number(a.n) - Number(b.n));

  const others = index.chapters.filter((row) => Number(row.n) !== number && Number(row.chars) > 0);
  if (others.length >= 3) {
    const average = others.reduce((sum, row) => sum + Number(row.chars), 0) / others.length;
    if (chars > average * 10) throw new Error(`chapter is ${chars} chars — more than ten times this work's average (${Math.round(average)})`);
  }
  const indexText = JSON.stringify(index);
  if (indexText.length > 200 * 1024) throw new Error(`index.json for ${work} would be ${Math.round(indexText.length / 1024)}KB — the cap is 200KB`);

  pendingNovelFiles.set(`novels/${work}/${number}.json`, chapterText);
  pendingNovelFiles.set(`novels/${work}/index.json`, indexText);
  touched.files.add(`novels/${work}/${number}.json`);
  touched.files.add(`novels/${work}/index.json`);
  note(`novel.write: ${work} chapter ${number} (${paras.length} paragraphs, ${chars} chars)`);
  return { work, chapter: number, paragraphs: paras.length, chars, chaptersInIndex: index.chapters.length };
}

/**
 * Import a novel's text from a source into novels/<work>/. Chapters are written one
 * at a time with a gap between fetches: the sources answer 502 when they are hit in
 * parallel. The run stops when its budget is spent and reports the next number, so a
 * long novel is imported over several runs instead of one that times out.
 */
async function novelImport(payload) {
  const { work, slug, numbers, from, to, work_title, budgetMinutes } = payload || {};
  if (!work || !/^[a-z0-9-]+$/i.test(String(work))) throw new Error('work must be a simple slug');
  const sourceSlug = String(slug || work);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sourceSlug)) throw new Error(`slug "${sourceSlug}" is not a source slug`);
  const base = String(payload.base || 'https://man9a.net').replace(/\/+$/, '');
  const gap = Math.max(1000, Number(payload.gap) || 3000);
  const budgetMs = Math.max(2, Number(budgetMinutes) || 25) * 60000;
  const startedAt = Date.now();

  let list = Array.isArray(numbers) ? numbers.map(Number).filter((n) => n > 0) : [];
  if (!list.length) {
    const first = Number(from) || 1;
    const last = Number(to) || first;
    if (last < first) throw new Error('to must be >= from');
    if (last - first > 900) throw new Error('ask for at most 900 chapters in one run');
    for (let n = first; n <= last; n += 1) list.push(n);
  }
  list = [...new Set(list)].sort((a, b) => a - b);

  const written = [];
  const failed = [];
  let stoppedAt = null;
  for (const number of list) {
    if (Date.now() - startedAt > budgetMs) {
      stoppedAt = number;
      break;
    }
    try {
      const html = await fetchText(`${base}/read/${sourceSlug}/${number}`);
      const paras = novelParagraphs(html);
      if (!paras.length) throw new Error('no-text');
      writeNovelFile({ work, chapter: number, title: novelChapterTitle(html, number), paras, work_title });
      written.push(number);
    } catch (error) {
      failed.push({ number, reason: error.message });
    }
    await sleep(gap);
  }
  note(`novel.import ${work}: ${written.length} written, ${failed.length} failed${stoppedAt ? `, stopped before ${stoppedAt}` : ''}`);
  return {
    work,
    sourceSlug,
    written: written.length,
    first: written[0] ?? null,
    last: written[written.length - 1] ?? null,
    failed: failed.slice(0, 12),
    nextFrom: stoppedAt ?? null,
  };
}

/**
 * azorafly serves a novel's prose in div.novel-reader-content, one <p> per paragraph.
 *
 * An image harvester finds no images on a page of prose and reads that as a locked
 * chapter. The text is in the plain HTML: five to twelve thousand Arabic characters a
 * chapter. What sits around the prose is the source's own furniture — the chapter
 * heading repeated, its Telegram group, its download nag — and none of it is the novel.
 */
const AZ_JUNK = [
  /^\|\|/,                                  // the chapter heading printed inside the reader
  /^\*\*/,                                  // "** التنزيل على ازورا مستمر"
  /^~~/,                                    // "~~ الفصول تنزل أسرع بجروب التلي"
  /^رابط\s/,                               // "رابط الجروب ↓"
  /^https?:\/\//i,                          // a bare link
  /t\.me\//i,
  /^المصدر\s*:/,
  /^ترجمة\s*:/,
  /^الفصل\s*[0-9٠-٩]*\s*$/,                  // the bare label, already the chapter's title
  /^[–\-—]?\s*ترجمة\s+\S+\s*$/,              // "–ترجمة إسراء", a translator's signature
  /الأنستا|انستا|إنستا/,                    // "حسابي في الأنستا لأي تساؤلات"
  /^حسابي في/,
  /^تابعوني/,
  /^للتواصل/,
  /تفاعلوا|شاركوا|لايك|كومنت|اشتركوا/,      // "❀تفاعلوا❀"
];

function azReaderParagraphs(html) {
  const text = String(html || '');
  const at = text.indexOf('novel-reader-content');
  if (at < 0) return [];
  const tail = text.slice(at);
  const stop = tail.indexOf('</section>');
  const block = stop > 0 ? tail.slice(0, stop) : tail.slice(0, 400000);
  const paras = [];
  for (const match of block.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)) {
    const body = decodeEntities(match[1].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (!body) continue;
    if (NOVEL_JUNK.some((re) => re.test(body)) || AZ_JUNK.some((re) => re.test(body))) continue;
    paras.push(body);
  }
  return paras;
}

/** The reader sometimes prints the chapter's own heading as its first paragraph. */
function dropRepeatedTitle(paras, title) {
  const clean = String(title || '').replace(/\s+/g, ' ').trim();
  if (!clean || !paras.length) return paras;
  const first = paras[0].replace(/\s+/g, ' ').trim();
  if (first === clean || first.replace(/^[–\-—\s]+/, '') === clean) return paras.slice(1);
  return paras;
}

/** "Klaus الفصل 1 – 1. سيف بيرج." is a heading with the work's name in front of the chapter's. */
function azChapterTitle(html, number) {
  const heading = String(html || '').match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  let text = heading ? decodeEntities(heading[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  const parts = text.split(/\s+[—–]\s+/);
  text = parts.length > 1 ? parts[parts.length - 1].trim() : text.replace(/^.*?الفصل\s*[0-9.]+\s*/, '').trim();
  return text || `الفصل ${number}`;
}

/**
 * novel.az — import a novel's text from azorafly into novels/<work>/.
 *
 * A work declares a contiguous run 1..k of chapters whose text is on disk, and nothing
 * above the first hole: a range with a gap in it is what Kira asked us never to show.
 * The source's own total is kept in source_declared, so the row can still say
 * «متاح من أصل Y». Several works can ride in one run; the run stops on its budget and
 * reports the number it stopped before.
 */
async function novelAzImport(payload) {
  const base = String(payload.base || 'https://azorafly.com').replace(/\/+$/, '');
  const gap = Math.max(600, Number(payload.gap) || 1200);
  const budgetMs = Math.max(2, Number(payload.budgetMinutes) || 22) * 60000;
  const startedAt = Date.now();

  const queue = Array.isArray(payload.works) && payload.works.length
    ? payload.works
    : [{ work: payload.work, slug: payload.slug, from: payload.from, to: payload.to, numbers: payload.numbers, work_title: payload.work_title, source_chapters: payload.source_chapters }];
  const results = [];
  let stopped = null;

  for (const [index, item] of queue.entries()) {
    const work = String(item.work || '');
    if (!/^[a-z0-9-]+$/i.test(work)) throw new Error(`work must be a simple slug: ${work || '(none)'}`);
    const sourceSlug = String(item.slug || work);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sourceSlug)) throw new Error(`slug "${sourceSlug}" is not a source slug`);
    if (Date.now() - startedAt > budgetMs) { stopped = { index, work }; break; }

    const workRow = findWork(work);
    const rowTitle = workRow?.work?.title_arabic || workRow?.work?.title_english || '';
    const workTitle = String(item.work_title || rowTitle || work);

    let list = Array.isArray(item.numbers) ? item.numbers.map(Number).filter((n) => n > 0) : [];
    if (!list.length) {
      const first = Number(item.from) || 1;
      const entry = findEntry({ id: work, slug: sourceSlug });
      const last = Number(item.to) || Number(item.source_chapters) || Number(entry?.entry?.source_declared) || Number(workRow?.work?.source_declared) || first;
      if (last < first) throw new Error(`to must be >= from for ${work}`);
      if (last - first > 400) throw new Error('ask for at most 400 chapters in one run');
      for (let n = first; n <= last; n += 1) list.push(n);
    }
    list = [...new Set(list)].sort((a, b) => a - b);

    const written = [];
    const failed = [];
    let nextFrom = null;
    let misses = 0;
    let hitBudget = false;
    for (const number of list) {
      if (Date.now() - startedAt > budgetMs) { nextFrom = number; hitBudget = true; break; }
      try {
        const html = await fetchText(`${base}/series/${encodeURIComponent(sourceSlug)}/chapter-${number}`, 25000);
        const title = azChapterTitle(html, number);
        const paras = dropRepeatedTitle(azReaderParagraphs(html), title);
        const chars = paras.reduce((n, p) => n + p.length, 0);
        if (paras.length < 3 || chars < 200) throw new Error(`no-text (${paras.length} paragraphs, ${chars} chars)`);
        writeNovelFile({ work, chapter: number, title, paras, work_title: workTitle });
        written.push(number);
        misses = 0;
      } catch (error) {
        failed.push({ number, reason: error.message });
        misses += 1;
        // three chapters in a row with no text is the end of the free run, not a bad minute
        if (misses >= 3) { nextFrom = number + 1; break; }
      }
      await sleep(gap);
    }

    // Declare 1..k over the chapters whose text is on disk. The first hole ends the run.
    const indexPath = `novels/${work}/index.json`;
    let rows = [];
    try {
      rows = JSON.parse(pendingNovelFiles.get(indexPath) ?? readFileSync(join(ROOT, indexPath), 'utf8')).chapters || [];
    } catch {
      rows = [];
    }
    const have = new Set(rows.filter((row) => Number(row.chars) > 0).map((row) => Number(row.n)));
    let served = 0;
    while (have.has(served + 1)) served += 1;

    let declared = null;
    if (item.declare !== false && rows.length) {
      const found = findEntry({ id: work, slug: sourceSlug });
      const entry = found
        ? found.entry
        : (chapters[sourceSlug] = { title: workTitle, source: 'az', slug: sourceSlug, kind: 'novel', base, chapters: [] });
      const before = (entry.chapters || []).length;
      const rowDeclared = Number(workRow?.work?.source_declared) || 0;
      entry.kind = 'novel';
      entry.chapters = Array.from({ length: served }, (_, i) => i + 1);
      entry.source_declared = Math.max(Number(entry.source_declared) || 0, rowDeclared, Number(item.source_chapters) || 0, served);
      touched.files.add('chapters.json');
      syncLibraryCounts(found ? found.key : sourceSlug);
      // the row becomes a novel: its badge, its reader link and its source kind follow the text
      const rowNow = findWork(work);
      if (rowNow) {
        rowNow.rows[rowNow.index] = {
          ...rowNow.work,
          kind: 'novel',
          chapters: served,
          source_declared: Math.max(Number(rowNow.work.source_declared) || 0, Number(entry.source_declared) || 0),
          read_source: { kind: 'novel', base: `${base}/series/${sourceSlug}`, slug: sourceSlug, chapter: 1 },
        };
        touched.files.add(`library/${rowNow.section}.json`);
      }
      declared = { before, after: served, indexed: rows.length };
      note(`novel.az ${work}: declared 1..${served} (was ${before}), source_declared ${entry.source_declared}`);
    }

    note(`novel.az ${work}: ${written.length} written, ${failed.length} failed${nextFrom ? `, stopped before ${nextFrom}` : ''}`);
    results.push({ work, sourceSlug, written: written.length, first: written[0] ?? null, last: written[written.length - 1] ?? null, failed: failed.slice(0, 6), nextFrom, declared });
    // a work that ran out of free chapters does not stop the queue; a work that ran out of
    // time does, because the next one would have no time either
    if (hitBudget) { stopped = { index: index + 1, work: queue[index + 1]?.work || null, from: nextFrom }; break; }
  }

  return { works: results.length, results, stopped };
}

/**
 * riwayatarab serves a novel chapter as a Next.js flight payload: the prose is a list of
 * <p> nodes inside the streamed data, not in the rendered markup. Reading the payload is
 * what makes the text reachable without a browser.
 */
function rtParagraphs(html) {
  const text = String(html || '');
  const matches = text.match(/\\"__html\\":\\"((?:[^"\\]|\\.)*?)\\"/g) || [];
  const paras = [];
  for (const match of matches) {
    const body = match.replace(/^\\"__html\\":\\"/, '').replace(/\\"$/, '');
    let value;
    try {
      value = JSON.parse(`"${body.replace(/"/g, '\\"')}"`);
    } catch {
      value = body;
    }
    const clean = decodeEntities(String(value).replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (NOVEL_JUNK.some((re) => re.test(clean))) continue;
    // the reader's own inline scripts ride in the same payload as the prose
    if (/localStorage|function\s*\(|var\s+\w+\s*=|document\.|window\./.test(clean)) continue;
    // a paragraph with no Arabic letter is not this novel's prose
    if (!/[\u0600-\u06FF]/.test(clean)) continue;
    paras.push(clean);
  }
  return paras;
}

/** WordPress novel sites put the prose in plain <p> tags; the body paragraphs are the long ones. */
function htmlParagraphs(html) {
  const all = [];
  for (const match of String(html || '').matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)) {
    const clean = decodeEntities(match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (!/[\u0600-\u06FF]/.test(clean)) continue;
    if (NOVEL_JUNK.some((re) => re.test(clean))) continue;
    // the reader's own furniture: settings, chapter menus, font controls
    if (/أدوات القراءة|انتقل إلى قسم|الفصول التالي|حجم الخط|العودة للافتراضي|وضع القراءة|قائمة الفصول|القراءة الليلية|سرعة القراءة/.test(clean)) continue;
    all.push(clean);
  }
  // The body is the run between the first and last long paragraph; navigation, chapter
  // menus and footers sit outside it, and short lines inside it are dialogue, not junk.
  const arabic = (text) => (text.match(/[\u0600-\u06FF]/g) || []).length;
  const long = (text) => arabic(text) >= 150;
  const first = all.findIndex(long);
  if (first < 0) return [];
  let last = all.length - 1;
  while (last > first && !long(all[last])) last -= 1;
  return all.slice(first, last + 1);
}

/** "قارة دولو الفصل 1 مترجم | روايات عرب" -> "الفصل 1" */
function rtChapterTitle(html, number) {
  const title = String(html || '').match(/<title>([^<]*)<\/title>/);
  const text = title ? decodeEntities(title[1]).split('|')[0].trim() : '';
  const found = text.match(/الفصل\s*[0-9.]+/);
  return found ? found[0] : `الفصل ${number}`;
}

/**
 * novel.rt — import a novel's text from riwayatarab into novels/<work>/.
 *
 * Same rule as every other novel: only a contiguous run whose text is on disk is declared,
 * and the source's own total is kept in source_declared. A chapter whose last paragraph
 * does not end a sentence is treated as a truncated page and left out rather than written
 * short, because a chapter that stops mid-word is worse than a chapter that is missing.
 */
async function novelRtImport(payload) {
  const base = String(payload.base || 'https://riwayatarab.com').replace(/\/+$/, '');
  const gap = Math.max(400, Number(payload.gap) || 900);
  const budgetMs = Math.max(2, Number(payload.budgetMinutes) || 20) * 60000;
  const startedAt = Date.now();
  const queue = Array.isArray(payload.works) && payload.works.length ? payload.works : [payload];
  const results = [];
  let stopped = null;

  for (const [index, item] of queue.entries()) {
    const work = String(item.work || '');
    if (!/^[a-z0-9-]+$/i.test(work)) throw new Error(`work must be a simple slug: ${work || '(none)'}`);
    const sourceSlug = String(item.slug || work);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sourceSlug)) throw new Error(`slug "${sourceSlug}" is not a source slug`);
    if (Date.now() - startedAt > budgetMs) { stopped = { index, work }; break; }

    const workRow = findWork(work);
    const workTitle = String(item.work_title || workRow?.work?.title_arabic || workRow?.work?.title_english || work);
    let list = Array.isArray(item.numbers) ? item.numbers.map(Number).filter((n) => n > 0) : [];
    if (!list.length) {
      const first = Number(item.from) || 1;
      const last = Number(item.to) || Number(item.source_chapters) || Number(workRow?.work?.source_declared) || first;
      if (last < first) throw new Error(`to must be >= from for ${work}`);
      if (last - first > 400) throw new Error('ask for at most 400 chapters in one run');
      for (let n = first; n <= last; n += 1) list.push(n);
    }
    list = [...new Set(list)].sort((a, b) => a - b);

    const written = [];
    const failed = [];
    let nextFrom = null;
    let misses = 0;
    let hitBudget = false;
    for (const number of list) {
      if (Date.now() - startedAt > budgetMs) { nextFrom = number; hitBudget = true; break; }
      try {
        const target = item.url
          ? String(item.url).replace('{slug}', encodeURIComponent(sourceSlug)).replace('{n}', String(number))
          : `${base}/novel/${encodeURIComponent(sourceSlug)}/chapter/${number}`;
        const html = await fetchText(target, 25000);
        let paras = rtParagraphs(html);
        // a WordPress novel site carries the same prose in plain <p> tags
        if (paras.length < 3) paras = htmlParagraphs(html);
        const chars = paras.reduce((n, p) => n + p.length, 0);
        if (paras.length < 3 || chars < 200) throw new Error(`no-text (${paras.length} paragraphs, ${chars} chars)`);
        const tail = paras[paras.length - 1];
        if (!/[.!؟?…"»)]$/.test(tail)) throw new Error(`truncated (ends "${tail.slice(-40)}")`);
        writeNovelFile({ work, chapter: number, title: rtChapterTitle(html, number), paras, work_title: workTitle });
        written.push(number);
        misses = 0;
      } catch (error) {
        failed.push({ number, reason: error.message });
        misses += 1;
        if (misses >= 3) { nextFrom = number + 1; break; }
      }
      await sleep(gap);
    }

    const indexPath = `novels/${work}/index.json`;
    let rows = [];
    try {
      rows = JSON.parse(pendingNovelFiles.get(indexPath) ?? readFileSync(join(ROOT, indexPath), 'utf8')).chapters || [];
    } catch {
      rows = [];
    }
    const have = new Set(rows.filter((row) => Number(row.chars) > 0).map((row) => Number(row.n)));
    let served = 0;
    while (have.has(served + 1)) served += 1;

    let declared = null;
    if (item.declare !== false && rows.length) {
      const found = findEntry({ id: work, slug: sourceSlug });
      const entry = found
        ? found.entry
        : (chapters[sourceSlug] = { title: workTitle, source: 'rt', slug: sourceSlug, kind: 'novel', base, chapters: [] });
      const before = (entry.chapters || []).length;
      const rowDeclared = Number(workRow?.work?.source_declared) || 0;
      entry.kind = 'novel';
      entry.chapters = Array.from({ length: served }, (_, i) => i + 1);
      entry.source_declared = Math.max(Number(entry.source_declared) || 0, rowDeclared, Number(item.source_chapters) || 0, served);
      touched.files.add('chapters.json');
      syncLibraryCounts(found ? found.key : sourceSlug);
      const rowNow = findWork(work);
      if (rowNow) {
        rowNow.rows[rowNow.index] = {
          ...rowNow.work,
          kind: 'novel',
          chapters: served,
          source_declared: Math.max(Number(rowNow.work.source_declared) || 0, Number(entry.source_declared) || 0),
          read_source: { kind: 'novel', base: `${base}/novel/${sourceSlug}`, slug: sourceSlug, chapter: 1 },
        };
        touched.files.add(`library/${rowNow.section}.json`);
      }
      declared = { before, after: served, indexed: rows.length };
      note(`novel.rt ${work}: declared 1..${served} (was ${before}), source_declared ${entry.source_declared}`);
    }
    note(`novel.rt ${work}: ${written.length} written, ${failed.length} failed${nextFrom ? `, stopped before ${nextFrom}` : ''}`);
    results.push({ work, sourceSlug, written: written.length, first: written[0] ?? null, last: written[written.length - 1] ?? null, failed: failed.slice(0, 6), nextFrom, declared });
    if (hitBudget) { stopped = { index: index + 1, work: queue[index + 1]?.work || null, from: nextFrom }; break; }
  }

  return { works: results.length, results, stopped };
}

/**
 * Ask a source whether it answers for a slug before the panel saves the link. The
 * answer lands in admin/source-probe.json, which the panel polls — the panel itself
 * cannot fetch a source (CORS), and this runs where the importer runs.
 */
async function sourceProbe(payload) {
  const kind = String((payload && payload.kind) || '').trim();
  const slug = String((payload && payload.slug) || '').trim();
  if (!kind || !slug) throw new Error('kind and slug are required');
  const startedAt = Date.now();
  let result;
  try {
    const { ADAPTERS } = await import('./sources.mjs');
    const adapter = ADAPTERS[kind];
    if (!adapter) throw new Error(`unknown source: ${kind}`);
    const chapters = await adapter.listChapters(slug);
    const numbers = chapters.map((c) => Number(c.number)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
    if (!numbers.length) throw new Error('no-chapters');
    result = { ok: true, kind, slug, chapters: numbers.length, first: numbers[0], last: numbers[numbers.length - 1], external: Boolean(adapter.external) };
  } catch (error) {
    result = { ok: false, kind, slug, error: error.message };
  }
  probeWrite = { at: now(), ms: Date.now() - startedAt, ...result };
  touched.files.add('admin/source-probe.json');
  note(`source.probe ${kind}:${slug} -> ${result.ok ? `${result.chapters} chapters (${result.first}..${result.last})` : result.error}`);
  return probeWrite;
}

/**
 * Write the reader's cover map (the repo-root covers.json, the only official path:
 * the app fetches /universe/covers.json). Takes one id/cover_url pair or an items map.
 */
function coversSet(payload) {
  const { id, cover_url, items } = payload || {};
  const incoming = items && typeof items === 'object' ? items : id && cover_url ? { [id]: cover_url } : null;
  if (!incoming) throw new Error('pass {id, cover_url} or {items: {id: url}}');
  const covers = readJson('covers.json', {});
  // One shape is written from now on: the object that also names the section and
  // the chapter count, which the similar-works strip reads. A bare URL and an old
  // object are both understood on the way in, so the guard handles either.
  const shape = (value) => {
    if (!value) return null;
    if (typeof value === 'string') return { cover: value.trim(), section: null, chapters: null };
    if (typeof value === 'object') {
      return {
        cover: String(value.cover || '').trim(),
        section: value.section === undefined ? null : value.section,
        chapters: value.chapters === undefined ? null : value.chapters,
      };
    }
    return null;
  };
  const rowOf = (key) => {
    for (const section of SECTIONS) {
      const row = (library[section] || []).find((r) => r && String(r.id) === String(key));
      if (row) return { section, row };
    }
    return null;
  };
  let changed = 0;
  for (const [key, raw] of Object.entries(incoming)) {
    if (!key) continue;
    const next = shape(raw);
    if (!next || !next.cover) continue;
    const current = shape(covers[key]);
    const found = rowOf(key);
    if (next.section === null) next.section = found ? found.section : current?.section ?? null;
    if (next.chapters === null) {
      const fromRow = found && typeof found.row.chapters === 'number' ? found.row.chapters : null;
      next.chapters = fromRow ?? current?.chapters ?? null;
    }
    if (
      current &&
      current.cover === next.cover &&
      (current.section ?? null) === (next.section ?? null) &&
      (current.chapters ?? null) === (next.chapters ?? null)
    ) {
      continue;
    }
    covers[key] = { cover: next.cover, section: next.section ?? null, chapters: next.chapters ?? null };
    changed += 1;
  }
  coversWrite = covers;
  touched.files.add('covers.json');
  note(`covers.set: ${changed} changed, ${Object.keys(covers).length} entries`);
  return { changed, entries: Object.keys(covers).length };
}

/* ------------------------------------------------------------------ zip + bulk */
// A novel batch arrives as a zip (the workflow input caps a command at ~65KB, so the
// text cannot travel inside the command). This reads the zip the runner downloads and
// writes every novels/<work>/<n>.json it holds — never over a file that exists.
function unzipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip (no end-of-central-directory)');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n += 1) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const localNameLen = buf.readUInt16LE(localOff + 26);
    const localExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`zip entry ${name}: unsupported method ${method}`);
    out.push({ name, data });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function novelZip(payload) {
  const url = String((payload && payload.url) || '').trim();
  const prefix = String((payload && payload.prefix) || 'novels/');
  // A re-issue of a text we already hold (a better edition, a complete ending) replaces
  // the chapters on disk instead of being skipped as a conflict.
  const overwrite = payload && payload.overwrite === true;
  if (!/^https?:\/\//i.test(url)) throw new Error('url must be an http(s) link to a zip');
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024) throw new Error(`download too small: ${buf.length} bytes`);
  const entries = unzipEntries(buf);
  const written = [];
  const conflicts = [];
  const skipped = [];
  const replaced = [];
  for (const entry of entries) {
    const name = entry.name.replace(/^\.?\//, '');
    if (!name.startsWith(prefix) || name.endsWith('/')) continue;
    if (!/^novels\/[a-z0-9._-]+\/[a-z0-9._-]+\.json$/i.test(name)) { skipped.push(name); continue; }
    if (!overwrite && (existsSync(join(ROOT, name)) || pendingNovelFiles.has(name))) { conflicts.push(name); continue; }
    if (overwrite && existsSync(join(ROOT, name))) replaced.push(name);
    const text = entry.data.toString('utf8');
    assertNoSecrets(name, text);
    pendingNovelFiles.set(name, text);
    touched.files.add(name);
    written.push(name);
  }
  note(`novel.zip: ${written.length} files written from a ${buf.length}-byte zip, ${replaced.length} replaced, ${conflicts.length} conflicts`);
  return { bytes: buf.length, entries: entries.length, written: written.length, replaced: replaced.length, first: written.slice(0, 3), conflicts: conflicts.slice(0, 10), skipped: skipped.slice(0, 5) };
}

/* -------------------------------------------------------------- quality report */
let lastQualityItems = [];
let sourceLogWrite = null;
let declaredReportWrite = null;
const pageChecks = [];            // every page write the gate saw this run // admin/declared-report.json (declared vs served, before/after)      // admin/source-add-log.json  (what the panel reads back)
let sourceRequestsWrite = null; // admin/source-requests.json (hosts we do not support yet)
let mergeLogWrite = null;
let probeWrite = null;
let coversWrite = null;
const pendingNovelFiles = new Map(); // path -> content written by novel.write
function qualityReport() {
  const items = [];
  const totals = { works: 0, missing_cover: 0, missing_arabic: 0, no_chapters: 0, no_source: 0, source_not_in_chapters: 0, slug_is_work_id: 0, gaps: 0, unavailable: 0, failed_imports: 0 };
  const importLog = readJson('admin/import-log.json', { errors: [] });
  const failedSlugs = new Set((importLog.errors || []).filter((e) => Date.now() - Date.parse(e.at) < 7 * 864e5).map((e) => e.work));

  for (const [section, rows] of Object.entries(library)) {
    for (const work of rows) {
      totals.works += 1;
      const problems = [];
      if (!work.cover_url) problems.push({ code: 'missing_cover', fix: 'work.cover' });
      if (!work.title_arabic) problems.push({ code: 'missing_arabic', fix: 'work.update' });
      const sourceSlug = work.read_source?.slug;
      if (!sourceSlug) problems.push({ code: 'no_source', fix: 'work.source' });
      const entry = sourceSlug ? chapters[sourceSlug] : null;
      if (sourceSlug && !entry) problems.push({ code: 'source_not_in_chapters', fix: 'work.source' });
      if (sourceSlug && String(sourceSlug) === String(work.id)) problems.push({ code: 'slug_is_work_id', fix: 'work.source', detail: 'read_source.slug is the work id, so the source answers 404' });
      const numbers = (entry?.chapters || []).map(Number).sort((a, b) => a - b);
      const imageWork = sourceSlug && !['novel', 'static'].includes(String(work.read_source?.kind || ''));
      if (imageWork && !numbers.length) problems.push({ code: 'no_chapters', fix: 'chapter.add' });
      const max = numbers.length ? numbers[numbers.length - 1] : 0;
      const gaps = max && numbers.length ? max - numbers.length : 0;
      if (gaps > 0) problems.push({ code: 'gaps', detail: `${gaps} missing below ${max}`, fix: 'chapter.add' });
      const unavailable = entry?.unavailable?.length || 0;
      if (unavailable) problems.push({ code: 'unavailable', detail: `${unavailable} chapters without images` });
      if (sourceSlug && failedSlugs.has(sourceSlug)) problems.push({ code: 'import_failing', fix: 'work.source' });

      for (const p of problems) if (totals[p.code] !== undefined) totals[p.code] += 1;
      if (problems.length) {
        const codes = new Set(problems.map((p) => p.code));
        const priority = codes.has('source_not_in_chapters') ? 1 : codes.has('no_chapters') ? 2 : codes.has('import_failing') ? 3 : 4;
        items.push({ id: work.id, section, title: work.title_arabic || work.title_english || work.id, priority, problems });
      }
    }
  }
  items.sort((a, b) => a.priority - b.priority || String(a.id).localeCompare(String(b.id)));
  lastQualityItems = items.slice(0, 3000);
  touched.files.add('admin/quality.json');
  note(`quality: ${JSON.stringify(totals)}`);
  return { totals, itemCount: items.length, path: 'admin/quality.json' };
}

/* -------------------------------------------------------------------- run it */
const name = String(command.command || command.cmd || '');
const handler = COMMANDS[name];
if (!handler) {
  console.error(`unknown command: ${name || '(empty)'} — known: ${Object.keys(COMMANDS).join(', ')}`);
  process.exit(2);
}

let result;
try {
  result = await handler(command.payload || command.data || command);
} catch (error) {
  console.error(`command failed: ${error.message}`);
  process.exit(1);
}

const qualityPayload = name === 'quality.report' ? { generatedAt: now(), totals: result.totals, items: lastQualityItems, itemCount: result.itemCount } : null;

const rebuildIndex = () => {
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
  return { ...previous, generated_at: now().slice(0, 19), sections, total };
};

if (WRITE) {
  for (const [file, text] of pendingNovelFiles) {
    assertNoSecrets(file, text);
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), text);
  }
  for (const file of touched.files) {
    if (file.startsWith('novels/')) continue; // already written above
    if (file === 'chapters.json') writeJson('chapters.json', chapters);
    else if (file === 'admin/quality.json') writeJson('admin/quality.json', qualityPayload);
    else if (file === 'admin/merge-log.json' && mergeLogWrite) writeJson('admin/merge-log.json', mergeLogWrite);
    else if (file === 'admin/source-probe.json' && probeWrite) writeJson('admin/source-probe.json', probeWrite);
    else if (file === 'covers.json' && coversWrite) writeJson('covers.json', coversWrite);
    else if (file === 'admin/source-add-log.json' && sourceLogWrite) writeJson('admin/source-add-log.json', sourceLogWrite);
    else if (file === 'admin/source-requests.json' && sourceRequestsWrite) writeJson('admin/source-requests.json', sourceRequestsWrite);
    else if (file === 'admin/declared-report.json' && declaredReportWrite) writeJson('admin/declared-report.json', declaredReportWrite);
    else if (file === 'admin/page-check-log.json' && pageChecks.length) {
      const previous = readJson('admin/page-check-log.json', { runs: [] });
      const runs = Array.isArray(previous.runs) ? previous.runs : [];
      writeJson('admin/page-check-log.json', { runs: [{ at: now(), command: name, checks: pageChecks.slice(0, 500), total: pageChecks.length }, ...runs].slice(0, 100) });
    }
    else if (file === 'admin/export.json') writeJson('admin/export.json', { app: 'kira-universe', exportedAt: now(), library: Object.fromEntries(Object.entries(library)), chapters });
    else if (file.startsWith('library/') && file !== 'library/index.json') {
      const section = file.replace('library/', '').replace('.json', '');
      const wrapped = (library[section] || []).filter(isWrapped);
      if (wrapped.length) {
        const importLog = readJson('admin/import-log.json', { runs: [], errors: [] });
        importLog.errors = [
          { at: now(), stage: 'validate', work: section, reason: `${wrapped.length} records still carry a set wrapper: ${wrapped.slice(0, 5).map((r) => r.id).join(', ')}` },
          ...(importLog.errors || []),
        ].slice(0, 300);
        writeJson('admin/import-log.json', importLog);
        throw new Error(`refusing to write library/${section}.json: ${wrapped.length} records still carry a set wrapper`);
      }
      writeJson(file, library[section]);
    }
  }
  if ([...touched.files].some((f) => f.startsWith('library/')) || name === 'import.apply') {
    writeJson('library/index.json', rebuildIndex());
    // the router index is a derived output: it can never be a commit behind the library
    const routes = rebuildRoutes();
    writeJson('routes.json', routes);
    touched.files.add('routes.json');
  }
}

console.log(JSON.stringify({ command: name, dryRun: !WRITE, files: [...touched.files], result }, null, 2));
