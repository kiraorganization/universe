/**
 * The cover file is the authority on artwork.
 *
 * Every rebuild of a section by another worker has wiped covers that were added
 * by hand. This runs before a build and puts them back: a cover named in
 * covers.json wins over whatever a section file says, and a work with no artwork
 * at all gets the drawn placeholder instead of an empty frame.
 */
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';

const PUBLIC = 'public';
const PLACEHOLDER = `${process.env.BASE_PATH ?? ''}covers/placeholder.png`;
const hasPlaceholder = await access(path.join(PUBLIC, 'covers/placeholder.png')).then(() => true).catch(() => false);

const covers = JSON.parse(await readFile(path.join(PUBLIC, 'covers.json'), 'utf8'));
const dir = path.join(PUBLIC, 'library');
const files = (await readdir(dir)).filter((n) => n.endsWith('.json') && n !== 'index.json' && n !== 'dedupe-report.json');

let restored = 0;
let placeheld = 0;
for (const file of files) {
  const full = path.join(dir, file);
  const rows = JSON.parse(await readFile(full, 'utf8'));
  if (!Array.isArray(rows)) continue;
  let touched = false;
  for (const row of rows) {
    if (!row?.id) continue;
    const entry = covers[row.id];
    const fromFile = typeof entry === 'string' ? entry : entry?.cover;
    if (fromFile && fromFile !== row.cover_url) {
      row.cover_url = fromFile;
      restored += 1;
      touched = true;
      continue;
    }
    if (!row.cover_url && hasPlaceholder) {
      row.cover_url = PLACEHOLDER;
      placeheld += 1;
      touched = true;
    }
  }
  if (touched) await writeFile(full, JSON.stringify(rows), 'utf8');
}
console.log(`covers: ${restored} restored from covers.json, ${placeheld} given the placeholder`);
