import { MANGARABI_GREATEST_ESTATE, mangarabiChapters } from './mangarabi';
import { RIWAQ_SIMULATED_IMMORTALITY, riwaqWork } from './riwaq';
import { man9aWork } from './man9a';
import { azoraChapters } from './azora';

/**
 * The works that have an open Arabic source of their own. A work on the shelf
 * carries its own id, which is not the id the source uses, so the source is
 * matched by the work's name as well as by the id the shelf stored.
 */
export type OpenSourceKind = 'rq' | 'mr' | 'm9';
/** A source that can list chapters even when it cannot serve their pages. */
export type ListingKind = OpenSourceKind | 'az';

export interface OpenSource {
  kind: OpenSourceKind;
  slug: string;
  label: string;
  /** A second source whose list is longer, even if it cannot serve every page. */
  extra?: { kind: ListingKind; slug: string };
}

export interface OpenChapter {
  number: number;
  title: string;
  /** False when no source can serve this chapter's pages. */
  available: boolean;
}

const norm = (value: string) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const ENTRIES: Array<OpenSource & { titles: string[]; refs: string[] }> = [
  {
    kind: 'mr',
    slug: MANGARABI_GREATEST_ESTATE,
    label: 'مانجا عربي',
    titles: [
      'المهندس الأعظم',
      'المهندس الأمثل',
      'the greatest estate designer',
      'the greatest estate developer',
      'the world s best engineer',
    ],
    refs: [],
  },
  {
    kind: 'm9',
    slug: 'i-am-the-fated-villain',
    label: 'man9a',
    extra: { kind: 'az', slug: 'i-am-the-fated-villain' },
    titles: ['أنا الشرير المقدر', 'أنا الشرير المحتوم', 'i am the fated villain'],
    refs: ['8892dc05-867f-4fff-823b-47210a6746bb'],
  },
  {
    kind: 'rq',
    slug: RIWAQ_SIMULATED_IMMORTALITY,
    label: 'رواق مانهوا',
    titles: ['محاكاة الخلود', 'طريقي المحاكى للخلود', 'my simulated path to immortality', 'simulation of immortality', 'immortality simulator'],
    refs: [],
  },
];

/** The open source that carries this work, if one does. */
export function openSourceFor(work: { title?: string; sourceRef?: string; sourceId?: string } | null | undefined): OpenSource | null {
  if (!work) return null;
  const title = norm(work.title ?? '');
  for (const entry of ENTRIES) {
    if (work.sourceRef && entry.refs.includes(work.sourceRef)) {
      return { kind: entry.kind, slug: entry.slug, label: entry.label, extra: entry.extra };
    }
    if (title && entry.titles.some((candidate) => norm(candidate) === title)) {
      return { kind: entry.kind, slug: entry.slug, label: entry.label, extra: entry.extra };
    }
  }
  return null;
}

/** The chapter list of an open source, in source numbering. */
export async function openSourceChapters(source: OpenSource): Promise<OpenChapter[]> {
  if (source.kind === 'm9') {
    const work = await man9aWork(source.slug, 'manhua');
    const readable = new Set(work.chapters.map((row) => Number(row.n)));
    // The list is the union of the chapter numbers the sources publish, not a
    // range up to the biggest one: a source that numbers its chapters sparsely
    // must not invent the numbers it skipped. A number only the other source
    // lists is still a chapter, and it is marked unavailable instead of dropped.
    const listed = new Set(readable);
    if (source.extra?.kind === 'az') {
      const other = await azoraChapters(source.extra.slug).catch(() => []);
      for (const row of other) listed.add(row.number);
    }
    return [...listed]
      .sort((a, b) => a - b)
      .map((number) => ({ number, title: `الفصل ${number}`, available: readable.has(number) }));
  }
  if (source.kind === 'rq') {
    const work = await riwaqWork(source.slug);
    return work.chapters.map((row) => ({ number: row.number, title: `الفصل ${row.number}`, available: true }));
  }
  const rows = await mangarabiChapters(source.slug);
  return rows.map((row) => ({ ...row, available: true }));
}
