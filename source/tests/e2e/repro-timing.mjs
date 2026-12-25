import { chromium } from 'playwright';
const OUT = 'tests/.artifacts';
const URL = 'https://kiraorganization.github.io/universe/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const t0 = Date.now();
await page.goto(URL, { waitUntil: 'domcontentloaded' });

const samples = [];
for (const delay of [0, 150, 400, 900, 1600, 3000, 6000]) {
  const target = t0 + delay;
  const wait = target - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 120));
  const count = await page.evaluate(() => new Promise((resolve) => {
    const r = indexedDB.open('kira-universe');
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('works')) return resolve(-1);
      const c = db.transaction('works', 'readonly').objectStore('works').count();
      c.onsuccess = () => resolve(c.result);
    };
    r.onerror = () => resolve(-2);
  }));
  samples.push({ ms: Date.now() - t0, works: count, emptyMsg: text.includes('لسه فاضية'), text: text.slice(0, 80) });
}
await page.screenshot({ path: `${OUT}/repro-early.png` });
console.log(JSON.stringify(samples, null, 2));
await browser.close();
