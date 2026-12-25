import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const OUT = path.join(process.cwd(), 'tests/.artifacts');
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4180, r));
const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const base = 'http://localhost:4180/';

try {
  await page.goto(`${base}#/anime`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(800);
  await page.click('[data-testid="manga-add-work"]');
  await page.fill('[data-testid="work-title"]', 'أنمي فيديو');
  await page.click('[data-testid="work-save"]');
  await page.waitForTimeout(1000);
  await page.click('text=أنمي فيديو');
  await page.waitForSelector('[data-testid="anime-detail"]');
  await page.fill('[data-testid="anime-episode-input"]', 'حلقة فيديو');
  await page.click('[data-testid="anime-add-episode"]');
  await page.waitForTimeout(800);
  await page.click('[data-testid="anime-play"]');
  await page.waitForTimeout(500);
  await page.setInputFiles('[data-testid="anime-video-input"]', 'tests/fixtures/clip.mp4');
  await page.waitForSelector('[data-testid="anime-video"]', { timeout: 15000 });
  await page.waitForTimeout(1500);

  const duration = await page.evaluate(() => document.querySelector('[data-testid="anime-video"]')?.duration ?? 0);
  record('A real mp4 plays in the anime player', duration > 8, `${duration}s`);

  await page.evaluate(() => {
    const v = document.querySelector('[data-testid="anime-video"]');
    v.currentTime = 4;
    v.play().catch(() => {});
  });
  await page.waitForTimeout(1500);
  const saved = await page.evaluate(() => document.querySelector('[data-testid="anime-video"]')?.currentTime ?? 0);
  record('Playback position advances', saved > 3, `${saved.toFixed(1)}s`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="anime-detail"]', { timeout: 15000 });
  await page.click('[data-testid="anime-play"]');
  await page.waitForSelector('[data-testid="anime-video"]', { timeout: 15000 });
  await page.waitForTimeout(2000);
  const restored = await page.evaluate(() => document.querySelector('[data-testid="anime-video"]')?.currentTime ?? 0);
  record('Watch position is restored after reload', restored > 3, `${restored.toFixed(1)}s`);

  record('No uncaught page errors in the video flow', errors.length === 0, errors.join(' | ').slice(0, 120));
} catch (err) {
  record('Video e2e ran to completion', false, String(err).slice(0, 200));
} finally {
  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'anime-video-report.txt'), results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.detail}`).join('\n'));
  console.log(`\n${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}
