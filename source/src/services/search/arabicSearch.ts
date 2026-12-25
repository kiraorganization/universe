import type { CatalogWork } from '../catalog/catalog';

/**
 * Arabic is written with and without hamza, with and without diacritics, and
 * people type it either way. A search that needs the exact spelling finds
 * nothing, so both the stored name and the query are folded the same way.
 */
export function normalizeArabic(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface SearchHit {
  work: CatalogWork;
  score: number;
}

function scoreOf(work: CatalogWork, q: string): number {
  const ar = normalizeArabic(work.titleAr ?? '');
  const en = normalizeArabic(work.title ?? '');
  const aliases = ((work as { aliases?: string[] }).aliases ?? []).map(normalizeArabic);
  let score = 0;
  if (ar === q) score = 100;
  else if (ar.startsWith(q)) score = 80;
  else if (ar.includes(q)) score = 60;
  if (!score && en === q) score = 50;
  if (!score && en.startsWith(q)) score = 45;
  if (!score && en.includes(q)) score = 35;
  if (!score && aliases.some((alias) => alias === q)) score = 40;
  if (!score && aliases.some((alias) => alias.includes(q))) score = 25;
  return score;
}

/** Arabic name first, then English, then aliases; popularity breaks ties. */
export function searchCatalog(works: CatalogWork[], query: string, limit = 40): SearchHit[] {
  const q = normalizeArabic(query);
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  works.forEach((work, index) => {
    const score = scoreOf(work, q);
    if (score) hits.push({ work, score: score * 1000 - index });
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
