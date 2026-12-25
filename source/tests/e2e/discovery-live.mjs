// Fresh browser -> the app must fill its own library from the real sources,
// then Explore must search and add a real work. No mocks, no fixtures.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://localhost:4198';
const OUT = 'tests/.artifacts';
let server;
if (!process.env.BASE_URL) {
  const DIST = path.join(process.cwd(), 'dist');
  server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join(DIST, url === '/' ? 'index.html' : url);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(4198, r));
}

const countWorks = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('kira-universe');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains('works')) return 0;
    return new Promise((res, rej) => {
      const tx = db.transaction('works', 'readonly');
      const q = tx.objectStore('works').count();
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  });

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(String(e)));

await p.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${OUT}/discover-loading.png` });

let count = 0;
for (let i = 0; i < 24; i++) {
  await p.waitForTimeout(2500);
  count = await countWorks(p);
  if (count > 0 && i > 2) break;
}
console.log('works after bootstrap:', count);
await p.screenshot({ path: `${OUT}/discover-home.png` });

await p.goto(BASE + '/#/manga', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2000);
await p.screenshot({ path: `${OUT}/discover-manga.png` });
await p.goto(BASE + '/#/anime', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2000);
await p.screenshot({ path: `${OUT}/discover-anime.png` });

await p.goto(BASE + '/#/explore', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1000);
await p.fill('[data-testid=explore-input]', 'Frieren');
await p.click('[data-testid=explore-search]');
await p.waitForTimeout(6000);
const results = await p.locator('[data-testid=explore-add]').count();
console.log('explore results:', results);
await p.screenshot({ path: `${OUT}/explore-results.png` });
if (results) {
  await p.locator('[data-testid=explore-add]').first().click();
  await p.waitForTimeout(3000);
  const after = await countWorks(p);
  console.log('works after add:', after);
  await p.screenshot({ path: `${OUT}/explore-added.png` });
}
console.log('errors:', errors.length ? errors.slice(0, 3) : 'none');
await b.close();
if (server) server.close();
