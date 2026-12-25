/**
 * The seven sections of the expanded library.
 *
 * Each section is a static JSON file published with the site, so a section opens
 * without any server and without touching the catalogue the app already had. The
 * fields come from the dataset as it was delivered: a missing value stays
 * missing and is shown as "غير معروف" rather than being filled with a guess.
 */
export interface SectionWork {
  id: string;
  section: string;
  title_original?: string | null;
  title_english?: string | null;
  title_arabic?: string | null;
  cover_url?: string | null;
  cover?: string | null;
  description_arabic?: string | null;
  author?: string[] | null;
  artist?: string[] | null;
  genres?: string[] | null;
  country?: string | null;
  year?: number | null;
  status?: string | null;
  chapters?: number | null;
  volumes?: number | null;
  rating?: number | null;
  rating_source?: string | null;
  rating_count?: number | null;
  language?: string | null;
  source_url?: string | null;
  sources?: Array<{ field: string; url: string; provider: string }>;
  /** Where this work is read here, when it is read inside the app. */
  read_source?: { kind: string; base?: string; slug?: string; chapter?: number; chapters?: number[]; unavailable?: number[]; chapterIds?: Record<string, string> } | null;
  /** novel, manhwa, book… as the work actually is, not as its section suggests. */
  kind?: string | null;
  latest_chapter?: number | null;
  /** Anime only: episodes as announced, null when the count is not announced. */
  episodes?: number | null;
  season?: string | null;
  season_year?: number | null;
  season_label?: string | null;
  season_status?: string | null;
  status_arabic?: string | null;
  format_arabic?: string | null;
  studio?: string[] | null;
  /** Official places to watch it; nothing here is hosted by us. */
  watch_links?: Array<{ provider: string; url: string; verified?: boolean; check?: string }> | null;
}

export interface SectionMeta {
  id: string;
  label: string;
  hint: string;
}

export const SECTIONS: SectionMeta[] = [
  { id: 'anime', label: 'أنمي', hint: 'أعمال الموسم' },
  { id: 'korean_manhwa', label: 'مانهوا كورية', hint: 'أعمال كورية' },
  { id: 'chinese_manhua', label: 'مانهوا صينية', hint: 'أعمال صينية' },
  { id: 'web_novels', label: 'روايات إلكترونية', hint: 'روايات ويب' },
  { id: 'light_novels', label: 'روايات خفيفة', hint: 'روايات خفيفة يابانية' },
  { id: 'novels', label: 'روايات أدبية', hint: 'روايات' },
  { id: 'books', label: 'كتب', hint: 'كتب غير روائية' },
  { id: 'comics', label: 'قصص مصورة', hint: 'كوميكس غير ياباني' },
];

const base = () => (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
// A section is kept for the session, but not for ever: a tab left open across a
// deploy would otherwise keep showing yesterday's list of works.
const cache = new Map<string, { at: number; rows: SectionWork[] }>();
const CACHE_MS = 5 * 60 * 1000;

/** One section's works, read once and kept for the session. */
export async function loadSection(id: string): Promise<SectionWork[]> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const res = await fetch(`${base()}/library/${id}.json`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`section ${res.status}`);
  const rows = (await res.json()) as SectionWork[];
  cache.set(id, { at: Date.now(), rows });
  return rows;
}

/** Every section's works, for the search screen. */
export async function loadAllSections(): Promise<SectionWork[]> {
  const groups = await Promise.all(SECTIONS.map((section) => loadSection(section.id).catch(() => [])));
  return groups.flat();
}

export const sectionLabel = (id: string) => SECTIONS.find((row) => row.id === id)?.label ?? id;

/**
 * A name is only an Arabic name when it is written in Arabic. The dataset holds
 * a few Latin transliterations in that field; showing one as the Arabic name
 * would be a wrong name, so it is treated as missing instead.
 */
export const arabicName = (work: SectionWork): string | null => {
  const value = (work.title_arabic ?? '').trim();
  if (!value) return null;
  if (!/[\u0600-\u06FF]/.test(value)) return null;
  // A name spelled letter by letter ("ي ام ثي فاتيد فيللاين") is a transliteration
  // of an English title, not an Arabic name; showing it as the Arabic name is a
  // wrong name, so the English one is used until a real Arabic name arrives.
  const tokens = value.split(/\s+/).filter(Boolean);
  const short = tokens.filter((token) => token.length <= 2).length;
  if (tokens.length > 1 && short / tokens.length > 0.4) return null;
  return value;
};

/**
 * The name a person reads on a card or a page.
 *
 * A slug or an id is not a name: when the only thing a row carries is the same
 * text as its id, the work is shown by a real title or as unknown — never by the
 * link it lives at.
 */
export function displayTitle(work: SectionWork): string | null {
  const slug = String(work.id ?? '').toLowerCase();
  const asSlug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const candidate of [arabicName(work), work.title_english, work.title_original, work.title_arabic]) {
    const text = String(candidate ?? '').trim();
    if (!text) continue;
    if (text.toLowerCase() === slug) continue;
    if (slug && asSlug(text) === slug) continue;
    return text;
  }
  return null;
}

/**
 * A description a reader can trust.
 *
 * The rule is the same one the names follow: Arabic text is shown, and anything
 * else is not dressed up as Arabic. An English blurb, or one that stops in the
 * middle of a sentence, is left out rather than printed as if it were the
 * description of an Arabic work.
 */
export function arabicDescription(work: SectionWork): string | null {
  const text = String(work.description_arabic ?? '').trim();
  if (!text) return null;
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  // Latin-dominant means the blurb was never written in Arabic.
  if (latin > arabic) return null;
  // A sentence that stops on a comma, a conjunction or a dash was cut off.
  if (/[،,:\-–—]$/.test(text) || /\s(و|أو|ثم)$/.test(text)) return null;
  return text;
}

/** The cover, whichever field the file happens to use. */
export const coverOf = (work: SectionWork): string | null =>
  (work.cover_url || work.cover || '').trim() || null;

const STATUS_AR: Record<string, string> = {
  ongoing: 'مستمر',
  completed: 'مكتمل',
  hiatus: 'متوقف',
  cancelled: 'ملغي',
  cancelled_short: 'ملغي',
  upcoming: 'قادم',
  released: 'صادر',
  publishing: 'مستمر',
  finished: 'مكتمل',
  not_yet_released: 'لم يصدر بعد',
};
const LANG_AR: Record<string, string> = {
  zh: 'الصينية',
  ja: 'اليابانية',
  ko: 'الكورية',
  en: 'الإنجليزية',
  ar: 'العربية',
  fr: 'الفرنسية',
  es: 'الإسبانية',
  pt: 'البرتغالية',
  ru: 'الروسية',
  it: 'الإيطالية',
  de: 'الألمانية',
  id: 'الإندونيسية',
};
const COUNTRY_AR: Record<string, string> = {
  CN: 'الصين',
  JP: 'اليابان',
  KR: 'كوريا',
  TW: 'تايوان',
  HK: 'هونج كونج',
  US: 'الولايات المتحدة',
  GB: 'بريطانيا',
  FR: 'فرنسا',
  JP_alt: 'اليابان',
};

/** A raw code is not something a reader should ever see. */
export const statusLabel = (value?: string | null): string | null => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  return STATUS_AR[raw.toLowerCase()] ?? null;
};
export const languageLabel = (value?: string | null): string | null => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  return LANG_AR[raw.toLowerCase()] ?? null;
};
export const countryLabel = (value?: string | null): string | null => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/[\u0600-\u06FF]/.test(raw)) return raw;
  return COUNTRY_AR[raw.toUpperCase()] ?? null;
};

const fold = (value: string) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The section entry for a work already on the shelf, matched by its names. */
export function findSectionWork(rows: SectionWork[], titles: Array<string | undefined | null>): SectionWork | undefined {
  const wanted = new Set(titles.filter(Boolean).map((title) => fold(title as string)));
  return rows.find((row) =>
    [row.title_arabic, row.title_english, row.title_original]
      .filter(Boolean)
      .some((title) => wanted.has(fold(title as string))),
  );
}

export function searchSections(rows: SectionWork[], query: string, limit = 40): SectionWork[] {
  const q = fold(query);
  if (!q) return [];
  return rows
    .filter((row) =>
      [row.title_arabic, row.title_english, row.title_original, (row.author ?? []).join(' ')]
        .filter(Boolean)
        .some((value) => fold(String(value)).includes(q)),
    )
    .slice(0, limit);
}
