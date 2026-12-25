import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const PUB = process.argv[2] || 'dist';

const fold = (v) =>
  String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const key = (v) => {
  const f = fold(v);
  if (!f) return '';
  const words = f.split(' ').filter(Boolean);
  while (words.length && ['the', 'a', 'an', 'novel'].includes(words[0])) words.shift();
  return words.join(' ');
};

const files = (await readdir(path.join(PUB, 'catalog'))).filter((f) => /^shard-\d+\.json$/.test(f)).sort();
const rows = [];
for (const f of files) rows.push(...JSON.parse(await readFile(path.join(PUB, 'catalog', f), 'utf8')));

const parent = new Map();
const find = (x) => {
  if (!parent.has(x)) parent.set(x, x);
  let r = x;
  while (parent.get(r) !== r) r = parent.get(r);
  while (parent.get(x) !== r) { const n = parent.get(x); parent.set(x, r); x = n; }
  return r;
};
const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };

const byId = new Map();
rows.forEach((row, i) => {
  const id = row.id || `row-${i}`;
  byId.set(id, row);
  const names = [row.title, row.titleAr, ...(Array.isArray(row.aliases) ? row.aliases : [])];
  const keys = names.map(key).filter(Boolean);
  if (!keys.length) return;
  for (const k of keys) union(`k:${k}`, `w:${id}`);
});

const groups = new Map();
for (const id of byId.keys()) {
  const root = find(`w:${id}`);
  if (!groups.has(root)) groups.set(root, []);
  groups.get(root).push(byId.get(id));
}

const dupes = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
console.log(JSON.stringify({ total: rows.length, groups: dupes.length, extraCopies: dupes.reduce((n, g) => n + g.length - 1, 0) }, null, 0));
for (const g of dupes.slice(0, 20)) {
  console.log(g.length, '|', g.map((r) => `${r.titleAr || r.title} [${r.id}]`).join('  //  '));
}
