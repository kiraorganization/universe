/**
 * The hourly external check.
 *
 * It opens chapters the way a reader would - a plain GET with a cache-buster,
 * against the published page host - and records what came back. The point is to
 * catch a dead chapter before a reader finds it, so the report says which URL
 * failed and how many runs in a row it has failed, instead of a count.
 *
 * curl, not a library: pages.dev answers 403 to some HTTP clients even for pages
 * that are fine, and a check that cries wolf is worse than no check.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const CHAPTERS = process.env.CHAPTERS || 'chapters.json';
const OUT_DIR = process.env.OUT_DIR || 'verify';
const SAMPLE = Number(process.env.SAMPLE || 40);
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const data = JSON.parse(readFileSync(CHAPTERS, 'utf8'));

/** Every chapter we publish pages for, as one flat list. */
const all = [];
for (const [id, entry] of Object.entries(data)) {
  const pages = entry?.pages ?? {};
  for (const [n, list] of Object.entries(pages)) {
    if (Array.isArray(list) && list.length >= 2 && list[0]) all.push({ id, n, url: list[0] });
  }
}
all.sort((a, b) => (a.id + a.n).localeCompare(b.id + b.n));

// A rotating window, so an hourly run covers a different slice each hour and the
// whole catalogue is walked over a day rather than the same forty forever.
const hour = Math.floor(Date.now() / 3600000);
const start = all.length ? (hour * SAMPLE) % all.length : 0;
const sample = [];
for (let i = 0; i < Math.min(SAMPLE, all.length); i += 1) sample.push(all[(start + i) % all.length]);

function check(url) {
  const bust = `${url}${url.includes('?') ? '&' : '?'}verify=${Date.now()}`;
  try {
    const out = execFileSync(
      'curl',
      ['-sS', '-o', '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-A', UA, '--max-time', '25', bust],
      { encoding: 'utf8' },
    ).trim();
    const [status, type, size] = out.split(' ');
    return { status: Number(status), type, size: Number(size) };
  } catch (err) {
    return { status: 0, type: 'curl-error', size: 0, error: String(err.message || err).slice(0, 120) };
  }
}

const previousPath = `${OUT_DIR}/latest.json`;
const previous = existsSync(previousPath) ? JSON.parse(readFileSync(previousPath, 'utf8')) : null;
const previousFails = new Set((previous?.failed ?? []).map((f) => f.url));

const results = sample.map((row) => ({ ...row, ...check(row.url) }));
const failed = results
  .filter((r) => r.status !== 200 || !String(r.type).startsWith('image/') || r.size < 1000)
  .map((r) => ({ id: r.id, n: r.n, url: r.url, status: r.status, type: r.type, size: r.size, again: previousFails.has(r.url) }));

const report = {
  at: new Date().toISOString(),
  checked: results.length,
  ok: results.length - failed.length,
  failed,
  repeats: failed.filter((f) => f.again).length,
};

if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(previousPath, JSON.stringify(report, null, 2), 'utf8');
const line = `${report.at} checked=${report.checked} ok=${report.ok} failed=${failed.length} repeats=${report.repeats}\n`;
writeFileSync(`${OUT_DIR}/history.log`, (existsSync(`${OUT_DIR}/history.log`) ? readFileSync(`${OUT_DIR}/history.log`, 'utf8') : '') + line, 'utf8');

console.log(line.trim());
for (const f of failed.slice(0, 20)) console.log(`  ${f.id} ch${f.n} ${f.status} ${f.type} ${f.size}B ${f.again ? '(again)' : ''} ${f.url}`);
