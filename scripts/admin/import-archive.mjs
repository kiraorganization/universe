#!/usr/bin/env node
/**
 * import-archive — put novel trees in the repo from a hosted .tgz, with their counts.
 *
 * target_dir may be one work (novels/<id>) or a whole tree (novels), because the extractor
 * ships three works at a time. Every work found under the target that has an index.json gets
 * its row and its chapters.json entry set from that index, so a novel never lands with a
 * catalogue count that disagrees with the text a reader can open.
 *
 * Refused outright, before anything is written:
 *   - a non-https URL, or anything not ending .tgz/.tar.gz
 *   - a target_dir outside novels/ or text/, or containing .. or a leading slash
 *   - any entry with an absolute path, a .. segment, a symlink or a hardlink
 *   - an index.json that is not valid JSON with a chapters array
 *   - a tree whose chapter files and index entries do not match exactly
 *   - any file that already exists with different content, unless allow_replace is true
 *
 * A chapter number is read from the index entry's n, number, num, chapter or id: the
 * extractor writes {n, title, paras, chars} and a reader that only knows "number" sees none.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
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
if (!/^(novels|text)(\/[A-Za-z0-9._-]+)?$/.test(TARGET)) fail(`target_dir must be novels, novels/<id>, text or text/<id>, got "${TARGET}"`);

const response = await fetch(URL_IN);
if (!response.ok) fail(`fetch failed: HTTP ${response.status}`);
const buffer = Buffer.from(await response.arrayBuffer());
const sha256 = createHash('sha256').update(buffer).digest('hex');
const tar = gunzipSync(buffer);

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
    if (type === '0' || type === '\0' || type === '') { files.set(full, buf.subarray(dataStart, dataEnd)); continue; }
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

const numOf = (n) => (typeof n === 'object' && n !== null ? (n.n ?? n.number ?? n.num ?? n.chapter ?? n.id) : n);
const indexes = [...clean.keys()].filter((p) => p === 'index.json' || p.endsWith('/index.json'));
if (!indexes.length) fail('archive has no index.json');

const works = [];
for (const indexPath of indexes) {
  const dir = indexPath === 'index.json' ? '' : indexPath.slice(0, -'index.json'.length - 1);
  const workId = dir ? posix.basename(dir) : TARGET.split('/').pop();
  let index;
  try { index = JSON.parse(clean.get(indexPath).toString('utf8')); } catch (error) { fail(`${indexPath} is not valid JSON: ${error.message}`); }
  const numbers = Array.isArray(index) ? index : index?.chapters;
  if (!Array.isArray(numbers)) fail(`${indexPath} has no chapters array`);
  const prefix = dir ? `${dir}/` : '';
  const files = [...clean.keys()].filter((p) => p.startsWith(prefix) && p.endsWith('.json') && p !== indexPath && !p.slice(prefix.length).includes('/')).map((p) => posix.basename(p, '.json'));
  const want = numbers.map((n) => String(numOf(n)));
  const missing = want.filter((n) => !files.includes(n));
  const extra = files.filter((f) => !want.includes(f));
  if (missing.length || extra.length) fail(`${indexPath}: ${missing.length} listed without a file (${missing.slice(0, 5).join(', ')}), ${extra.length} files without an entry (${extra.slice(0, 5).join(', ')})`);
  works.push({ workId, numbers, title: index?.title || workId });
}

const added = [];
const skipped = [];
const conflicts = [];
for (const [rel, data] of clean) {
  const dest = join(ROOT, TARGET, rel);
  if (existsSync(dest)) {
    if (readFileSync(dest).equals(data)) { skipped.push(rel); continue; }
    conflicts.push(rel);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, data);
  added.push(rel);
}
if (conflicts.length && !ALLOW_REPLACE) fail(`${conflicts.length} file(s) already exist with different content: ${conflicts.slice(0, 8).join(', ')}`);
if (conflicts.length && ALLOW_REPLACE) for (const rel of conflicts) writeFileSync(join(ROOT, TARGET, rel), clean.get(rel));

const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const sections = {};
for (const section of SECTIONS) {
  const list = (() => { try { return JSON.parse(readFileSync(join(ROOT, `library/${section}.json`), 'utf8')); } catch { return null; } })();
  if (Array.isArray(list)) sections[section] = list;
}
const chapters = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'chapters.json'), 'utf8')); } catch { return null; } })();
const counts = [];
const dirty = new Set();
for (const { workId, numbers, title } of works) {
  const nums = numbers.map((n) => Number(numOf(n))).filter(Number.isFinite).sort((a, b) => a - b);
  for (const [section, list] of Object.entries(sections)) {
    const row = list.find((r) => r && String(r.id) === workId);
    if (!row) continue;
    row.chapters = numbers.length;
    row.latest_chapter = nums.length ? Math.max(...nums) : 0;
    row.source_declared = Math.max(Number(row.source_declared) || 0, numbers.length);
    dirty.add(section);
    break;
  }
  if (chapters) {
    const entry = chapters[workId] || {};
    chapters[workId] = {
      ...entry,
      work_id: workId,
      kind: entry.kind || 'novel',
      title: entry.title || title,
      chapters: [...new Set(nums)],
      source_declared: Math.max(Number(entry.source_declared) || 0, nums.length),
    };
  }
  counts.push({ work: workId, chapters: numbers.length, first: nums.length ? Math.min(...nums) : null, last: nums.length ? Math.max(...nums) : null });
}
for (const section of dirty) writeFileSync(join(ROOT, `library/${section}.json`), JSON.stringify(sections[section]));
if (chapters) writeFileSync(join(ROOT, 'chapters.json'), JSON.stringify(chapters));

console.log(JSON.stringify({
  archive_sha256: sha256,
  target_dir: TARGET,
  strip_prefix: STRIP || null,
  files_added: added.length,
  files_skipped_identical: skipped.length,
  files_replaced: ALLOW_REPLACE ? conflicts.length : 0,
  works: counts,
}, null, 2));
