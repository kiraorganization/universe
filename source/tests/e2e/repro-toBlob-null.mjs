import { chromium } from 'playwright';
const OUT = 'tests/.artifacts';
const URL = 'https://kiraorganization.github.io/universe/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
// Simulate a browser whose canvas cannot encode (Safari/WebView class of failure):
await ctx.addInitScript(() => {
  const orig = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
    if (String(type).includes('webp')) return cb(null);
    return orig.call(this, cb, type, q);
  };
});
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
await page.screenshot({ path: `${OUT}/repro-toblob-null.png` });
const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 220));
const works = await page.evaluate(() => new Promise((r) => {
  const req = indexedDB.open('kira-universe');
  req.onsuccess = () => { const db = req.result; const c = db.transaction('works', 'readonly').objectStore('works').count(); c.onsuccess = () => r(c.result); };
  req.onerror = () => r(-1);
}));
console.log('works in DB:', works);
console.log('visible text:', text);
console.log('console:', logs.join(' | ') || '(none)');
await browser.close();
