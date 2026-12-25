// Layout audit: horizontal overflow + clipped text + switch geometry, across routes and viewports.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const DIST = path.join(process.cwd(), 'dist');
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html' : 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4191, r));

const routes = [
  ['home', '#/'], ['manga', '#/manga'], ['manhwa', '#/manhwa'], ['novels', '#/novels'],
  ['anime', '#/anime'], ['watchtower', '#/watchtower'], ['library', '#/library'],
  ['search', '#/search'], ['import', '#/import'], ['settings', '#/settings'],
];

const b = await chromium.launch();
let problems = 0;
for (const [w, h, tag] of [[390, 844, 'mobile'], [1280, 900, 'desktop']]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  for (const [name, hash] of routes) {
    await p.goto('http://localhost:4191/' + hash, { waitUntil: 'domcontentloaded' });
    if (await p.locator('[data-testid=language-gate]').count()) await p.locator('[data-testid=lang-both]').click();
    await p.waitForTimeout(700);
    const out = await p.evaluate((vw) => {
      const issues = [];
      const de = document.documentElement;
      if (de.scrollWidth > vw + 1) issues.push(`page overflow: scrollWidth ${de.scrollWidth} > ${vw}`);
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed') continue;
        // element sticking out of the viewport horizontally
        if (r.right > vw + 1 || r.left < -1) {
          const cls = (el.className || '').toString().slice(0, 60);
          issues.push(`out-of-viewport <${el.tagName.toLowerCase()}> left=${Math.round(r.left)} right=${Math.round(r.right)} "${(el.textContent || '').trim().slice(0, 24)}" ${cls}`);
        }
        // text clipped inside its own box (ellipsis / overflow hidden without scroll)
        if (el.children.length === 0 && (el.textContent || '').trim().length > 0) {
          if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis') {
            issues.push(`clipped text "${(el.textContent || '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
          }
        }
      }
      // switches
      const sw = [...document.querySelectorAll('[role=switch]')].map((s) => {
        const t = s.getBoundingClientRect();
        const k = s.firstElementChild ? s.firstElementChild.getBoundingClientRect() : null;
        return { track: [Math.round(t.width), Math.round(t.height)], knob: k ? [Math.round(k.width), Math.round(k.height)] : null,
          knobInside: k ? k.left >= t.left - 0.5 && k.right <= t.right + 0.5 && k.top >= t.top - 0.5 && k.bottom <= t.bottom + 0.5 : null };
      });
      return { issues: [...new Set(issues)].slice(0, 12), switches: sw };
    }, w);
    if (out.issues.length) { problems += out.issues.length; console.log(`\n[${tag}] ${name}`); out.issues.forEach((i) => console.log('  - ' + i)); }
    if (out.switches.length && (name === 'settings')) console.log(`[${tag}] switches:`, JSON.stringify(out.switches));
  }
  await ctx.close();
}
console.log(`\nTOTAL ISSUES: ${problems}`);
await b.close(); server.close();
