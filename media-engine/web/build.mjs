#!/usr/bin/env node
/**
 * Builds the media-engine preview frontend.
 *
 * The site's own source is the base: it is copied into .build/, a small overlay
 * adds the engine area (works, sections, chapters, episodes), and the result is
 * built here. The upstream source/ tree in the repository is never touched and
 * nothing is pushed to the site's branch.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, symlink, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const WEB = path.dirname(new URL(import.meta.url).pathname);
const UPSTREAM = process.env.UPSTREAM_SOURCE || '/workspace/frontend/source';
const LIBRARY = process.env.UPSTREAM_LIBRARY || '/workspace/frontend/library';
const OUT = path.join(WEB, '.build');

const skip = new Set(['node_modules', 'dist', 'public', '.git']);
const exists = (p) => access(p).then(() => true).catch(() => false);

async function copyTree(from, to, filter = () => true) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (!filter(entry)) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) await copyTree(src, dest, filter);
    else await cp(src, dest);
  }
}

/** Replace one anchor exactly once; fail loudly when upstream moved it. */
async function patch(rel, from, to) {
  const file = path.join(OUT, rel);
  const text = await readFile(file, 'utf8');
  const hits = text.split(from).length - 1;
  if (hits !== 1) throw new Error(`patch anchor in ${rel} matched ${hits} times (expected 1)`);
  await writeFile(file, text.replace(from, to));
  console.log(`patched ${rel}`);
}

await rm(OUT, { recursive: true, force: true });
console.log('copying upstream source…');
await copyTree(UPSTREAM, OUT, (entry) => !skip.has(entry.name));

// The section JSON the site publishes, plus the cover map the prebuild expects.
await mkdir(path.join(OUT, 'public/library'), { recursive: true });
await mkdir(path.join(OUT, 'public/covers'), { recursive: true });
for (const name of await readdir(LIBRARY)) {
  if (name.endsWith('.json')) await cp(path.join(LIBRARY, name), path.join(OUT, 'public/library', name));
}
await writeFile(path.join(OUT, 'public/covers.json'), '{}\n');
// The published chapter index: the reader reads stored page lists from it, so it
// ships with the app instead of being asked for on another origin.
const indexSource = path.join(UPSTREAM, '..', 'chapters.json');
if (await exists(indexSource)) await cp(indexSource, path.join(OUT, 'public/chapters.json'));

// Overlay: the engine area.
console.log('applying overlay…');
await copyTree(path.join(WEB, 'overlay'), OUT);

await patch(
  'src/app/router/index.tsx',
  "import { Skeleton } from '../../components/ui/Skeleton';",
  [
    "import { Skeleton } from '../../components/ui/Skeleton';",
    "import { EngineHome } from '../../modules/engine/EngineHome';",
    "import { EngineSection } from '../../modules/engine/EngineSection';",
    "import { EngineWork } from '../../modules/engine/EngineWork';",
    "import { EngineReader } from '../../modules/engine/EngineReader';",
    "import { EngineReadable } from '../../modules/engine/EngineReadable';",
  ].join('\n'),
);
await patch(
  'src/app/router/index.tsx',
  '              <Route path="/sections/:section/:workId" element={<SectionWorkPage />} />',
  [
    '              <Route path="/sections/:section/:workId" element={<SectionWorkPage />} />',
    '              <Route path="/engine" element={<EngineHome />} />',
    '              <Route path="/engine/section/:section" element={<EngineSection />} />',
    '              <Route path="/engine/work/:id" element={<EngineWork />} />',
    '              <Route path="/engine/readable" element={<EngineReadable />} />',
  ].join('\n'),
);
await patch(
  'src/components/navigation/navItems.ts',
  "import { Home, LibraryBig, Search, Settings, BookOpen, Sparkles, NotebookText, BookMarked, Download, Radar, Compass, Layers, Activity } from 'lucide-react';",
  "import { Home, LibraryBig, Search, Settings, BookOpen, Sparkles, NotebookText, BookMarked, Download, Radar, Compass, Layers, Activity, Database } from 'lucide-react';",
);
await patch(
  'src/app/router/index.tsx',
  '      <Route path="/health" element={<LibraryHealth />} />',
  [
    '      <Route path="/health" element={<LibraryHealth />} />',
    '      <Route path="/engine/read/:id/:chapter" element={<EngineReader />} />',
  ].join('\n'),
);
await patch(
  'src/components/navigation/navItems.ts',
  "  { to: '/sections', labelKey: 'nav.sections', icon: Layers },",
  "  { to: '/sections', labelKey: 'nav.sections', icon: Layers },\n  { to: '/engine', labelKey: 'nav.engine', icon: Database },",
);
await patch(
  'src/modules/manga/StreamReader.tsx',
  "import { chapterHref, neighbourFrom } from './readerNav';",
  "import { chapterHref, neighbourFrom } from './readerNav';\nimport { explainChapterError } from '../../modules/engine/sourceError';",
);
await patch(
  'src/modules/manga/StreamReader.tsx',
  "{isTextChapter ? t('work.textChapterTitle') : t('work.chapterFailed')}",
  "{isTextChapter ? t('work.textChapterTitle') : explainChapterError(error).title}",
);
await patch(
  'src/modules/manga/StreamReader.tsx',
  "{isTextChapter ? t('work.textChapterBody') : t('work.errNetwork')}",
  "{isTextChapter ? t('work.textChapterBody') : explainChapterError(error).body}",
);
// A chapter that is merely slow must not be announced as broken: the notice waits
// longer, and never shows once a picture has arrived.
await patch(
  'src/modules/manga/StreamReader.tsx',
  'const timer = window.setTimeout(() => setSlow(true), 10000);',
  'const timer = window.setTimeout(() => setSlow(true), 25000);',
);
await patch(
  'src/modules/manga/StreamReader.tsx',
  '            {slow ? (',
  '            {slow && !firstSeen.current ? (',
);
await patch('src/app/i18n/dict.ts', "  'nav.home': 'الرئيسية',", "  'nav.home': 'الرئيسية',\n  'nav.engine': 'محرك الوسائط',");
await patch('vite.config.ts', "  base: '/universe/',", "  base: '/',");

// Reuse the installed packages instead of downloading them again.
const modules = path.join(UPSTREAM, 'node_modules');
if (await exists(modules)) await symlink(modules, path.join(OUT, 'node_modules'), 'dir');

console.log('type-checking…');
execFileSync('npx', ['tsc', '-b', '--force'], { cwd: OUT, stdio: 'inherit' });
console.log('building…');
execFileSync('npx', ['vite', 'build'], { cwd: OUT, stdio: 'inherit' });
console.log(`done: ${path.join(OUT, 'dist')}`);
