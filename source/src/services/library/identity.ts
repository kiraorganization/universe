/**
 * One work, one card — across the two surfaces.
 *
 * The same work can sit in the curated sections and in the raw catalogue under
 * two different Arabic names. This builds the name index of everything the
 * sections already show, so a screen can leave the catalogue's second copy out
 * instead of printing the same work twice.
 */
import { loadAllSections } from './sections';

export const foldName = (value: string | null | undefined): string =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');

let cache: Promise<Set<string>> | null = null;

export function sectionNameIndex(): Promise<Set<string>> {
  if (!cache) {
    cache = loadAllSections()
      .then((rows) => {
        const names = new Set<string>();
        for (const row of rows) {
          for (const value of [row.title_arabic, row.title_english, row.title_original]) {
            const key = foldName(value);
            if (key) names.add(key);
          }
        }
        return names;
      })
      .catch(() => new Set<string>());
  }
  return cache;
}

/** True when the sections already carry this work under one of its names. */
export function inSections(index: Set<string>, names: Array<string | null | undefined>): boolean {
  for (const name of names) {
    const key = foldName(name);
    if (key && index.has(key)) return true;
  }
  return false;
}
