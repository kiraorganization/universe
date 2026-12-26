#!/usr/bin/env node
/**
 * Puts the home page's crawlable text back into index.html on every deploy.
 *
 * The app's build is staged into incoming/ and applied by apply-incoming.mjs,
 * which replaces index.html with the build's own copy. That copy is an empty
 * <div id="root"></div>, so without this step the published home page has no
 * text for a search engine to read, and the site disappears from search.
 *
 * home-text.html holds the text and its small style block. The work links in it
 * are chosen here, at deploy time, from sitemap.xml and chapters.json: only works
 * that actually serve chapters, spread across the site's sections, so the list
 * never rots and never sends a reader to an empty work page.
 *
 * After injecting, the page is checked: if it has fewer than MIN_TEXT_CHARS of
 * visible text, the deploy fails instead of publishing an empty page.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const MIN_TEXT_CHARS = 400;
const WANT_LINKS = 24;
const SECTIONS = ['manhwa', 'manhua', 'novel', 'comic'];
const ROOT = process.argv[2] || '.';
const indexPath = path.join(ROOT, 'index.html');
const fragmentPath = path.join(ROOT, 'home-text.html');
const sitemapPath = path.join(ROOT, 'sitemap.xml');
const chaptersPath = path.join(ROOT, 'chapters.json');

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function evenSpread(list, count) {
  if (list.length <= count) return list.slice();
  const out = [];
  const step = list.length / count;
  for (let i = 0; i < count; i++) out.push(list[Math.floor(i * step)]);
  return out;
}

// --- choose the works ------------------------------------------------------
async function chooseWorks() {
  if (!existsSync(sitemapPath) || !existsSync(chaptersPath)) {
    console.warn('inject-home-text: sitemap.xml or chapters.json is missing — publishing the text without work links.');
    return { total: 0, picked: [] };
  }
  const sitemap = await readFile(sitemapPath, 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => m[1].trim())
    .filter((u) => u.includes('/manga/'));

  const chapters = JSON.parse(await readFile(chaptersPath, 'utf8'));
  const byWorkId = new Map();
  const byKey = new Map();
  for (const [key, row] of Object.entries(chapters)) {
    if (!row || typeof row !== 'object') continue;
    byKey.set(key, row);
    if (row.work_id) byWorkId.set(row.work_id, row);
  }

  const bySection = new Map();
  for (const url of urls) {
    const slug = url.replace(/\/+$/, '').split('/').pop();
    const row = byWorkId.get(slug) || byKey.get(slug);
    if (!row) continue;
    const served = Array.isArray(row.chapters) ? row.chapters.length : 0;
    if (served < 1) continue;
    const section = SECTIONS.includes(row.kind) ? row.kind : 'other';
    if (!bySection.has(section)) bySection.set(section, []);
    bySection.get(section).push({ url, title: row.title || slug, section, served });
  }

  const perSection = Math.ceil(WANT_LINKS / SECTIONS.length);
  const picked = [];
  for (const section of SECTIONS) {
    const list = bySection.get(section) || [];
    picked.push(...evenSpread(list, perSection));
  }
  // top up from anything left, still chapter-serving, still spread
  if (picked.length < WANT_LINKS) {
    const taken = new Set(picked.map((p) => p.url));
    const rest = [...bySection.values()].flat().filter((w) => !taken.has(w.url));
    picked.push(...evenSpread(rest, WANT_LINKS - picked.length));
  }
  // interleave the sections so the list is not 6 of one kind in a row
  const buckets = SECTIONS.map((s) => picked.filter((p) => p.section === s));
  const mixed = [];
  let added = true;
  while (mixed.length < picked.length && added) {
    added = false;
    for (const bucket of buckets) {
      const next = bucket.shift();
      if (next) { mixed.push(next); added = true; }
      if (mixed.length >= WANT_LINKS) break;
    }
  }
  return { total: urls.length, picked: mixed.slice(0, WANT_LINKS) };
}

// --- build the fragment ----------------------------------------------------
if (!existsSync(fragmentPath)) {
  console.error(`inject-home-text: ${fragmentPath} is missing — refusing to publish a home page with no text.`);
  process.exit(1);
}
if (!existsSync(indexPath)) {
  console.error(`inject-home-text: ${indexPath} is missing.`);
  process.exit(1);
}

const { total, picked } = await chooseWorks();
const listHtml = picked
  .map((w) => `    <li><a href="${w.url}">${escapeHtml(w.title)}</a></li>`)
  .join('\n');
const rawFragment = (await readFile(fragmentPath, 'utf8'))
  .replace(/^[\s\S]*?-->/, '')   // drop the file's own header comment
  .trim();
const fragment = rawFragment
  .replaceAll('{{WORKS_COUNT}}', String(total || 'أكثر من ٥٠٠'))
  .replaceAll('{{WORKS_LIST}}', listHtml);

let html = await readFile(indexPath, 'utf8');

// 1. the style block, once
if (!html.includes('id="home-text-style"')) {
  const styleMatch = fragment.match(/<style id="home-text-style">[\s\S]*?<\/style>/);
  if (!styleMatch) {
    console.error('inject-home-text: the fragment has no <style id="home-text-style"> block.');
    process.exit(1);
  }
  if (!html.includes('</head>')) {
    console.error('inject-home-text: index.html has no </head>.');
    process.exit(1);
  }
  html = html.replace('</head>', `    ${styleMatch[0]}\n  </head>`);
}

// 2. the text itself, inside #root
const bodyFragment = fragment.replace(/<style id="home-text-style">[\s\S]*?<\/style>/, '').trim();
const emptyRoot = /<div id="root"\s*>\s*<\/div>/;
const filledRoot = /<div id="root"\s*>[\s\S]*?<main class="sf">[\s\S]*?<\/main>\s*<\/div>/;

if (filledRoot.test(html)) {
  html = html.replace(filledRoot, `<div id="root">\n${bodyFragment}\n    </div>`);
} else if (emptyRoot.test(html)) {
  html = html.replace(emptyRoot, `<div id="root">\n${bodyFragment}\n    </div>`);
} else {
  console.error('inject-home-text: no empty <div id="root"> and no injected block found — index.html has changed shape.');
  process.exit(1);
}

// 3. the gate
const chars = visibleText(html).length;
if (chars < MIN_TEXT_CHARS) {
  console.error(`inject-home-text: the home page would have only ${chars} visible characters (minimum ${MIN_TEXT_CHARS}) — refusing to publish.`);
  process.exit(1);
}

await writeFile(indexPath, html, 'utf8');
console.log(`inject-home-text: ${picked.length} work links (of ${total} work pages, chapter-serving only), ${chars} visible characters.`);
