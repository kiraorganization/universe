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
await new Promise((r) => server.listen(4185, r));

const browser = await chromium.launch();
const errors = [];
const shots = [];

async function run(width, height, tag) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
  const base = 'http://localhost:4185/';
  const go = async (hash, name) => {
    await page.goto(`${base}${hash}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const file = path.join(OUT, `${tag}-${name}.png`);
    await page.screenshot({ path: file });
    shots.push(file);
  };

  await go('#/', 'home');
  await page.click('[data-testid="manga-add-work"]').catch(() => {});
  await page.waitForTimeout(600);
  await page.fill('[data-testid="work-title"]', 'ظل المدينة').catch(() => {});
  await page.click('[data-testid="work-save"]').catch(() => {});
  await page.waitForTimeout(1200);
  await go('#/manga', 'manga-library');

  await go('#/library', 'my-library');
  await go('#/search', 'search');
  await go('#/watchtower', 'watchtower');
  await go('#/novels', 'novels');
  await go('#/anime', 'anime-library');
  await go('#/settings', 'settings');

  // Reader in every display mode
  await page.goto(`${base}#/manga`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.locator('a[href*="#/manga/"]').first().click().catch(() => {});
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, `${tag}-work-detail.png`) });
  shots.push(path.join(OUT, `${tag}-work-detail.png`));
  await page.locator('a[href*="/read/"]').first().click().catch(() => {});
  await page.waitForTimeout(2000);
  for (const mode of ['vertical', 'single', 'double', 'dual-sequential', 'fit-width', 'fit-height', 'original', 'zoom-pan']) {
    const ok = await page.evaluate((m) => {
      const sel = document.querySelector('select');
      if (!sel) return false;
      const opt = [...sel.options].find((o) => o.value === m);
      if (!opt) return false;
      sel.value = m;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, mode).catch(() => false);
    await page.waitForTimeout(900);
    const file = path.join(OUT, `${tag}-reader-${mode}.png`);
    await page.screenshot({ path: file });
    shots.push(file);
    if (!ok) errors.push(`${tag}: reader mode ${mode} not selectable`);
  }
  await context.close();
}

const which = process.argv[2] ?? 'mobile';
if (which === 'mobile') await run(390, 844, 'mobile');
else await run(1280, 900, 'desktop');

await browser.close();
server.close();
fs.writeFileSync(path.join(OUT, 'shots.txt'), shots.join('\n'));
console.log(`screenshots: ${shots.length}`);
console.log(`errors: ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log('ERR', e);
