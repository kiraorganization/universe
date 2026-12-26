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
import { readFileSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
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

// One command travels as a file, never as an argument. A single argv entry over
// 131,072 bytes (the kernel's MAX_ARG_STRLEN) makes execve fail and the child
// never starts, which surfaces as a failure with no output at all — a batch of
// twelve novels died exactly that way, and the empty stderr looked like a
// missing log rather than a process that never ran.
const results = [];
const run = (command, note) => {
  const bytes = Buffer.byteLength(JSON.stringify(command), 'utf8');
  const temp = join(tmpdir(), `admin-command-${process.pid}-${results.length}.json`);
  writeFileSync(temp, JSON.stringify(command));
  const args = [join(here, 'apply-command.mjs'), '--repo-root', ROOT, '--command-file', temp];
  if (WRITE) args.push('--write');
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  rmSync(temp, { force: true });
  const ok = result.status === 0;
  const error = ok
    ? null
    : [result.stderr, result.stdout].filter(Boolean).join(' ').trim().slice(-2000) || `apply-command exited ${result.status}`;
  results.push({ command: String(command.command || command.cmd || ''), label: label(command), bytes, ok, error });
  if (!ok) console.error(`FAILED ${note}: ${label(command)} — ${error}`);
  return { result, ok };
};

let applied = 0;
let created = 0;
const failed = [];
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
  const outcome = run(command, note);
  if (outcome.ok) {
    applied += 1;
    console.log(`ok ${index + 1}/${list.length} ${label(command)}`);
  } else {
    failed.push({ index: index + 1, ...results[results.length - 1] });
  }
}

if (missingRow.length) {
  console.error(`\n${missingRow.length} command(s) named a work with no library row: ${[...new Set(missingRow)].join(', ')}`);
  console.error('Those pages were not applied. Add the work first, then resend.');
}

// The result is written whatever happened, so a later step can fail the job
// honestly: green must mean every command applied, and a batch of twelve with
// one bad novel must land eleven and say so.
const summary = { applied, total: list.length, failed: failed.length, entries_created: created, dryRun: !WRITE, commands: results };
writeFileSync(join(tmpdir(), 'apply-batch-result.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ applied, failed: failed.length, total: list.length, entries_created: created, dryRun: !WRITE }, null, 2));
if (failed.length) {
  console.error(`\n${failed.length} of ${list.length} command(s) failed:`);
  for (const item of failed) console.error(` - ${item.label} (${item.bytes} bytes): ${item.error}`);
}
if (missingRow.length) process.exit(4);
if (failed.length) process.exit(5);
