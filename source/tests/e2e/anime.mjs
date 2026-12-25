import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const OUT = path.join(process.cwd(), 'tests/.artifacts');
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4179, r));

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const base = 'http://localhost:4179/';

try {
  await page.goto(`${base}#/anime`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(900);
  await page.click('[data-testid="manga-add-work"]');
  await page.fill('[data-testid="work-title"]', 'أنمي اختبار');
  await page.click('[data-testid="work-save"]');
  await page.waitForTimeout(1200);
  record('An anime work is added to the anime library', (await page.textContent('body'))?.includes('أنمي اختبار') ?? false);

  await page.click('text=أنمي اختبار');
  await page.waitForSelector('[data-testid="anime-detail"]', { timeout: 15000 });
  record('Anime detail opens with its own screen', true);

  await page.fill('[data-testid="anime-episode-input"]', 'الحلقة الأولى');
  await page.click('[data-testid="anime-add-episode"]');
  await page.waitForTimeout(900);
  await page.fill('[data-testid="anime-episode-input"]', 'الحلقة الثانية');
  await page.click('[data-testid="anime-add-episode"]');
  await page.waitForTimeout(900);
  const rows = await page.locator('[data-testid="anime-episode-row"]').count();
  record('Episodes are added and listed in order', rows === 2, `${rows} rows`);

  await page.locator('[data-testid="anime-watched-toggle"]').first().click();
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const watchedText = await page.textContent('[data-testid="anime-detail"]');
  record('Watched state survives a reload', (watchedText ?? '').includes('1 متفرج'), (watchedText ?? '').slice(0, 60));

  await page.fill('[data-testid="anime-note-input"]', 'ملاحظة أنمي');
  await page.click('[data-testid="anime-note-save"]');
  await page.waitForTimeout(700);
  record('A note is saved on the anime work', (await page.textContent('[data-testid="anime-detail"]'))?.includes('ملاحظة أنمي') ?? false);

  const rating = page.locator('[data-testid="anime-detail"] [aria-label]').first();
  record('Rating control is present', (await rating.count()) > 0);
  await page.screenshot({ path: path.join(OUT, 'anime-390.png') });
  record('No uncaught page errors on the anime screen', errors.length === 0, errors.join(' | ').slice(0, 120));
} catch (err) {
  record('Anime e2e ran to completion', false, String(err).slice(0, 200));
} finally {
  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'anime-report.txt'), results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.detail}`).join('\n'));
  console.log(`\n${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}
