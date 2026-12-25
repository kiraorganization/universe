/**
 * Client for the KIRA media engine (kira-media-api).
 *
 * The engine is the single store for works, chapters and episodes. The site's
 * own JSON files stay exactly as they are; this only reads the engine.
 */
const env = ((import.meta as unknown as { env?: Record<string, string> }).env ?? {});

export const API_BASE = String(env.VITE_MEDIA_API || 'https://kira-media-api.smartalarm-kira.workers.dev').replace(/\/+$/, '');

export interface EngineWork {
  id: string;
  section: string | null;
  kind: string | null;
  title: string | null;
  title_ar: string | null;
  title_en: string | null;
  title_original: string | null;
  description: string | null;
  cover: string | null;
  cover_color: string | null;
  year: number | null;
  status: string | null;
  country: string | null;
  language: string | null;
  rating: number | null;
  rating_source: string | null;
  chapters: number | null;
  episodes: number | null;
  runtime_minutes: number | null;
  format: string | null;
  studio: string | null;
  genres: string[] | null;
  availability: string | null;
  updated_at: string | null;
}

export interface SectionCount {
  section: string;
  /** /v1/sections calls it works; /v1/home groups it as n. */
  works?: number;
  n?: number;
}

export interface HomePayload {
  recently_added: EngineWork[];
  recently_updated: EngineWork[];
  sections: SectionCount[];
}

export interface WorkDetail {
  work: EngineWork;
  sections: string[];
  external_ids: Array<{ source_id: string; external_work_id: string; url: string | null; confidence: number | null }>;
  seasons: Array<{ id: string; number: number | null; title: string | null; year: number | null; episodes_count: number | null }>;
  chapter_stats: { n: number; latest: number | null };
  episode_stats: { n: number };
  related: Array<{ related_work_id: string; kind: string; note: string | null; title_ar: string | null; title_en: string | null; section: string | null }>;
}

export interface ChapterRow {
  number: number;
  title: string | null;
  page_count: number | null;
  source_id: string | null;
  availability: string | null;
  updated_at: string | null;
}

export interface EpisodeRow {
  id: string;
  season_id: string | null;
  number: number;
  title: string | null;
  description: string | null;
  air_date: string | null;
  duration: number | null;
  thumb_url: string | null;
}

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(20000),
    headers: { accept: 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
  if (!res.ok || !body || body.ok === false) {
    throw new Error(body?.error?.message || `engine ${res.status}`);
  }
  return body as T;
}

export const fetchHome = () => getJson<HomePayload>('/v1/home');

export const fetchSections = () => getJson<{ sections: SectionCount[] }>('/v1/sections');

export const fetchWorks = (params: { section?: string; q?: string; page?: number; limit?: number; sort?: string }) => {
  const search = new URLSearchParams();
  if (params.section) search.set('section', params.section);
  if (params.q) search.set('q', params.q);
  search.set('page', String(params.page ?? 1));
  search.set('limit', String(params.limit ?? 24));
  if (params.sort) search.set('sort', params.sort);
  return getJson<{ items: EngineWork[]; total: number; page: number; pages: number; limit: number }>(`/v1/works?${search}`);
};

export const fetchWork = (id: string) => getJson<WorkDetail>(`/v1/works/${encodeURIComponent(id)}`);

export const fetchChapters = (id: string, limit = 500) =>
  getJson<{ chapters: ChapterRow[]; count: number }>(`/v1/works/${encodeURIComponent(id)}/chapters?limit=${limit}`);

export interface ChapterPage {
  idx: number;
  url: string;
}

export const fetchChapterPages = (id: string, number: number) =>
  getJson<{ chapter: { number: number; page_count: number | null }; pages: ChapterPage[] }>(
    `/v1/works/${encodeURIComponent(id)}/chapters/${number}`,
  );

export const fetchEpisodes = (id: string) =>
  getJson<{ episodes: EpisodeRow[]; count: number }>(`/v1/works/${encodeURIComponent(id)}/episodes`);

/** A stable per-browser id so progress survives a reload without an account. */
export function visitorId(): string {
  const key = 'engine.visitor';
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const made = `v-${(crypto.randomUUID?.() ?? String(Date.now())).replace(/-/g, '').slice(0, 24)}`;
    window.localStorage.setItem(key, made);
    return made;
  } catch {
    return 'v-anonymous';
  }
}

export interface ProgressRow {
  work_id: string;
  kind: string;
  chapter_no: number | null;
  episode_no: number | null;
  position: number | null;
  updated_at: string;
}

export const fetchProgress = () =>
  getJson<{ items: ProgressRow[] }>('/v1/progress', { headers: { 'x-visitor-id': visitorId() } });

export const saveProgress = (row: { work_id: string; kind: string; chapter_no?: number | null; episode_no?: number | null; position?: number }) =>
  getJson<{ saved: boolean }>('/v1/progress', {
    method: 'POST',
    headers: { 'x-visitor-id': visitorId(), 'content-type': 'application/json' },
    body: JSON.stringify({ position: 0, ...row }),
  });

/**
 * The artwork as a URL this app can actually fetch.
 *
 * A section file names some covers relative to the site ("covers/x.jpg"), and
 * those only resolve on the site's own origin, so they are resolved against it
 * here. The site's own placeholder is not artwork for a particular work, so it
 * is dropped and the card falls back to the work's initial.
 */
const SITE_BASE = 'https://kiraorganization.github.io/universe/';

export function coverUrl(cover: string | null | undefined): string | null {
  const value = (cover ?? '').trim();
  if (!value) return null;
  if (/placeholder\.(png|jpe?g|webp)$/i.test(value)) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  return `${SITE_BASE}${value.replace(/^\/+/, '')}`;
}
