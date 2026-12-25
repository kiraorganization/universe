// Verifies the starter library backup imports through the real Settings UI and
// lands in the library with its covers. Uses the shipped backup file, no mocks.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const BACKUP = path.join(process.cwd(), 'starter/kira-starter-library.json');
const OUT = path.join(process.cwd(), 'tests/.artifacts');
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4197, r));

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto('http://localhost:4197/#/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1200);

// start from a clean device
await p.evaluate(() => indexedDB.deleteDatabase('kira-universe'));
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1200);

await p.goto('http://localhost:4197/#/settings', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(800);
await p.setInputFiles('[data-testid=backup-restore-input]', BACKUP);
await p.waitForTimeout(800);
await p.click('[data-testid=backup-restore-apply]');
await p.waitForTimeout(2500);

const works = await p.evaluate(async () => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('kira-universe');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const all = await new Promise((res, rej) => {
    const tx = db.transaction('works', 'readonly');
    const req = tx.objectStore('works').getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  const media = await new Promise((res, rej) => {
    const tx = db.transaction('media_files', 'readonly');
    const req = tx.objectStore('media_files').getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  return { count: all.length, withCover: all.filter((w) => w.coverMediaId).length, covers: media.filter((m) => m.kind === 'cover').length, sample: all.slice(0, 4).map((w) => `${w.type}: ${w.title}`) };
});
console.log('works in db:', JSON.stringify(works));

await p.goto('http://localhost:4197/#/manga', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.screenshot({ path: path.join(OUT, 'starter-library-manga.png') });
const cards = await p.evaluate(() => document.querySelectorAll('a[href*="#/work/"], [data-testid=work-card]').length);
const imgs = await p.evaluate(() => [...document.querySelectorAll('img')].filter((i) => i.naturalWidth > 0).length);
console.log('manga cards:', cards, 'loaded images:', imgs);

await p.goto('http://localhost:4197/#/anime', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.screenshot({ path: path.join(OUT, 'starter-library-anime.png') });
const animeImgs = await p.evaluate(() => [...document.querySelectorAll('img')].filter((i) => i.naturalWidth > 0).length);
console.log('anime loaded images:', animeImgs);

await p.goto('http://localhost:4197/#/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.screenshot({ path: path.join(OUT, 'starter-home.png') });

console.log('page errors:', errors.length ? errors.slice(0, 3) : 'none');
await b.close();
server.close();
