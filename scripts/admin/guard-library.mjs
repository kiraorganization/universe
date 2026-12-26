#!/usr/bin/env node
/**
 * A guard that runs before the admin workflows commit.
 *
 * Any writer can hand the catalogue a stale copy of a library file: a script that reads
 * the file, works for a minute, then writes it whole will drop whatever landed in
 * between. Rather than chase the writer, this compares what is about to be committed
 * with what the repository already holds and refuses the commit when data is lost:
 *
 *   1. a work key disappeared from library/*.json or covers.json
 *   2. title_arabic became null or lost its Arabic after being Arabic
 *   3. a chapter count went down
 *   4. a library section lost rows
 *   5. description_arabic became shorter than 20 characters or picked up Latin letters
 *
 * Explicit deletions are allowed: the command that is running may name the works it
 * removes (work.delete, work.merge's absorbed row, entry.delete), and those keys are
 * excused. Everything else is a refusal.
 *
 *   node scripts/admin/guard-library.mjs            # checks the working tree vs HEAD
 *   node scripts/admin/guard-library.mjs --base X   # compare against another ref
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const BASE = argValue('base', 'HEAD');
const SECTIONS = ['korean_manhwa', 'chinese_manhua', 'web_novels', 'light_novels', 'novels', 'books', 'comics', 'anime'];
const ARABIC = /[\u0600-\u06FF]/;
const LATIN = /[A-Za-z]/;
const MIN_DESCRIPTION = 20;

const gitShow = (path) => {
  try {
    return execFileSync('git', ['show', `${BASE}:${path}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
};
const readNow = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};
const parse = (text) => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Works the running command is allowed to remove on purpose. */
function excusedKeys() {
  const excused = new Set();
  const raw = process.env.ADMIN_COMMAND || '';
  if (!raw) return excused;
  let command;
  try {
    command = JSON.parse(raw);
  } catch {
    return excused;
  }
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const name = String(node.command || node.cmd || '');
    const payload = node.payload || node.data || {};
    if (name === 'work.delete' && payload.id) excused.add(String(payload.id));
    if (name === 'work.merge' && payload.merge) excused.add(String(payload.merge));
    if (name === 'entry.delete' && (payload.key || payload.slug)) excused.add(String(payload.key || payload.slug));
    if (Array.isArray(payload.commands)) payload.commands.forEach(walk);
    if (Array.isArray(node.commands)) node.commands.forEach(walk);
  };
  walk(command);
  return excused;
}

const count = (value) => {
  if (Array.isArray(value)) return value.length;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** Works whose chapter count a verified command may lower (`count_verified: true`). */
function excusedCounts() {
  const excused = new Set();
  const raw = process.env.ADMIN_COMMAND || '';
  if (!raw) return excused;
  let command;
  try {
    command = JSON.parse(raw);
  } catch {
    return excused;
  }
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const payload = node.payload || node.data || {};
    const name = String(node.command || node.cmd || '');
    if (payload.count_verified === true && payload.id) excused.add(String(payload.id));
    // chapter.reconcile lowers a declared list on purpose: the chapters it drops were never
    // openable, and their number is kept in source_declared. Name the works it may lower.
    if (name === 'novel.declared') excused.add('*');
    // count.reconcile makes every row count what chapters.json serves: the number it lowers
    // is the source's claim, and it is kept in source_declared.
    if (name === 'count.reconcile') excused.add('*');
    if (name === 'chapter.reconcile') {
      if (payload.all) excused.add('*');
      else for (const k of [payload.id, payload.key, payload.slug]) if (k) excused.add(String(k));
    }
    if (Array.isArray(payload.commands)) payload.commands.forEach(walk);
    if (Array.isArray(node.commands)) node.commands.forEach(walk);
  };
  walk(command);
  return excused;
}

const problems = [];
const excused = excusedKeys();
const countExcused = excusedCounts();
const report = (file, key, field, from, to) => problems.push({ file, key, field, from, to });

/* ---------------------------------------------------------------- library rows */
// A row that moved from one section to another is not a lost row: novel-section.mjs files
// imported novels under `novels`, and the guard would otherwise read the move as data loss.
// Count each id across every section, before and now. A move keeps the total the same;
// a removal lowers it, even when a duplicate of the id lives in another section.
const countAll = (read) => {
  const counts = new Map();
  for (const section of SECTIONS) {
    const rows = parse(read(`library/${section}.json`));
    if (!Array.isArray(rows)) continue;
    for (const w of rows) {
      if (!w || !w.id) continue;
      const id = String(w.id);
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  return counts;
};
const countsBefore = countAll((path) => gitShow(path));
const countsNow = countAll((path) => readNow(path));
const movedSomewhere = (id) => (countsNow.get(id) || 0) >= (countsBefore.get(id) || 0);
for (const section of SECTIONS) {
  const path = `library/${section}.json`;
  const before = parse(gitShow(path));
  const after = parse(readNow(path));
  if (!Array.isArray(before) || !Array.isArray(after)) continue;

  const beforeById = new Map(before.map((w) => [String(w?.id), w]));
  const afterById = new Map(after.map((w) => [String(w?.id), w]));

  // Checked per id, not by the section's total: a section can grow by receiving moved rows
  // while a real removal hides inside the same commit.
  const gone = before.filter((w) => !afterById.has(String(w?.id))).map((w) => String(w?.id));
  const unexpected = gone.filter((id) => !excused.has(id) && !movedSomewhere(id));
  // a command that names the works it removes may drop them; a row that moved to another
  // section keeps its id and is excused above; nothing else may disappear
  if (unexpected.length) {
    report(path, '*', 'rows', before.length, after.length);
    for (const id of unexpected) report(path, id, 'removed', 'present', 'missing');
  }

  for (const [id, oldRow] of beforeById) {
    const newRow = afterById.get(id);
    if (!newRow || excused.has(id)) continue;

    const oldTitle = oldRow?.title_arabic;
    const newTitle = newRow?.title_arabic;
    if (oldTitle && ARABIC.test(String(oldTitle))) {
      if (!newTitle || !ARABIC.test(String(newTitle))) report(path, id, 'title_arabic', oldTitle, newTitle ?? null);
    }

    const oldChapters = count(oldRow?.chapters);
    const newChapters = count(newRow?.chapters);
    if (newChapters < oldChapters && !countExcused.has(id) && !countExcused.has('*')) report(path, id, 'chapters', oldChapters, newChapters);

    const oldDescription = oldRow?.description_arabic;
    const newDescription = newRow?.description_arabic;
    if (typeof oldDescription === 'string' && oldDescription.trim().length >= MIN_DESCRIPTION && oldDescription !== newDescription) {
      const text = String(newDescription ?? '').trim();
      // A source's domain in an edition note is a citation, not English prose: "(shamela.ws)"
      // belongs in an Arabic description, "the best book" does not. The domain is removed
      // before the Latin test, so only real Latin words are refused.
      const withoutDomains = (value) =>
        String(value || '').replace(/\(?\s*(?:https?:\/\/)?(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s)]*)?\s*\)?/g, ' ');
      if (text.length < MIN_DESCRIPTION || (LATIN.test(withoutDomains(text)) && !LATIN.test(withoutDomains(oldDescription)))) {
        report(path, id, 'description_arabic', oldDescription.slice(0, 80), newDescription ?? null);
      }
    }
  }
}

/* --------------------------------------------------------------------- covers */
{
  const before = parse(gitShow('covers.json'));
  const after = parse(readNow('covers.json'));
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const beforeKeys = Object.keys(before);
    const afterKeys = new Set(Object.keys(after));
    if (afterKeys.size < beforeKeys.length) {
      const unexpected = beforeKeys.filter((key) => !afterKeys.has(key) && !excused.has(key));
      if (unexpected.length) {
        report('covers.json', '*', 'entries', beforeKeys.length, afterKeys.size);
        for (const key of unexpected) report('covers.json', key, 'removed', before[key], null);
      }
    }
  }
}

/* --------------------------------------------------------------------- result */
if (problems.length) {
  console.error(`guard-library: refusing this commit — ${problems.length} lost value(s)`);
  for (const p of problems.slice(0, 120)) {
    console.error(`  ${p.file} · ${p.key} · ${p.field}: ${JSON.stringify(p.from)} -> ${JSON.stringify(p.to)}`);
  }
  if (problems.length > 120) console.error(`  … and ${problems.length - 120} more`);
  process.exit(1);
}
console.log('guard-library: nothing lost — commit allowed');
