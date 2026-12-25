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
await new Promise((r) => server.listen(4175, r));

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
const base = 'http://localhost:4175/';

async function importText(file, mode = 'text') {
  await page.goto(`${base}#/import`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.click(`[data-testid="import-mode-${mode}"]`);
  await page.waitForTimeout(300);
  await page.setInputFiles('[data-testid="import-file-input"]', file);
  await page.waitForTimeout(400);
  await page.click('[data-testid="import-confirm"]');
  await page.waitForTimeout(2500);
}

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(800);

  await importText('tests/fixtures/novel-mixed.txt');
  const resultText = await page.textContent('body');
  record('Importing a text file reports what was imported', resultText.includes('تم استيراد المستند'));

  await page.goto(`${base}#/novels`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(900);
  const novelsText = await page.textContent('body');
  record('The novel appears in the novels library', novelsText.includes('novel-mixed'));

  await page.click('text=novel-mixed');
  await page.waitForTimeout(1200);
  const detail = await page.textContent('body');
  record('Work detail lists the imported chapters', detail.includes('الفصل الأول') || detail.includes('فصل'));

  await page.click('text=الفصل الأول');
  await page.waitForSelector('[data-testid="doc-reader"]', { timeout: 15000 });
  await page.waitForTimeout(1200);
  const content = await page.textContent('[data-testid="doc-content"]');
  record('Novel reader shows the chapter text', (content ?? '').includes('KIRA Universe'));
  record('Mixed Arabic + English + numbers render in one chapter', (content ?? '').includes('2026') && (content ?? '').includes('English'));
  const dir = await page.getAttribute('[data-testid="doc-content"]', 'dir');
  record('Arabic chapter is laid out RTL', dir === 'rtl', String(dir));

  const sizeBefore = await page.textContent('[data-testid="doc-chapter-title"]');
  await page.click('[data-testid="doc-settings"]');
  await page.click('[data-testid="doc-font-inc"]');
  await page.click('[data-testid="doc-font-inc"]');
  const fontSize = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="doc-content"]')).fontSize);
  record('Font size control changes the reading size', fontSize === '21px', fontSize);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="doc-content"]', { timeout: 15000 });
  await page.waitForTimeout(900);
  const fontSizeAfter = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="doc-content"]')).fontSize);
  record('Reading settings survive a reload', fontSizeAfter === '21px', fontSizeAfter);

  await page.locator('[data-testid="doc-next"]').click({ force: true });
  await page.waitForTimeout(1200);
  const second = await page.textContent('[data-testid="doc-chapter-title"]');
  record('Next chapter opens inside the app without a reload', second !== sizeBefore, `${sizeBefore} -> ${second}`);

  await page.click('[data-testid="doc-bookmark"]');
  await page.click('[data-testid="doc-notes"]');
  await page.fill('[data-testid="doc-note-input"]', 'ملاحظة اختبار');
  await page.click('[data-testid="doc-note-save"]');
  await page.waitForTimeout(700);
  const notesText = await page.textContent('[data-testid="doc-notes-panel"]');
  record('Bookmark and note are saved for the chapter', (notesText ?? '').includes('ملاحظة اختبار'));

  await page.screenshot({ path: path.join(OUT, 'doc-reader-390.png') });

  await importText('tests/fixtures/book-sample.epub', 'epub');
  await page.goto(`${base}#/novels`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(900);
  record('EPUB imports into chapters', (await page.textContent('body'))?.includes('book-sample') ?? false);

  record('No uncaught page errors in the document flow', errors.length === 0, errors.join(' | ').slice(0, 150));
} catch (err) {
  record('Document e2e ran to completion', false, String(err).slice(0, 220));
} finally {
  await browser.close();
  server.close();
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'document-report.txt'), results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${r.detail}`).join('\n'));
  console.log(`\n${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}
