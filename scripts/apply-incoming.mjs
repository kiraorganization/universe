/**
 * Publish a staged build from incoming/ in one commit.
 *
 * The site points at hashed asset files, and GitHub Pages serves whatever the
 * last commit says. Committing the html before its assets leaves a window where
 * the live html names a file that does not exist, and a Pages build cancelled
 * inside that window freezes it there. The build is therefore staged into
 * incoming/ first, and this script moves the html, its assets and version.json
 * into place together so a single commit always carries a complete site.
 */
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const IN = 'incoming';
const exists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

if (!(await exists(path.join(IN, 'index.html')))) {
  console.error('nothing to publish: incoming/index.html is missing');
  process.exit(1);
}

const html = await readFile(path.join(IN, 'index.html'), 'utf8');
// Every asset the html names has to be in the staged build. If one is not, the
// commit would publish a page that opens blank, so refuse instead.
const refs = [...new Set([...html.matchAll(/assets\/[A-Za-z0-9._-]+/g)].map((m) => m[0]))];
if (!refs.length) {
  console.error('refusing: incoming/index.html names no assets/ file');
  process.exit(1);
}
// A staged build may keep the folder shape (incoming/assets/x.js) or be flat
// (incoming/x.js), because the upload page stages one directory at a time. Both
// are resolved to the same file.
const stagedPath = async (ref) => {
  const direct = path.join(IN, ref);
  if (await exists(direct)) return direct;
  const flat = path.join(IN, path.basename(ref));
  return (await exists(flat)) ? flat : null;
};
const resolved = [];
const missing = [];
for (const ref of refs) {
  const from = await stagedPath(ref);
  if (from) resolved.push([ref, from]);
  else missing.push(ref);
}
if (missing.length) {
  console.error(`refusing: incoming/index.html names assets that were not staged: ${missing.join(', ')}`);
  process.exit(1);
}

await mkdir('assets', { recursive: true });
let moved = 0;
const CONTROL = new Set(['index.html', 'version.json', 'build.txt', 'hosted.json']);
// Everything the build staged is a file of the site: the bundle and stylesheet
// the html names, and the chunks it loads later (the reader is a dynamic
// import, so it is not named in the html at all and must still travel).
for (const name of await readdir(IN)) {
  if (CONTROL.has(name)) continue;
  const from = path.join(IN, name);
  const to = path.join('assets', name);
  if (await exists(to)) continue;
  await cp(from, to);
  moved += 1;
}
if (await exists(path.join(IN, 'assets'))) {
  for (const name of await readdir(path.join(IN, 'assets'))) {
    const from = path.join(IN, 'assets', name);
    const to = path.join('assets', name);
    if (await exists(to)) continue;
    await cp(from, to);
    moved += 1;
  }
}

await cp(path.join(IN, 'index.html'), 'index.html');

const staged = (await exists(path.join(IN, 'build.txt'))) ? (await readFile(path.join(IN, 'build.txt'), 'utf8')).trim() : '';
const build = /^\d{14}$/.test(staged) ? staged : new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
await writeFile('version.json', JSON.stringify({ build }), 'utf8');

// hosted.json is derived from chapters.json by the admin pipeline; a staged copy
// replaces it only when the build actually produced one.
if (await exists(path.join(IN, 'hosted.json'))) await cp(path.join(IN, 'hosted.json'), 'hosted.json');

await rm(IN, { recursive: true, force: true });
console.log(`published build ${build}: ${moved} assets, index.html and version.json in one commit`);
