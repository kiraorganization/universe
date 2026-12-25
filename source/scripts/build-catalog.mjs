// Catalogue shards for the site: manhwa + manhua only, most-followed first.
// Source list: /tmp/cat/all.json (MangaDex, ordered by followedCount desc).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const all = JSON.parse(readFileSync('/tmp/cat/all.json', 'utf8'));
const pinnedRows = readFileSync('/tmp/pinned2.jsonl', 'utf8')
  .split('\n')
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));

// Works whose Arabic name or aliases the catalogue does not carry. The person knows
// these by the Arabic name, so the shelf has to know it too.
const CURATED = [
  {
    id: 'd7f56ace-cd30-48b9-8b64-afeca0077fca',
    titleAr: 'المهندس الأعظم',
    aliases: ['The Greatest Estate Developer', "The World's Best Engineer", 'Yeokdaegeum Yeongji Seolgyesa', 'أعظم مطور عقاري', 'المهندس الأعظم'],
  },
  {
    id: '69e218ec-93eb-4025-ae39-33d47b1160e0',
    titleAr: 'إمبراطور السحر',
    aliases: ['MAGIC EMPEROR', 'Demonic Emperor', 'Magic Emperor', 'إمبراطور السحر'],
  },
  {
    id: '8892dc05-867f-4fff-823b-47210a6746bb',
    titleAr: 'أنا الشرير المكتوب',
    aliases: ['I Am the Fated Villain', 'أنا الشرير المكتوب'],
  },
  {
    id: 'ca3692c0-2abe-4fba-91f4-1c76611539c6',
    titleAr: 'الإمبراطور الأبدي',
    aliases: ['The Eternal Supreme', 'Rebirth of the Ultimate Master', 'The Ultimate of All Ages', 'الإمبراطور الأبدي'],
  },
];
const curatedById = new Map(CURATED.map((entry) => [entry.id, entry]));

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();

const pool = all.filter((w) => w.origin === 'manhwa' || w.origin === 'manhua');
const seenTitle = new Set();
const works = [];
let droppedDup = 0;
let droppedBad = 0;
for (const w of pool) {
  const title = (w.title || '').trim();
  if (!title || title.length < 2 || /^(none|null|unknown)$/i.test(title)) {
    droppedBad += 1;
    continue;
  }
  const key = norm(title);
  if (seenTitle.has(key)) {
    droppedDup += 1;
    continue;
  }
  seenTitle.add(key);
  const curated = curatedById.get(w.id);
  works.push({
    id: w.id,
    title,
    titleAr: curated?.titleAr ?? w.titleAr ?? null,
    aliases: curated?.aliases,
    origin: w.origin,
    year: w.year ?? null,
    status: w.status ?? null,
    cover: w.cover ?? null,
  });
}

// The pinned works stay at the front, in the owner's order.
const pinnedIds = new Set(pinnedRows.map((r) => r.id));
const pinned = [];
const curatedFirst = CURATED.map((entry) => works.find((w) => w.id === entry.id)).filter(Boolean);
for (const row of pinnedRows) {
  if (curatedById.has(row.id)) continue;
  const found = works.find((w) => w.id === row.id);
  if (found) pinned.push(found);
  else if (row.id) pinned.push({ id: row.id, title: row.title, titleAr: null, origin: row.lang === 'zh' ? 'manhua' : 'manhwa', year: row.year ?? null, status: row.status ?? null, cover: row.cover ?? null });
}
const pinnedAll = [...curatedFirst, ...pinned];
const listed = works.filter((w) => !pinnedIds.has(w.id) && !curatedById.has(w.id));

const SHARD = 500;
const shards = [];
mkdirSync('public', { recursive: true });
for (let i = 0; i * SHARD < listed.length; i += 1) {
  const chunk = listed.slice(i * SHARD, (i + 1) * SHARD);
  const file = `shard-${String(i).padStart(3, '0')}.json`;
  const origins = chunk.reduce((acc, w) => ({ ...acc, [w.origin]: (acc[w.origin] ?? 0) + 1 }), {});
  writeFileSync(`public/${file}`, JSON.stringify(chunk));
  shards.push({ file, count: chunk.length, from: i * SHARD, origins });
}

const count = (rows, origin) => rows.filter((w) => w.origin === origin).length;
const manifest = {
  count: listed.length + pinnedAll.length,
  listed: listed.length,
  pinnedCount: pinnedAll.length,
  shardSize: SHARD,
  filter: {
    minFollowed: 0,
    before: pool.length,
    after: listed.length + pinnedAll.length,
    dropped: { badTitle: droppedBad, duplicates: droppedDup },
  },
  origins: { manhwa: count(works, 'manhwa'), manhua: count(works, 'manhua') },
  shards,
};
writeFileSync('public/manifest.json', JSON.stringify(manifest));
writeFileSync('public/pinned.json', JSON.stringify(pinnedAll));

// A named shelf of works the owner reads: heroes who are clever, selfish or
// ambitious rather than kind. Curated by name, never invented from a guess.
const collections = [
  {
    id: 'unusual-hero',
    nameAr: 'بطل غير إتيادي',
    nameEn: 'Unusual hero',
    note: 'بطل ذكي/أناني/طمّوح — مش البطل الطيب',
    ids: [
      'd7f56ace-cd30-48b9-8b64-afeca0077fca',
      '69e218ec-93eb-4025-ae39-33d47b1160e0',
      '8892dc05-867f-4fff-823b-47210a6746bb',
      'bb71e1b9-8773-4b44-85b2-68ed44d124eb',
      '6e4805a6-75ab-462d-883c-4ddedb8e4df6',
    ],
  },
];
writeFileSync('public/collections.json', JSON.stringify(collections));
console.log(JSON.stringify({ ...manifest, shards: shards.length }, null, 1));
