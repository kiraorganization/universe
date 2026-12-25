/**
 * The community service the site talks to: comments, likes, recommendations and
 * the "new from what you follow" feed. Every call carries a deadline, and every
 * failure comes back as a message a person can read — never a spinner that never
 * ends. The visitor id is minted by the server on the first write and kept here;
 * it is the only thing that identifies a reader, and no personal data is stored.
 */
const BASE = 'https://manflah-api.smartalarm-kira.workers.dev';
const VISITOR_KEY = 'kira:visitor';
const TIMEOUT_MS = 8000;

export interface CommunityComment {
  id: string;
  workId: string;
  chapterId: string | null;
  name: string;
  body: string;
  createdAt: string;
  reports?: number;
}

interface RawComment {
  id: string;
  work: string;
  chapter?: string | null;
  name: string;
  text: string;
  at: string;
  reports?: number;
}

const toComment = (row: RawComment): CommunityComment => ({
  id: row.id,
  workId: row.work,
  chapterId: row.chapter || null,
  name: row.name,
  body: row.text,
  createdAt: row.at,
  reports: row.reports,
});

export interface RecommendItem {
  id: string;
  title: string;
  section?: string;
  cover?: string | null;
  reason?: string;
  basis?: { matched?: boolean };
}

export interface UpdateItem {
  workId: string;
  title: string;
  chapter?: number | string | null;
  at?: string;
}

export class CommunityError extends Error {}

const visitor = (): string | null => {
  try {
    return localStorage.getItem(VISITOR_KEY);
  } catch {
    return null;
  }
};

const rememberVisitor = (value?: string | null) => {
  if (!value) return;
  try {
    localStorage.setItem(VISITOR_KEY, value);
  } catch {
    /* private mode: the visitor id simply does not survive the session */
  }
};

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (init.body) headers.set('content-type', 'application/json');
  const id = visitor();
  if (id) headers.set('x-visitor-id', id);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new CommunityError('network');
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const payload = (body ?? {}) as Record<string, unknown> & { visitor?: string; error?: string };
  if (payload.visitor) rememberVisitor(payload.visitor);
  if (!res.ok || payload.error) {
    throw new CommunityError(String(payload.error ?? `http-${res.status}`));
  }
  return payload as T;
}

export interface CommentPage {
  comments: CommunityComment[];
  total: number;
  nextCursor: string | null;
}

export async function listComments(workId: string, chapterId?: string | null, cursor?: string | null): Promise<CommentPage> {
  const query = new URLSearchParams({ work: workId });
  if (chapterId) query.set('chapter', chapterId);
  if (cursor) query.set('cursor', cursor);
  const data = await call<{ comments?: RawComment[]; total?: number; nextCursor?: string | null }>(
    `/comments?${query.toString()}`,
  );
  return { comments: (data.comments ?? []).map(toComment), total: data.total ?? 0, nextCursor: data.nextCursor ?? null };
}

export async function postComment(workId: string, chapterId: string | null, body: string): Promise<CommunityComment> {
  const data = await call<{ comment?: RawComment }>('/comments', {
    method: 'POST',
    body: JSON.stringify({ work: workId, chapter: chapterId ?? '', text: body }),
  });
  if (!data.comment) throw new CommunityError('empty');
  return toComment(data.comment);
}

export async function reportComment(id: string): Promise<void> {
  await call('/report', { method: 'POST', body: JSON.stringify({ commentId: id }) });
}

export async function setLike(workId: string, liked: boolean): Promise<void> {
  await call('/like', {
    method: liked ? 'POST' : 'DELETE',
    body: JSON.stringify({ workId }),
  });
}

export async function likesFor(workId: string): Promise<number> {
  const data = await call<{ count?: number }>(`/like?workId=${encodeURIComponent(workId)}`);
  return data.count ?? 0;
}

export async function recommendFor(
  workId: string,
  genres?: Array<string | null | undefined> | null,
): Promise<{ items: RecommendItem[]; matched: boolean }> {
  // The genres make the match sharper; a work without any is asked for by id only.
  const tags = (genres ?? []).map((tag) => String(tag ?? '').trim()).filter(Boolean).slice(0, 6);
  const query = `workId=${encodeURIComponent(workId)}${tags.length ? `&genres=${encodeURIComponent(tags.join(','))}` : ''}`;
  const data = await call<{ items?: RecommendItem[]; basis?: { matched?: boolean } }>(`/recommend?${query}`);
  return { items: data.items ?? [], matched: Boolean(data.basis?.matched) };
}

export async function subscribeTo(workId: string, endpoint?: string): Promise<void> {
  await call('/subscribe', { method: 'POST', body: JSON.stringify({ workId, endpoint }) });
}

export async function newUpdates(since: number): Promise<UpdateItem[]> {
  const data = await call<{ items?: UpdateItem[] }>(`/updates?since=${since}`);
  return data.items ?? [];
}

/** A message a person can act on, in their own language. */
export function communityMessage(error: unknown, t: (key: string) => string): string {
  const code = error instanceof CommunityError ? error.message : 'unknown';
  if (code === 'network') return t('community.offline');
  if (code === 'rate_limited') return t('community.rateLimited');
  if (code === 'too_long') return t('community.tooLong');
  if (code === 'no_contact') return t('community.noContact');
  return t('community.failed');
}
