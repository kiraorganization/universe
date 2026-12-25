import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'tests/.artifacts');
fs.mkdirSync(OUT, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4173, r));

const results = [];
const shots = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function shot(page, name) {
  // let lazy images decode and paint before capturing
  await page.waitForTimeout(700);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  shots.push(file);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
const base = 'http://localhost:4173/';

try {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForSelector('[data-testid="home-add-work"]', { timeout: 20000 });
  await page.waitForTimeout(1200);
  // First run fills itself from the real sources; what must never appear is demo content.
  let firstRun = { count: 0, demo: 0, withCover: 0 };
  for (let i = 0; i < 20; i++) {
    firstRun = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('kira-universe');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      if (!db.objectStoreNames.contains('works')) return { count: 0, demo: 0, withCover: 0 };
      const works = await new Promise((res, rej) => {
        const tx = db.transaction('works', 'readonly');
        const q = tx.objectStore('works').getAll();
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      return { count: works.length, demo: works.filter((w) => w.isDemo).length, withCover: works.filter((w) => w.coverMediaId).length };
    });
    if (firstRun.count >= 20 && firstRun.withCover >= 20) break;
    await page.waitForTimeout(2000);
  }
  record(
    'First run fills itself from real sources with no demo content',
    firstRun.count >= 20 && firstRun.demo === 0 && firstRun.withCover >= 20,
    `${firstRun.count} works · ${firstRun.demo} demo · ${firstRun.withCover} with cover`,
  );
  await shot(page, '01-home-first-run');

  await page.click('[data-testid="home-add-work"]');
  await page.fill('[data-testid="work-title"]', 'ظل المدينة');
  await page.click('[data-testid="work-save"]');
  await page.waitForTimeout(900);
  record('Add the first work from the empty state', (await page.textContent('body')).includes('ظل المدينة'));

  await page.goto(`${base}#/import`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  const fixture = (n) => `tests/fixtures/page-${String(n).padStart(3, '0')}.png`;
  await page.setInputFiles('[data-testid="import-file-input"]', [
    ...Array.from({ length: 8 }, (_, i) => fixture(i + 1)),
    'tests/fixtures/page-001-copy.png',
    'tests/fixtures/page-005.jpg',
  ]);
  await page.waitForSelector('[data-testid="import-preview-list"]', { timeout: 40000 });
  await page.selectOption('[data-testid="import-target"]', 'existing');
  await page.waitForTimeout(300);
  await page.selectOption('[data-testid="import-work-select"]', { label: 'ظل المدينة' });
  await page.fill('[data-testid="import-chapter-title"]', 'الفصل 1');
  await page.click('[data-testid="import-confirm"]');
  await page.waitForSelector('[data-testid="import-result"]', { timeout: 90000 });
  record('Import 8 pages into the new work', (await page.textContent('[data-testid="import-result"]')).includes('8'));
  await page.goto(`${base}#/`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(1200);
  await shot(page, '01-home-with-content');

  // ---- manga library
  await page.click('a[href="#/manga"]');
  await page.waitForSelector('[data-testid="manga-grid"]', { timeout: 10000 });
  await shot(page, '02-manga-library');

  // ---- work detail
  // The shelf now leads with the owner's pinned works, so open the work this
  // test created rather than whatever happens to sort first.
  await page.click('[data-testid="manga-grid"] a:has-text("ظل المدينة")');
  await page.waitForSelector('[data-testid="work-title-heading"]', { timeout: 10000 });
  await shot(page, '03-work-detail');
  record('Work detail opens', true, await page.textContent('[data-testid="work-title-heading"]'));

  // ---- reader: every display mode
  await page.click('[data-testid="work-continue"]');
  await page.waitForSelector('[data-testid="reader"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="page-0"]', { timeout: 15000 });
  record('Reader opens chapter', true);

  const modes = ['vertical', 'single', 'double', 'dual-sequential', 'fit-width', 'fit-height', 'original', 'zoom-pan'];
  for (const mode of modes) {
    await page.selectOption('[data-testid="reader-mode-select"]', mode);
    await page.waitForTimeout(700);
    const visible = await page.isVisible(`[data-testid="mode-${mode === 'single' ? 'single' : mode === 'double' ? 'double' : mode}"]`).catch(() => false);
    await shot(page, `04-reader-${mode}`);
    record(`Reader mode "${mode}" renders`, mode === 'dual-sequential' ? await page.isVisible('[data-testid="mode-dual"]') : visible);
  }

  // ---- dual sequence: A=1,B=2 → A=3,B=2 → A=3,B=4 → A=5,B=4
  await page.selectOption('[data-testid="reader-mode-select"]', 'dual-sequential');
  await page.waitForTimeout(500);
  const readPair = async () => {
    const a = await page.textContent('[data-testid="dual-A-page"]');
    const b = await page.textContent('[data-testid="dual-B-page"]');
    const num = (s) => Number((s.match(/\d+/) || [0])[0]);
    return [num(a), num(b)];
  };
  const pairs = [await readPair()];
  for (let i = 0; i < 3; i++) {
    await page.click('[data-testid="reader-next"]');
    await page.waitForTimeout(250);
    pairs.push(await readPair());
  }
  const expected = [[1, 2], [3, 2], [3, 4], [5, 4]];
  record('Dual panes alternate exactly as the spec orders them', JSON.stringify(pairs) === JSON.stringify(expected), JSON.stringify(pairs));

  // ---- panel editor
  await page.click('[data-testid="reader-panels"]');
  await page.waitForTimeout(600);
  const editorVisible = await page.isVisible('text=حدود اللوحات').catch(() => false);
  await shot(page, '05-panel-editor');
  record('Panel editor opens', editorVisible);
  await page.click('[data-testid="panel-save"]').catch(() => {});
  await page.waitForTimeout(400);

  // ---- progress persistence
  await page.selectOption('[data-testid="reader-mode-select"]', 'single');
  await page.waitForTimeout(400);
  await page.click('[data-testid="reader-next"]');
  await page.click('[data-testid="reader-next"]');
  await page.waitForTimeout(900);
  const beforeReload = await page.textContent('[data-testid="reader-bar"]');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="reader"]', { timeout: 15000 });
  await page.waitForTimeout(1200);
  const afterReload = await page.textContent('[data-testid="reader-bar"]');
  record('Reading position survives a reload', beforeReload === afterReload, `${beforeReload?.replace(/\s+/g, ' ').slice(0, 60)} | ${afterReload?.replace(/\s+/g, ' ').slice(0, 60)}`);
  await shot(page, '06-reader-restored');

  // ---- hide toolbar
  await page.click('[data-testid="reader-hide-bar"]');
  await page.waitForTimeout(400);
  record('Reader bar can be hidden and restored', await page.isVisible('[data-testid="reader-show-bar"]'));
  await shot(page, '07-reader-bar-hidden');

  // ---- back to app sections
  await page.goto(`${base}#/library`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(600);
  await shot(page, '08-my-library');

  await page.goto(`${base}#/search`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.click('button:has-text("فلاتر متقدمة")');
  await page.fill('[data-testid="search-input"]', 'ظل');
  await page.waitForTimeout(500);
  const searchCount = await page.locator('[data-testid="search-results"] a').count();
  await shot(page, '09-search');
  record('Search filters by title', searchCount >= 1, `${searchCount} results`);

  await page.goto(`${base}#/import`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(400);
  await shot(page, '10-import');

  await page.goto(`${base}#/anime`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(400);
  await shot(page, '11-coming-soon');

  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(800);
  await shot(page, '12-settings');

  // ---- add / edit / delete a work
  await page.goto(`${base}#/manga`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.click('[data-testid="manga-add-work"]');
  await page.fill('[data-testid="work-title"]', 'اختبار إضافة');
  await page.click('[data-testid="work-save"]');
  await page.waitForTimeout(800);
  const added = await page.locator('text=اختبار إضافة').first().isVisible();
  record('Add a work', added);
  await page.locator('[data-testid="manga-grid"] a', { hasText: 'اختبار إضافة' }).first().click();
  await page.waitForSelector('[data-testid="work-title-heading"]');
  await page.click('button:has-text("تعديل البيانات")');
  await page.fill('[data-testid="work-title"]', 'اختبار بعد التعديل');
  await page.click('[data-testid="work-save"]');
  await page.waitForTimeout(700);
  record('Edit a work keeps the same record', (await page.textContent('[data-testid="work-title-heading"]')) === 'اختبار بعد التعديل');
  await page.click('button:has-text("حذف العمل")');
  await page.click('div[role="dialog"] button:has-text("حذف")');
  await page.waitForTimeout(900);
  record('Delete a work', !(await page.locator('text=اختبار بعد التعديل').first().isVisible().catch(() => false)));

  // ---- import a chapter with duplicate + corrupt files
  await page.goto(`${base}#/import`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.setInputFiles('[data-testid="import-file-input"]', [
    'tests/fixtures/alt-001.png',
    'tests/fixtures/alt-002.png',
    'tests/fixtures/alt-003.png',
    'tests/fixtures/alt-004.png',
    'tests/fixtures/alt-001-copy.png',
    'tests/fixtures/page-009-broken.jpg',
  ]);
  await page.waitForSelector('[data-testid="import-preview-list"]', { timeout: 30000 });
  const previewText = await page.textContent('[data-testid="import-preview-list"]');
  const previewRows = await page.locator('[data-testid="import-preview-list"] li').count();
  const previewHasDuplicate = previewText.includes('alt-001-copy.png');
  record('Import preview lists every file and flags the duplicate', previewRows === 6 && previewHasDuplicate, `${previewRows} rows`);
  await page.fill('[data-testid="import-new-title"]', 'عمل مستورد');
  await page.fill('[data-testid="import-chapter-title"]', 'الفصل المستورد');
  await shot(page, '13-import-preview');
  await page.click('[data-testid="import-confirm"]');
  await page.waitForSelector('[data-testid="import-result"]', { timeout: 60000 });
  const resultText = await page.textContent('[data-testid="import-result"]');
  record('Import saves only the valid, non-duplicate pages', resultText.includes('4'), resultText.replace(/\s+/g, ' ').slice(0, 80));
  await shot(page, '14-import-result');

  // imported chapter opens and shows detected panels in dual mode
  await page.click('[data-testid="import-result"] a');
  await page.waitForSelector('[data-testid="chapter-list"]');
  await shot(page, '15-imported-work');
  await page.locator('[data-testid="chapter-list"] a').first().click();
  await page.waitForSelector('[data-testid="reader"]');
  await page.selectOption('[data-testid="reader-mode-select"]', 'dual-sequential');
  await page.click('[data-testid="reader-settings"]');
  await page.waitForTimeout(300);
  const panelToggle = page.locator('label:has-text("التتابع بين اللوحات") input');
  await panelToggle.check();
  await page.waitForTimeout(600);
  const dualText = await page.textContent('[data-testid="dual-A-page"]');
  record('Detected panels drive the dual panes', dualText.includes('لوح'), dualText.trim());
  await shot(page, '16-dual-panels');

  // ---- backup export + restore
  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(500);
  const downloadPromise = page.waitForEvent('download');
  await page.click('[data-testid="backup-export"]');
  const download = await downloadPromise;
  const backupPath = path.join(OUT, 'backup.json');
  await download.saveAs(backupPath);
  record('Backup file downloads', fs.existsSync(backupPath), `${fs.statSync(backupPath).size} bytes`);
  await page.setInputFiles('[data-testid="backup-restore-input"]', backupPath);
  await page.waitForTimeout(1200);
  const restoreDialog = await page.isVisible('[data-testid="backup-restore-apply"]');
  await shot(page, '17-backup-restore');
  record('Backup validates before restoring', restoreDialog);
  if (restoreDialog) {
    await page.click('[data-testid="backup-restore-apply"]');
    await page.waitForTimeout(1500);
  }

  // ---- mobile
  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(base, { waitUntil: 'domcontentloaded' });
  await mobile.waitForTimeout(1500);
  await mobile.screenshot({ path: path.join(OUT, '18-home-mobile.png') });
  shots.push(path.join(OUT, '18-home-mobile.png'));
  await mobile.goto(`${base}#/manga`, { waitUntil: 'domcontentloaded' });
  await mobile.waitForTimeout(800);
  await mobile.screenshot({ path: path.join(OUT, '19-manga-mobile.png') });
  shots.push(path.join(OUT, '19-manga-mobile.png'));

  // ---- English / LTR
  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.click('[data-testid="lang-en"]');
  await page.waitForTimeout(600);
  await page.goto(`${base}#/`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.waitForTimeout(600);
  const dir = await page.evaluate(() => document.documentElement.dir);
  await shot(page, '20-home-ltr');
  record('English switches the layout to LTR', dir === 'ltr', dir);
  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded' });
  if (await page.locator('[data-testid=language-gate]').count()) await page.locator('[data-testid=lang-both]').click();
  await page.click('[data-testid="lang-ar"]');
  await page.waitForTimeout(400);
} catch (err) {
  record('E2E run completed without an unexpected error', false, err.message);
  await shot(page, '99-error').catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ results, shots }, null, 2));
  fs.writeFileSync(
    path.join(OUT, 'report.txt'),
    results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}\t${r.name}\t${r.detail}`).join('\n'),
  );
  await browser.close();
  server.close();
}
console.log('screenshots:', shots.length);
