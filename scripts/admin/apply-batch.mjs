#!/usr/bin/env node
/**
 * apply-batch — run a whole command batch through apply-command.mjs, in order.
 *
 * apply-command.mjs takes exactly one command and reloads chapters.json and library/*.json
 * on every run, so the only safe way to apply a batch is one process per command, in
 * sequence. Each command's write lands on disk before the next one reads, which is what
 * keeps 74 chapter.pages from overwriting each other.
 *
 * It also supplies the entry that chapter.pages needs. 43 library rows carry a
 * read_source.slug with no chapters.json entry, and those are exactly the works whose page
 * opens empty: the reader resolves by slug, finds nothing, and shows «الفصل غير متاح».
 * chapter.pages refuses a work it cannot resolve, so for each such work this runner emits
 * an entry.ensure first, shaped like the rest of chapters.json and keyed by that slug. The
 * command layer itself is untouched.
 *
 * The first command that fails stops the batch and fails the job, so the commit step never
 * sees a half-applied patch.
 *
 *   node scripts/admin/apply-batch.mjs --file /tmp/admin-command.json --write
 *   node scripts/admin/apply-batch.mjs --file /tmp/admin-command.json          # dry run
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const flag = (name) => argv.includes(`--${name}`);

const FILE = String(argValue('file', '/tmp/admin-command.json'));
const ROOT = String(argValue('repo-root', '.'));
const WRITE = flag('write');
const here = dirname(fileURLToPath(import.meta.url));
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const KIND_BY_SECTION = {
  korean_manhwa: 'manhwa',
  chinese_manhua: 'manhua',
  comics: 'comic',
  novels: 'novel',
  web_novels: 'novel',
  light_novels: 'novel',
  books: 'novel',
  anime: 'anime',
};

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  } catch {
    return fallback;
  }
};

/* ------------------------------------------------------- what exists right now */
const chapters = readJson('chapters.json', {});
const knownKeys = new Set(Object.keys(chapters));
const knownSlugs = new Set(Object.values(chapters).map((e) => String(e?.slug || '')).filter(Boolean));
const works = new Map();
for (const section of SECTIONS) {
  const rows = readJson(`library/${section}.json`, null);
  if (!Array.isArray(rows)) continue;
  for (const row of rows) {
    if (row && row.id) works.set(String(row.id), { section, work: row });
  }
}

const hasEntry = (id, key, slug) => {
  if (key && knownKeys.has(String(key))) return true;
  if (slug && (knownKeys.has(String(slug)) || knownSlugs.has(String(slug)))) return true;
  const found = works.get(String(id || ''));
  const readSlug = found?.work?.read_source?.slug;
  if (readSlug && knownKeys.has(String(readSlug))) return true;
  if (id && (knownKeys.has(String(id)) || knownSlugs.has(String(id)))) return true;
  return false;
};

/** The entry.ensure command that makes a missing work resolvable, or null if there is no row. */
function ensureCommandFor({ id, key, slug }) {
  const target = String(id || key || slug || '');
  const found = works.get(target);
  if (!found) return null;
  const read = found.work.read_source || {};
  const entryKey = String(key || read.slug || slug || found.work.id);
  return {
    command: 'entry.ensure',
    payload: {
      key: entryKey,
      entry: {
        title: found.work.title_arabic || found.work.title_english || found.work.title_original || target,
        source: read.kind || 'static',
        slug: entryKey,
        kind: KIND_BY_SECTION[found.section] || 'manhwa',
        base: read.base || '',
        chapters: [],
        pages: {},
        source_declared: 0,
        unavailable: [],
        work_id: target,
      },
    },
  };
}

/* ---------------------------------------------------------------- the batch */
let doc;
try {
  doc = JSON.parse(readFileSync(FILE, 'utf8'));
} catch (error) {
  console.error(`cannot read the batch at ${FILE}: ${error.message}`);
  process.exit(2);
}

const list = Array.isArray(doc) ? doc : Array.isArray(doc.commands) ? doc.commands : [doc];
if (!list.length) {
  console.error('the batch is empty; nothing to apply');
  process.exit(2);
}

const NEEDS_ENTRY = new Set(['chapter.pages', 'chapter.add', 'chapter.declare', 'chapter.delete', 'chapter.unavailable']);

const label = (command) => {
  const payload = command.payload || {};
  const bits = [String(command.command || '(no command)')];
  if (payload.id) bits.push(String(payload.id));
  else if (payload.slug) bits.push(String(payload.slug));
  else if (payload.key) bits.push(String(payload.key));
  if (payload.number !== undefined) bits.push(`#${payload.number}`);
  if (Array.isArray(payload.numbers)) bits.push(`#${payload.numbers.join(',')}`);
  return bits.join(' ');
};

const run = (command, note) => {
  const args = [join(here, 'apply-command.mjs'), '--repo-root', ROOT, '--command', JSON.stringify(command)];
  if (WRITE) args.push('--write');
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(`FAILED ${note}: ${label(command)}`);
    if (result.stdout) console.error(result.stdout.trim().slice(-4000));
    if (result.stderr) console.error(result.stderr.trim().slice(-4000));
    process.exit(result.status || 1);
  }
  return result;
};

let applied = 0;
let created = 0;
let missingRow = [];
for (const [index, command] of list.entries()) {
  const note = `at command ${index + 1} of ${list.length}`;
  const payload = command.payload || {};
  if (NEEDS_ENTRY.has(String(command.command)) && !hasEntry(payload.id, payload.key, payload.slug)) {
    const ensure = ensureCommandFor(payload);
    if (!ensure) {
      missingRow.push(String(payload.id || payload.key || payload.slug || '(unnamed)'));
    } else {
      run(ensure, note);
      created += 1;
      knownKeys.add(String(ensure.payload.key));
      knownSlugs.add(String(ensure.payload.key));
      console.log(`entry.ensure ${ensure.payload.key} (created before command ${index + 1})`);
    }
  }
  run(command, note);
  applied += 1;
  console.log(`ok ${index + 1}/${list.length} ${label(command)}`);
}

if (missingRow.length) {
  console.error(`\n${missingRow.length} command(s) named a work with no library row: ${[...new Set(missingRow)].join(', ')}`);
  console.error('Those pages were not applied. Add the work first, then resend.');
}

console.log(JSON.stringify({ applied, total: list.length, entries_created: created, dryRun: !WRITE }, null, 2));
if (missingRow.length) process.exit(4);
