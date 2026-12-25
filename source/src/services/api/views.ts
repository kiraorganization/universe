/**
 * How many people opened a work.
 *
 * The count is asked for in one request per screen, never one per card, and a
 * work with no answer shows nothing rather than a zero: a wrong number is worse
 * than no number.
 */
const BASE = 'https://manflah-api.smartalarm-kira.workers.dev';
const VISITOR_KEY = 'kira:visitor';
const TIMEOUT_MS = 7000;

export interface WorkViews {
  total: number;
  unique?: number;
  chapterCount?: number;
}

export const visitorId = (): string | null => {
  try {
    return localStorage.getItem(VISITOR_KEY);
  } catch {
    return null;
  }
};

const remember = (value?: string | null) => {
  if (!value) return;
  try {
    localStorage.setItem(VISITOR_KEY, value);
  } catch {
    /* private mode */
  }
};

export async function recordView(workId: string, chapter?: string): Promise<void> {
  if (!workId) return;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const id = visitorId();
  if (id) headers['x-visitor-id'] = id;
  try {
    const res = await fetch(`${BASE}/view`, {
      method: 'POST',
      headers,
      body: JSON.stringify(chapter ? { workId, chapter } : { workId }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json()) as { visitor?: string };
    remember(body?.visitor);
  } catch {
    /* a lost view is not worth an error on the page */
  }
}

export async function fetchViews(workIds: string[]): Promise<Record<string, WorkViews>> {
  const ids = [...new Set(workIds.filter(Boolean))].slice(0, 500);
  if (!ids.length) return {};
  // The batch route answers a whole screen in one call (a thousand ids in about
  // two seconds); the plain list route is only the fallback if it is not there.
  try {
    const res = await fetch(`${BASE}/views/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workIds: ids }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const body = (await res.json()) as { views?: Record<string, WorkViews> };
      if (body.views) return body.views;
    }
  } catch {
    /* the older route below still answers */
  }
  try {
    const res = await fetch(`${BASE}/views?workIds=${encodeURIComponent(ids.join(','))}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return {};
    const body = (await res.json()) as { views?: Record<string, WorkViews> };
    return body.views ?? {};
  } catch {
    return {};
  }
}

export async function topViews(limit = 20): Promise<Array<{ workId: string; total: number }>> {
  try {
    const res = await fetch(`${BASE}/views/top?limit=${limit}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return [];
    const body = (await res.json()) as { items?: Array<{ workId: string; total: number }> };
    return body.items ?? [];
  } catch {
    return [];
  }
}

/** 1.2 ألف / 15 ألف — a number a person reads at a glance. */
export function shortCount(value: number, locale: 'ar' | 'en' = 'ar'): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  const rounded = thousands >= 10 ? Math.round(thousands) : Math.round(thousands * 10) / 10;
  return locale === 'ar' ? `${rounded} ألف` : `${rounded}k`;
}
