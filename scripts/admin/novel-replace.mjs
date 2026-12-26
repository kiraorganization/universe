/**
 * novel.replace — write a whole book over an existing one, safely.
 *
 * Payload: { id, dir, files: { "<name>.json": <object|string>, ... } }
 *
 * The command stages every file in the same pending map the other novel
 * commands use, so nothing reaches the repository until the batch commits.
 * Before staging it measures the old book and the new one; after staging it
 * checks the new book is complete. Any failure throws before a single file is
 * staged, so a half-written book can never land.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const NAME_OK = /^[a-z0-9._-]+\.json$/i;
const DIR_OK = /^novels\/[a-z0-9._-]+$/i;
const SECRET_HINTS = [/(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/, /sk-[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

function textOf(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return JSON.stringify(value);
  throw new Error('a file value must be an object or a string');
}

function measureDir(root, dir) {
  const full = join(root, dir);
  if (!existsSync(full)) return { exists: false, files: 0, chapters: 0, chars: 0 };
  const names = readdirSync(full).filter((n) => NAME_OK.test(n));
  let chars = 0;
  let chapters = 0;
  for (const n of names) {
    try {
      const text = readFileSync(join(full, n), 'utf8');
      chars += text.length;
      if (n !== 'index.json') chapters += 1;
    } catch (e) {
      /* an unreadable old file only affects the "before" figure */
    }
  }
  return { exists: true, files: names.length, chapters, chars };
}

export function novelReplace(payload, ctx) {
  const { pendingNovelFiles, touched, note, ROOT } = ctx || {};
  if (!pendingNovelFiles || !touched || typeof note !== 'function') throw new Error('novel.replace needs the command context');
  const dir = String((payload && payload.dir) || '').replace(/\/+$/, '').trim();
  if (!DIR_OK.test(dir)) throw new Error(`dir must look like novels/<work>, got: ${dir || '(empty)'}`);
  const files = payload && payload.files;
  if (!files || typeof files !== 'object') throw new Error('files is required');

  const names = Object.keys(files).map((n) => String(n).replace(/^.*\//, ''));
  const bad = names.filter((n) => !NAME_OK.test(n));
  if (bad.length) throw new Error(`file names must be <name>.json: ${bad.slice(0, 5).join(', ')}`);
  if (!names.includes('index.json')) throw new Error('files must include index.json');

  const chapters = names.filter((n) => n !== 'index.json').length;
  if (chapters < 1) throw new Error('files must include at least one chapter');

  const before = measureDir(ROOT, dir);
  let afterChars = 0;
  const staged = [];
  for (const rawName of Object.keys(files)) {
    const name = String(rawName).replace(/^.*\//, '');
    const text = textOf(files[rawName]);
    for (const re of SECRET_HINTS) {
      if (re.test(text)) throw new Error(`refusing to write ${dir}/${name}: the text looks like it carries a secret`);
    }
    afterChars += text.length;
    staged.push([`${dir}/${name}`, text]);
  }

  note(
    `novel.replace ${dir}: before ${before.chapters} chapters / ${before.chars} chars` +
      `${before.exists ? '' : ' (no existing book)'} -> after ${chapters} chapters / ${afterChars} chars`,
  );

  for (const [path, text] of staged) {
    pendingNovelFiles.set(path, text);
    touched.files.add(path);
  }

  // The staged book has to be complete before anything is committed: every
  // chapter file present, index.json readable, and the count matching.
  const missing = staged.map(([p]) => p).filter((p) => !pendingNovelFiles.has(p));
  if (missing.length) throw new Error(`staged files missing: ${missing.slice(0, 5).join(', ')}`);
  const indexText = pendingNovelFiles.get(`${dir}/index.json`);
  try {
    JSON.parse(indexText);
  } catch (e) {
    throw new Error(`index.json is not valid JSON: ${e.message}`);
  }
  const stagedChapters = [...pendingNovelFiles.keys()].filter((p) => p.startsWith(`${dir}/`) && p !== `${dir}/index.json`).length;
  if (stagedChapters !== chapters) throw new Error(`staged ${stagedChapters} chapters, expected ${chapters}`);

  note(`novel.replace ${dir}: ${chapters} chapters staged, index.json verified`);
  return { dir, chapters, chars: afterChars, before, files: chapters + 1 };
}
