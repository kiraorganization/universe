import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
const DIST = path.join(process.cwd(), 'dist');
const server = http.createServer((req, res) => {
  let f = path.join(DIST, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(4176, r));
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 900 } });
p.on('console', (m) => { if (m.type() !== 'log') console.log('[console]', m.text().slice(0, 200)); });
await p.goto('http://localhost:4176/#/import', { waitUntil: 'domcontentloaded' });
await p.setInputFiles('[data-testid="import-file-input"]', ['tests/fixtures/alt-001.png', 'tests/fixtures/alt-002.png']);
await p.waitForSelector('[data-testid="import-preview-list"]', { timeout: 30000 });
await p.fill('[data-testid="import-new-title"]', 'diag');
await p.click('[data-testid="import-confirm"]');
await p.waitForSelector('[data-testid="import-result"]', { timeout: 60000 });
const info = await p.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('kira-universe');
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction('pages', 'readonly');
    const all = tx.objectStore('pages').getAll();
    all.onsuccess = () => resolve(all.result.map((row) => ({ w: row.width, h: row.height, panels: row.panels ? row.panels.length : 0 })));
  };
}));
console.log('pages:', JSON.stringify(info));
await b.close(); server.close();
