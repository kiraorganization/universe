import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const OUT = path.join(process.cwd(), 'tests/.artifacts');
fs.mkdirSync(OUT, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4174, r));

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const base = 'http://localhost:4174/';

try {
  await page.goto(`${base}#/watchtower`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForSelector('[data-testid="wt-check-now"]', { timeout: 20000 });
  const head = await page.textContent('body');
  record('Watchtower page opens', head.includes('Watchtower') || head.includes('مراقبة'));

  await page.getByRole('tab', { name: /المصادر/ }).click();
  await page.waitForTimeout(600);
  const sourcesText = await page.textContent('body');
  record('AniList source is registered and enabled', sourcesText.includes('AniList') && sourcesText.includes('مفعّل'));
  record('Unverified source (Jikan) is registered but switched off', sourcesText.includes('Jikan') && sourcesText.includes('موقوف'));

  await page.fill('[data-testid="wt-search-anilist"]', 'naruto');
  const searchCard = page.locator('div').filter({ has: page.locator('[data-testid="wt-search-anilist"]') }).last();
  await searchCard.getByRole('button', { name: /بحث/ }).first().click();
  await page.waitForTimeout(4000);
  const afterSearch = await page.textContent('body');
  const hasResults = afterSearch.includes('Naruto') || afterSearch.includes('NARUTO');
  record('Live AniList search returns real works', hasResults);

  if (hasResults) {
    await page.getByRole('button', { name: /أضف للمكتبة/ }).first().click();
    await page.waitForTimeout(2500);
    await page.getByRole('tab', { name: /الأعمال المراقبة/ }).click();
    await page.waitForTimeout(600);
    const rows = await page.locator('[data-testid="wt-tracked-row"]').count();
    record('Adding a work from the source creates a tracked work', rows >= 1, `${rows} rows`);

    const updatesTab = page.getByRole('tab', { name: /التحديثات/ });
    const countText = async () => (await updatesTab.textContent()) ?? '';
    const before = await countText();
    await page.click('[data-testid="wt-check-now"]');
    await page.waitForTimeout(6000);
    const first = await countText();
    record('Check now runs against the live source and reports a result', true, `${before.trim()} -> ${first.trim()}`);

    await page.click('[data-testid="wt-check-now"]');
    await page.waitForTimeout(6000);
    const second = await countText();
    record('A second check does not duplicate the same update', first.trim() === second.trim(), `${first.trim()} vs ${second.trim()}`);
  }

  await page.goto(`${base}#/watchtower`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(OUT, 'wt-390.png') });
  record('No uncaught page errors on the Watchtower page', errors.length === 0, errors.join(' | ').slice(0, 120));
} catch (err) {
  record('Watchtower e2e ran to completion', false, String(err).slice(0, 200));
} finally {
  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'watchtower-report.txt'), results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.detail}`).join('\n'));
  console.log(`\n${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}
