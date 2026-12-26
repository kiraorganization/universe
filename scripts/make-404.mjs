/**
 * The site's own 404 page.
 *
 * GitHub Pages answers a missing path with this file. The app is hash-routed, so
 * a real address like /manga/<slug>/ never reaches it as a route: without help
 * the visitor lands on the home screen and the work they clicked is lost. This
 * page reads the path, looks it up in a small map of every work's address, and
 * forwards to the work's own route. A path that is not a work goes home; a path
 * that is not a page at all is left alone.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Where the library is read from and where the two files are written. In the
// repository the library sits at the root and the files are published from
// there, so the workflow sets LIB=library and OUT=.; locally they are public/
// and dist/.
const PUBLIC = process.env.LIB || 'public';
const DIST = process.env.OUT || 'dist';
const BASE = 'https://kiraorganization.github.io/universe';

const slugify = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** The same address build-seo.mjs writes, so a page and its route never disagree. */
function pathFor(work) {
  const id = String(work.id);
  if (/^[a-z0-9-]+$/.test(id) && id.length <= 70) return id;
  return `${slugify(work.title_english || work.title_original || work.title_arabic) || 'work'}-${id}`;
}

const dir = PUBLIC === 'library' ? PUBLIC : path.join(PUBLIC, 'library');
const routes = {};
if (existsSync(dir)) {
  for (const file of (await readdir(dir)).filter((name) => name.endsWith('.json') && name !== 'index.json' && name !== 'dedupe-report.json')) {
    const rows = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const work = row?.set ? { ...row, ...row.set } : row;
      if (!work?.id) continue;
      const section = work.section || file.replace(/\.json$/, '');
      routes[pathFor({ ...work, section })] = [section, String(work.id)];
    }
  }
}

const routesJson = JSON.stringify(routes);
await writeFile(path.join(DIST, 'routes.json'), routesJson, 'utf8');

const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>مانجا فلاش</title>
<meta name="robots" content="noindex" />
<style>
  body { background:#09090D; color:#EDEDF2; font-family:system-ui,sans-serif; display:flex; min-height:100vh; margin:0; align-items:center; justify-content:center; text-align:center }
  main { padding:24px; max-width:420px }
  h1 { font-size:18px; margin:0 0 8px }
  p { color:#A0A0AE; font-size:13px; line-height:1.7; margin:0 0 18px }
  a { display:inline-block; background:#8B7CFF; color:#fff; text-decoration:none; padding:10px 18px; border-radius:12px; font-size:13px }
</style>
</head>
<body>
<main>
  <h1>الصفحة مش موجودة</h1>
  <p>الرابط اللي فتحته مش بيوصل لحاجة. تقدر ترجع للرئيسية وتكمل من هناك.</p>
  <a id="home" href="${BASE}/">الرئيسية</a>
</main>
<script>
(function () {
  var HOME = ${JSON.stringify(BASE + '/')};
  var path = location.pathname.replace(/\\/+$/, '');
  // Only a work address is ours to forward: /<base>/manga/<slug>
  var match = path.match(/\\/manga\\/([^\\/]+)$/);
  if (!match) return; // any other address keeps this page, no redirect
  var slug = decodeURIComponent(match[1]);
  var base = path.slice(0, match.index);
  fetch(base + '/routes.json', { cache: 'force-cache' })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (routes) {
      var hit = routes && routes[slug];
      if (!hit) { location.replace(HOME); return; }
      var target = base + '/#/sections/' + hit[0] + '/' + hit[1];
      // A guard against a loop: the address we send to is never this page.
      if (location.href === target) return;
      location.replace(target);
    })
    .catch(function () { location.replace(HOME); });
})();
</script>
</body>
</html>
`;

await writeFile(path.join(DIST, '404.html'), html, 'utf8');
console.log(`404: ${Object.keys(routes).length} work addresses in routes.json`);
