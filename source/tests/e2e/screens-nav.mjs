import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const OUT = path.join(process.cwd(), 'tests/.artifacts/screens');
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4186, r));

const tag = process.argv[2] ?? 'mobile';
const viewport = tag === 'mobile' ? { width: 390, height: 844 } : { width: 1280, height: 900 };
const browser = await chromium.launch();
const context = await browser.newContext({ viewport });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const base = 'http://localhost:4186/';
const screens = [
  ['#/', 'home'],
  ['#/manga', 'manga-library'],
  ['#/library', 'my-library'],
  ['#/search', 'search'],
  ['#/watchtower', 'watchtower'],
  ['#/novels', 'novels'],
  ['#/anime', 'anime-library'],
  ['#/books', 'books'],
  ['#/import', 'import'],
  ['#/settings', 'settings'],
];
for (const [hash, name] of screens) {
  await page.goto(`${base}${hash}`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(OUT, `${tag}-${name}.png`) });
}
console.log(`shots: ${screens.length} errors: ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log('ERR', e);
await browser.close();
server.close();
