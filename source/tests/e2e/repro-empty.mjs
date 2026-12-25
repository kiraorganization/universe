import fs from 'node:fs';
import { chromium } from 'playwright';

const OUT = 'tests/.artifacts';
const URL = 'https://kiraorganization.github.io/universe/';
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[console:${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));

async function snapshot(tag) {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/repro-${tag}.png` });
  const state = await page.evaluate(async () => {
    const bodyText = document.body.innerText.replace(/\s+/g, ' ').slice(0, 300);
    let dbs = [];
    try { dbs = await indexedDB.databases(); } catch (e) { dbs = ['databases() unsupported']; }
    let counts = null;
    try {
      counts = await new Promise((resolve) => {
        const req = indexedDB.open('kira-universe');
        req.onerror = () => resolve('open-error');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('works')) return resolve('no-works-store');
          const tx = db.transaction('works', 'readonly');
          const c = tx.objectStore('works').count();
          c.onsuccess = () => resolve(c.result);
          c.onerror = () => resolve('count-error');
        };
      });
    } catch (e) { counts = String(e); }
    const seedFlag = await new Promise((resolve) => {
      try {
        const req = indexedDB.open('kira-universe');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('app_settings')) return resolve('no-settings-store');
          const tx = db.transaction('app_settings', 'readonly');
          const g = tx.objectStore('app_settings').get('app.demoSeeded.v1');
          g.onsuccess = () => resolve(g.result ? JSON.stringify(g.result.value) : 'unset');
          g.onerror = () => resolve('get-error');
        };
        req.onerror = () => resolve('open-error');
      } catch (e) { resolve(String(e)); }
    });
    return { bodyText, dbs, worksCount: counts, seedFlag, hasSW: !!navigator.serviceWorker?.controller };
  });
  return { tag, ...state };
}

const report = [];
await page.goto(URL, { waitUntil: 'domcontentloaded' });
report.push(await snapshot('1-first-load'));
await page.reload({ waitUntil: 'domcontentloaded' });
report.push(await snapshot('2-after-reload'));
await page.close();
const page2 = await context.newPage();
page2.on('console', (m) => logs.push(`[p2 console:${m.type()}] ${m.text()}`));
page2.on('pageerror', (e) => logs.push(`[p2 pageerror] ${e.message}`));
await page2.goto(URL, { waitUntil: 'domcontentloaded' });
await page2.waitForTimeout(2500);
await page2.screenshot({ path: `${OUT}/repro-3-new-page.png` });
const third = await page2.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 200));
report.push({ tag: '3-new-page', bodyText: third });

fs.writeFileSync(`${OUT}/repro-report.json`, JSON.stringify({ report, logs }, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log('--- logs ---');
console.log(logs.join('\n') || '(none)');
await browser.close();
