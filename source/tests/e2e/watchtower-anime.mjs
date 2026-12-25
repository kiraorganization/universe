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
await new Promise((r) => server.listen(4181, r));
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
const base = 'http://localhost:4181/';

try {
  await page.goto(`${base}#/watchtower`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForSelector('[data-testid="wt-check-now"]', { timeout: 20000 });
  await page.getByRole('tab', { name: /المصادر/ }).click();
  await page.waitForTimeout(600);
  await page.fill('[data-testid="wt-search-anilist"]', 'naruto');
  const card = page.locator('div').filter({ has: page.locator('[data-testid="wt-search-anilist"]') }).last();
  await card.getByRole('button', { name: /بحث/ }).first().click();
  await page.waitForTimeout(4500);
  const hasResults = (await page.textContent('body'))?.includes('Naruto');
  record('AniList search returns anime from the live API', hasResults);

  if (hasResults) {
    await page.getByRole('button', { name: /أضف للمكتبة/ }).first().click();
    await page.waitForTimeout(2500);
    await page.getByRole('tab', { name: /الأعمال المراقبة/ }).click();
    await page.waitForTimeout(600);
    record('The anime is tracked after adding it', (await page.locator('[data-testid="wt-tracked-row"]').count()) >= 1);

    await page.click('[data-testid="wt-check-now"]');
    await page.waitForTimeout(7000);
    await page.getByRole('tab', { name: /التحديثات/ }).click();
    await page.waitForTimeout(800);
    const updates = await page.locator('[data-testid="wt-publish-update"]').count();
    record('A check detects new episodes and offers to add them', updates > 0, `${updates} new`);

    if (updates > 0) {
      await page.locator('[data-testid="wt-publish-update"]').first().click();
      await page.waitForTimeout(2000);
      const afterPublish = await page.textContent('body');
      record('Publishing puts the episode into the library work', (afterPublish ?? '').includes('موجود في المكتبة'));

      await page.goto(`${base}#/manga`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
      await page.waitForTimeout(1500);
      const libraryText = await page.textContent('body');
      const created = /naruto/i.test(libraryText ?? '');
      record('The work created by Watchtower appears in the manga library', created);
      if (created) {
        await page.locator('text=/naruto/i').first().click();
        await page.waitForTimeout(1800);
        const detail = (await page.textContent('body')) ?? '';
        record('The work page lists the published chapter', /حلقة|الحلقة|Chapter|فصل/i.test(detail));
      }
    }
  }
  record('No uncaught page errors in the Watchtower anime cycle', errors.length === 0, errors.join(' | ').slice(0, 120));
} catch (err) {
  record('Watchtower anime e2e ran to completion', false, String(err).slice(0, 200));
} finally {
  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'watchtower-anime-report.txt'), results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.detail}`).join('\n'));
  console.log(`\n${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}
