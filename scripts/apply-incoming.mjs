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

// The upload page renames a file whose name it has seen ("index (3).html",
// "index-wEU_GRj2 (2).js"), so every staged name is read back to the name the
// build actually gave it before anything is decided.
const stagedNames = await readdir(IN);
const realName = (name) => name.replace(/ \((\d+)\)(\.[^.]+)$/, '$2');
const pick = (re) => stagedNames.find((name) => re.test(realName(name))) ?? null;
const htmlName = pick(/^index.*\.html$/i);
const versionName = pick(/^version.*\.json$/i);
const buildName = pick(/^build.*\.txt$/i);
if (!htmlName) {
  console.error('nothing to publish: no index.html was staged in incoming/');
  process.exit(1);
}

const html = await readFile(path.join(IN, htmlName), 'utf8');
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
  const base = path.basename(ref);
  const flat = path.join(IN, base);
  if (await exists(flat)) return flat;
  const renamed = stagedNames.find((name) => realName(name) === base);
  return renamed ? path.join(IN, renamed) : null;
};
// A named asset is satisfied by the staged build or by the copy already in the
// repository: what matters is that the commit carrying this html also carries
// the file it names, and an asset already in assets/ is carried by it.
const resolved = [];
const missing = [];
for (const ref of refs) {
  const from = await stagedPath(ref);
  if (from) resolved.push([ref, from]);
  else if (!(await exists(path.join('assets', path.basename(ref))))) missing.push(ref);
}
if (missing.length) {
  console.error(`refusing: index.html names assets that are neither staged nor already in assets/: ${missing.join(', ')}`);
  process.exit(1);
}

await mkdir('assets', { recursive: true });
let moved = 0;
const CONTROL = new Set([htmlName, versionName, buildName, 'hosted.json'].filter(Boolean));
// Everything the build staged is a file of the site: the bundle and stylesheet
// the html names, and the chunks it loads later (the reader is a dynamic
// import, so it is not named in the html at all and must still travel).
for (const name of await readdir(IN)) {
  if (CONTROL.has(name)) continue;
  // A staged build may keep its folder shape: incoming/assets/ is handled below, and
  // copying it as if it were a file fails with EISDIR (a deploy died exactly there).
  if (name === 'assets') continue;
  const from = path.join(IN, name);
  const to = path.join('assets', realName(name));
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

await cp(path.join(IN, htmlName), 'index.html');


const staged = buildName ? (await readFile(path.join(IN, buildName), 'utf8')).trim() : '';

// The build id is read from the bundle that is actually being shipped, never
// from a stamp someone typed. A bundle carries its own id and compares it with
// version.json to decide whether to nag the reader about an update; publishing a
// version.json that says anything else tells every reader there is a new version
// they cannot get, and no amount of reloading clears it. That happened today.
const entryRef = refs.find((ref) => /assets\/index-[^/]+\.js$/.test(ref)) || refs.find((ref) => ref.endsWith('.js'));
let bundleBuild = '';
if (entryRef) {
  const from = await stagedPath(entryRef);
  const code = from ? await readFile(from, 'utf8') : '';
  const found = code.match(/`(20\d{12})`/) || code.match(/(20\d{12})/);
  if (found) bundleBuild = found[1];
}
if (!bundleBuild) {
  console.error(`refusing: ${entryRef || 'the entry bundle'} carries no build id, so version.json could not be told the truth`);
  process.exit(1);
}
const build = bundleBuild;
await writeFile('version.json', JSON.stringify({ build }), 'utf8');
// The service worker carries the build it was published with, and its bytes have
// to change on every deploy: a browser installs a new worker only when this file
// differs, and a worker that never re-installs never rotates its cache.
const swPath = 'sw.js';
if (await exists(swPath)) {
  const sw = await readFile(swPath, 'utf8');
  const stamped = sw.replace(/const BUILD = '[^']*';/, `const BUILD = '${build}';`);
  if (stamped !== sw) await writeFile(swPath, stamped, 'utf8');
}

// hosted.json is derived from chapters.json by the admin pipeline; a staged copy
// replaces it only when the build actually produced one.
if (await exists(path.join(IN, 'hosted.json'))) await cp(path.join(IN, 'hosted.json'), 'hosted.json');

await rm(IN, { recursive: true, force: true });
console.log(`published build ${build}: ${moved} assets, index.html and version.json in one commit`);
