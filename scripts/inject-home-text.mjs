#!/usr/bin/env node
/**
 * Puts the home page's crawlable text back into index.html on every deploy.
 *
 * The app's build is staged into incoming/ and applied by apply-incoming.mjs,
 * which replaces index.html with the build's own copy. That copy is an empty
 * <div id="root"></div>, so without this step the published home page has no
 * text for a search engine to read, and the site disappears from search.
 *
 * home-text.html holds the text and its small style block. This script injects
 * it into index.html and then checks the result: if the page has less than
 * MIN_TEXT_CHARS of visible text, the deploy fails instead of publishing an
 * empty page.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const MIN_TEXT_CHARS = 400;
const ROOT = process.argv[2] || '.';
const indexPath = path.join(ROOT, 'index.html');
const fragmentPath = path.join(ROOT, 'home-text.html');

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

if (!existsSync(fragmentPath)) {
  console.error(`inject-home-text: ${fragmentPath} is missing — refusing to publish a home page with no text.`);
  process.exit(1);
}
if (!existsSync(indexPath)) {
  console.error(`inject-home-text: ${indexPath} is missing.`);
  process.exit(1);
}

const fragment = (await readFile(fragmentPath, 'utf8')).trim();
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
console.log(`inject-home-text: home page text in place, ${chars} visible characters.`);
