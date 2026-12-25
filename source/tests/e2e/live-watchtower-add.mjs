// Live check on the deployed site: Watchtower -> search AniList -> add the work
// -> the work shows up in the anime library. Runs against the real URL.
import { chromium } from 'playwright';

const URL = 'https://kiraorganization.github.io/universe/';
const OUT = 'tests/.artifacts';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => errors.push(String(e)));

await p.goto(URL, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('kira-universe'); r.onsuccess = r.onerror = r.onblocked = () => res(1); }));
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);

await p.goto(URL + '#/watchtower', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.getByRole('tab', { name: /المصادر/ }).click();
await p.waitForTimeout(600);
await p.fill('[data-testid=wt-search-anilist]', 'Frieren');
await p.waitForTimeout(200);
await p.getByTestId('wt-search-anilist').press('Enter').catch(() => {});
await p.locator('[data-testid=wt-search-anilist]').locator('xpath=following-sibling::button[1]').click();
await p.waitForTimeout(6000);
const rows = await p.locator('[data-testid=wt-link-result]').count();
console.log('search results:', rows);
await p.screenshot({ path: `${OUT}/live-wt-search.png` });
if (rows > 0) {
  await p.locator('[data-testid=wt-link-result]').first().click();
  await p.waitForTimeout(4000);
  await p.screenshot({ path: `${OUT}/live-wt-after-add.png` });
}
const added = await p.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('kira-universe'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = await new Promise((res, rej) => { const t = db.transaction('works','readonly'); const q = t.objectStore('works').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  return all.map((w) => `${w.type}: ${w.title}`);
});
console.log('works now:', JSON.stringify(added));
await p.goto(URL + '#/anime', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2000);
await p.screenshot({ path: `${OUT}/live-anime-after-add.png` });
console.log('errors:', errors.length ? errors.slice(0, 3) : 'none');
await b.close();
