/**
 * First-run setup must never present an empty library as if it were real.
 * Two scenarios on a clean context against the local build:
 *  A) toBlob returns null (older Safari / WebView): the fallback encoder must still seed.
 *  B) every encoder fails: the library must NOT say "empty"; it must show the error with retry.
 */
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
  res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4175, r));

const browser = await chromium.launch();
const results = [];

async function scenario(name, initScript, shotName) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await ctx.addInitScript(initScript);
  await page.goto('http://localhost:4175/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  await page.screenshot({ path: path.join(OUT, `${shotName}.png`) });
  const state = await page.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, ' '),
    errorCard: !!document.querySelector('[data-testid="seed-error"]'),
    retry: !!document.querySelector('[data-testid="seed-retry"]'),
  }));
  const works = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('kira-universe');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('works')) return resolve(-1);
          const c = db.transaction('works', 'readonly').objectStore('works').count();
          c.onsuccess = () => resolve(c.result);
          c.onerror = () => resolve(-3);
        };
        req.onerror = () => resolve(-2);
      }),
  );
  results.push({ name, works, ...state, logs });
  await ctx.close();
}

await scenario(
  'A: toBlob returns null (fallback encoder must seed)',
  () => {
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      setTimeout(() => cb(null), 0);
    };
  },
  'fix-A-toblob-null',
);

await scenario(
  'B: every encoder fails (error must be visible, not an empty library)',
  () => {
    HTMLCanvasElement.prototype.toBlob = function (cb) {
      setTimeout(() => cb(null), 0);
    };
    HTMLCanvasElement.prototype.toDataURL = function () {
      throw new Error('encoding unavailable');
    };
  },
  'fix-B-no-encoder',
);

// C: WebView-like user agent with a small storage quota
await scenario(
  'C: WebView-like UA still seeds',
  () => {
    Object.defineProperty(navigator, 'userAgent', {
      get: () => 'Mozilla/5.0 (Linux; Android 11; SM-A115F Build/RP1A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110 Mobile Safari/537.36 Telegram-Android/10.2',
    });
  },
  'fix-C-webview-ua',
);

const A = results[0];
const B = results[1];
const C = results[2];
const checks = [
  { name: 'A · fallback encoder still seeds 4 works', ok: A.works === 4, detail: `works=${A.works}` },
  { name: 'A · no error card shown', ok: !A.errorCard, detail: String(A.errorCard) },
  { name: 'B · library does NOT claim it is empty', ok: !B.text.includes('لسه فاضية') && !B.text.includes('مفيش أعمال'), detail: B.text.slice(0, 80) },
  { name: 'B · error card with retry is visible', ok: B.errorCard && B.retry, detail: `card=${B.errorCard} retry=${B.retry}` },
  { name: 'B · the failure is logged, not swallowed', ok: B.logs.some((l) => l.includes('could not be prepared')), detail: B.logs.filter((l) => l.includes('could not')).slice(0, 1).join('') },
  { name: 'C · WebView-like UA seeds 4 works', ok: C.works === 4, detail: `works=${C.works}` },
];

for (const check of checks) console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}${check.detail ? ' — ' + check.detail : ''}`);
fs.writeFileSync(path.join(OUT, 'seed-failure-report.json'), JSON.stringify({ checks, results }, null, 2));
await browser.close();
server.close();
if (checks.some((c) => !c.ok)) process.exitCode = 1;
