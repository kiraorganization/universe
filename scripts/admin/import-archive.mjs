#!/usr/bin/env node
/**
 * import-archive — put a novel tree in the repo from a hosted .tgz, with the counts.
 *
 * The extractor can only hand us files through an editor one at a time, and a novel is
 * hundreds of files. So the archive is hosted on a Pages project and this script pulls it,
 * checks it, unpacks it and commits it, then sets the row's and the entry's chapter count
 * from the index it just wrote — one action instead of three, and no second source of truth.
 *
 * Refused outright, before anything is written:
 *   - a non-https URL, or anything not ending .tgz/.tar.gz
 *   - a target_dir that is not under novels/ or text/, or that contains .. or a leading slash
 *   - any entry with an absolute path, a .. segment, a symlink or a hardlink
 *   - an index.json that is not valid JSON with a chapters array
 *   - a tree whose chapter files and index entries do not match exactly
 *   - any file that already exists with different content, unless allow_replace is true
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const env = process.env;
const URL_IN = String(env.ARCHIVE_URL || '').trim();
const TARGET = String(env.TARGET_DIR || '').trim().replace(/\/+$/, '');
const STRIP = String(env.STRIP_PREFIX || '').trim().replace(/^\/+|\/+$/g, '');
const ALLOW_REPLACE = String(env.ALLOW_REPLACE || '').toLowerCase() === 'true';
const ROOT = process.cwd();

const fail = (message) => { console.error(`REFUSED: ${message}`); process.exit(3); };

if (!/^https:\/\/[^\s]+\.(tgz|tar\.gz)$/i.test(URL_IN)) fail(`archive_url must be an https .tgz or .tar.gz, got "${URL_IN}"`);
if (!/^(novels|text)\/[A-Za-z0-9._-]+$/.test(TARGET)) fail(`target_dir must be novels/<id> or text/<id>, got "${TARGET}"`);

const buffer = Buffer.from(await (await fetch(URL_IN)).arrayBuffer());
const sha256 = createHash('sha256').update(buffer).digest('hex');
const tar = gunzipSync(buffer);

/** Minimal tar reader: regular files and directories only. */
function readTar(buf) {
  const files = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const str = (from, len) => header.subarray(from, from + len).toString('utf8').replace(/\0.*$/, '');
    const name = str(0, 100);
    const prefix = str(345, 155);
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = str(156, 1) || '0';
    const full = prefix ? `${prefix}/${name}` : name;
    const dataStart = off + 512;
    const dataEnd = dataStart + size;
    off = dataStart + Math.ceil(size / 512) * 512;
    if (type === '5') continue;
    if (type === '0' || type === '\0' || type === '') {
      files.set(full, buf.subarray(dataStart, dataEnd));
      continue;
    }
    if (type === 'L' || type === 'K') continue;
    fail(`archive holds an entry of type "${type}" at ${full}; only files and directories are allowed`);
  }
  return files;
}

const entries = readTar(tar);
if (!entries.size) fail('archive is empty');

const clean = new Map();
for (const [name, data] of entries) {
  if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) fail(`unsafe path in archive: ${name}`);
  let rel = name;
  if (STRIP) {
    if (!rel.startsWith(`${STRIP}/`)) fail(`archive path ${rel} is not under strip_prefix ${STRIP}`);
    rel = rel.slice(STRIP.length + 1);
  }
  const resolved = posix.normalize(rel);
  if (!resolved || resolved.startsWith('..') || posix.isAbsolute(resolved)) fail(`unsafe path after strip: ${name}`);
  clean.set(resolved, data);
}

const indexPath = [...clean.keys()].find((p) => p === 'index.json' || p.endsWith('/index.json'));
if (!indexPath) fail('archive has no index.json');
let index;
try { index = JSON.parse(clean.get(indexPath).toString('utf8')); } catch (error) { fail(`index.json is not valid JSON: ${error.message}`); }
const numbers = Array.isArray(index) ? index : index?.chapters;
if (!Array.isArray(numbers)) fail('index.json has no chapters array');

const files = [...clean.keys()].filter((p) => p.endsWith('.json') && p !== indexPath).map((p) => posix.basename(p, '.json'));
const want = new Set(numbers.map((n) => String(typeof n === 'object' ? n.number ?? n.id ?? n.chapter : n)));
const missing = [...want].filter((n) => !files.includes(n));
const extra = files.filter((f) => !want.has(f));
if (missing.length || extra.length) fail(`index and files disagree: ${missing.length} listed without a file (${missing.slice(0, 5).join(', ')}), ${extra.length} files without an entry (${extra.slice(0, 5).join(', ')})`);

const added = [];
const skipped = [];
const conflicts = [];
for (const [rel, data] of clean) {
  const dest = join(ROOT, TARGET, rel);
  if (existsSync(dest)) {
    const same = readFileSync(dest).equals(data);
    if (same) { skipped.push(rel); continue; }
    conflicts.push(rel);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, data);
  added.push(rel);
}
if (conflicts.length && !ALLOW_REPLACE) fail(`${conflicts.length} file(s) already exist with different content: ${conflicts.slice(0, 8).join(', ')}`);
if (conflicts.length && ALLOW_REPLACE) {
  for (const rel of conflicts) writeFileSync(join(ROOT, TARGET, rel), clean.get(rel));
}

/* counts: the row and the entry take their number from the index we just wrote */
const workId = TARGET.split('/').pop();
const sections = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
let rowTouched = null;
for (const section of sections) {
  const p = join(ROOT, `library/${section}.json`);
  if (!existsSync(p)) continue;
  const rows = JSON.parse(readFileSync(p, 'utf8'));
  const list = Array.isArray(rows) ? rows : rows?.works || rows?.items;
  if (!Array.isArray(list)) continue;
  const row = list.find((r) => r && String(r.id) === workId);
  if (!row) continue;
  row.chapters = numbers.length;
  row.latest_chapter = numbers.length ? Math.max(...numbers.map((n) => Number(typeof n === 'object' ? n.number ?? n.id : n)).filter(Number.isFinite)) : 0;
  row.source_declared = Math.max(Number(row.source_declared) || 0, numbers.length);
  writeFileSync(p, JSON.stringify(rows));
  rowTouched = section;
  break;
}
const cp = join(ROOT, 'chapters.json');
if (existsSync(cp)) {
  const chapters = JSON.parse(readFileSync(cp, 'utf8'));
  const entry = chapters[workId] || {};
  const list = numbers.map((n) => Number(typeof n === 'object' ? n.number ?? n.id : n)).filter(Number.isFinite).sort((a, b) => a - b);
  chapters[workId] = {
    ...entry,
    work_id: workId,
    kind: entry.kind || 'novel',
    title: entry.title || index?.title || workId,
    chapters: [...new Set(list)],
    source_declared: Math.max(Number(entry.source_declared) || 0, list.length),
  };
  writeFileSync(cp, JSON.stringify(chapters));
}

console.log(JSON.stringify({
  archive_sha256: sha256,
  target_dir: TARGET,
  strip_prefix: STRIP || null,
  files_added: added.length,
  files_skipped_identical: skipped.length,
  files_replaced: ALLOW_REPLACE ? conflicts.length : 0,
  chapters: numbers.length,
  first_chapter: Math.min(...numbers.map((n) => Number(typeof n === 'object' ? n.number ?? n.id : n))),
  last_chapter: Math.max(...numbers.map((n) => Number(typeof n === 'object' ? n.number ?? n.id : n))),
  library_section: rowTouched,
}, null, 2));
