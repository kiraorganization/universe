import { chromium } from 'playwright';
const OUT = 'tests/.artifacts';
const URL = 'https://kiraorganization.github.io/universe/';
const browser = await chromium.launch();
for (const [tag, hash] of [['library', '#/library'], ['manga', '#/manga']]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(URL + hash, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${OUT}/repro-section-${tag}.png` });
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 260));
  console.log(tag, '=>', text);
  await ctx.close();
}
await browser.close();
