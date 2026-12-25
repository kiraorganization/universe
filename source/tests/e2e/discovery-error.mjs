// Failure path: with the sources unreachable, the first screen must say so and
// offer a retry button instead of a silent empty library.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:4199';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
await p.route('**://graphql.anilist.co/**', (r) => r.abort());
await p.route('**://api.mangadex.org/**', (r) => r.abort());
await p.route('**://uploads.mangadex.org/**', (r) => r.abort());
await p.route('**://s4.anilist.co/**', (r) => r.abort());
await p.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(9000);
const hasRetry = await p.locator('[data-testid=discovery-retry]').count();
const text = await p.locator('[data-testid=discovery-banner]').innerText().catch(() => '');
console.log('retry button:', hasRetry, '| banner:', text.replace(/\n+/g, ' / ').slice(0, 160));
await p.screenshot({ path: 'tests/.artifacts/discover-error.png' });
await b.close();
