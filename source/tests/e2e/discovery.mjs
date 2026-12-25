// Discovery + Explore regression suite, run against a real build in a fresh browser.
// 1. an empty library fills itself from the real sources, with a visible loading state
// 2. the covers are stored locally: with every network call blocked, they still render
// 3. Explore searches a real source and adds a work into the library
// 4. when the sources are unreachable the screen says so and offers a retry
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const OUT = 'tests/.artifacts';
const PORT = 4201;
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, r));
const BASE = `http://localhost:${PORT}`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const dbCount = (page, store) =>
  page.evaluate(async (storeName) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('kira-universe');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains(storeName)) return 0;
    return new Promise((res, rej) => {
      const tx = db.transaction(storeName, 'readonly');
      const q = tx.objectStore(storeName).count();
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }, store);

// The first-run language gate renders a moment after the document loads, so the
// gate (or the route behind it) is waited for before anything is clicked.
async function settle(page) {
  const gate = page.locator('[data-testid=language-gate]');
  // The gate is drawn a moment after the shell; a route element being present
  // does not mean the gate has rendered yet.
  await gate.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await gate.count()) {
    await page.locator('[data-testid=lang-both]').click({ timeout: 10000 }).catch(() => {});
    await gate.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

const browser = await chromium.launch();

// ---- 1 + 2: bootstrap, then offline covers
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await page.waitForTimeout(1200);
  const bannerWhileLoading = await page.locator('[data-testid=discovery-banner]').count();
  check('loading state is visible on first open', bannerWhileLoading === 1);

  let works = 0;
  for (let i = 0; i < 26; i++) {
    await page.waitForTimeout(2000);
    works = await dbCount(page, 'works');
    if (works >= 20) break;
  }
  check('library fills itself from the sources', works >= 20, `${works} works`);
  // covers stream in after the shelf is usable, so wait for them
  let covers = 0;
  for (let i = 0; i < 20; i += 1) {
    covers = await dbCount(page, 'media_files');
    if (covers >= 20) break;
    await page.waitForTimeout(2000);
  }
  check('covers were downloaded into local storage', covers >= 20, `${covers} media rows`);
  await page.screenshot({ path: `${OUT}/discover-home.png` });

  // every network call to the outside world is blocked from here on
  await page.route('**', (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE)) return route.continue();
    return route.abort();
  });
  await page.goto(BASE + '/#/manga', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await page.waitForTimeout(2500);
  // Covers below the fold are lazy, so the page is scrolled to the end before
  // counting; otherwise the check measures lazy loading, not stored covers.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 400) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(1200);
  const offline = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('img')];
    return { total: imgs.length, loaded: imgs.filter((i) => i.naturalWidth > 0).length };
  });
  check('covers still render with the network cut', offline.loaded >= 6, `${offline.loaded}/${offline.total} images loaded`);
  await page.screenshot({ path: `${OUT}/discover-offline.png` });

  check('no page errors during bootstrap', errors.length === 0, errors.slice(0, 2).join(' | '));
  await ctx.close();
}

// ---- 3: explore search + add
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const exploreErrors = [];
  page.on('pageerror', (e) => exploreErrors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') exploreErrors.push(m.text().slice(0, 200)); });
  await page.goto(BASE + '/#/explore', { waitUntil: 'domcontentloaded' });
  await settle(page);
  await page.waitForTimeout(1500);
  if (!(await page.locator('[data-testid=explore-input]').count())) {
    console.log('DEBUG url=', page.url());
    console.log('DEBUG body=', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
    console.log('DEBUG errors=', JSON.stringify(exploreErrors.slice(0, 4)));
    await page.screenshot({ path: `${OUT}/explore-missing.png` });
  }
  await page.fill('[data-testid=explore-input]', 'Frieren');
  await page.click('[data-testid=explore-search]');
  await page.waitForTimeout(7000);
  const found = await page.locator('[data-testid=explore-add]').count();
  check('explore returns real search results', found > 0, `${found} results`);
  await page.screenshot({ path: `${OUT}/explore-results.png` });
  if (found) {
    const before = await dbCount(page, 'works');
    await page.locator('[data-testid=explore-add]').first().click();
    await page.waitForTimeout(3000);
    const after = await dbCount(page, 'works');
    check('one tap adds the work to the library', after > before, `${before} -> ${after}`);
    await page.screenshot({ path: `${OUT}/explore-added.png` });
  }
  await ctx.close();
}

// ---- 4: sources unreachable
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.route('**://graphql.anilist.co/**', (r) => r.abort());
  await page.route('**://api.mangadex.org/**', (r) => r.abort());
  await page.route('**://uploads.mangadex.org/**', (r) => r.abort());
  await page.route('**://s4.anilist.co/**', (r) => r.abort());
  // The app reaches both sources through our own Worker proxy, so the proxy has
  // to be cut too — blocking only the upstream hosts would not fail anything.
  await page.route('**://kira-universe-sync.pages.dev/**', (r) => r.abort());
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await settle(page);
  // Every source is cut, so the failure state arrives after the clients give up
  // on their retries; the wait covers that bounded backoff.
  for (let i = 0; i < 25; i += 1) {
    if (await page.locator('[data-testid=discovery-retry]').count()) break;
    await page.waitForTimeout(1000);
  }
  const retry = await page.locator('[data-testid=discovery-retry]').count();
  const text = await page.locator('[data-testid=discovery-banner]').innerText().catch(() => '');
  check('failure state explains itself and offers a retry', retry === 1 && text.includes('مقدرناش'), text.replace(/\n+/g, ' / ').slice(0, 80));
  await page.screenshot({ path: `${OUT}/discover-error.png` });
  await ctx.close();
}

await browser.close();
server.close();
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
