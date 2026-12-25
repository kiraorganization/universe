import { visitorId } from './views';

/**
 * "Ask the manager to work on this".
 *
 * A person who opens a work that is missing its cover, or that has almost no
 * chapters, can say so in one tap. The request goes to the service with the same
 * visitor id the view counter uses, and the page can ask which works already have
 * an open request so the button does not offer the same thing twice.
 */
const BASE = 'https://manflah-api.smartalarm-kira.workers.dev';
const TIMEOUT_MS = 8000;

export interface PriorityRequest {
  workId: string;
  status?: string;
  note?: string | null;
  at?: string | number;
}

const headers = (): Record<string, string> => {
  const out: Record<string, string> = { 'content-type': 'application/json' };
  const id = visitorId();
  if (id) out['x-visitor-id'] = id;
  return out;
};

export async function requestPriority(
  workId: string,
  note?: string,
  about?: { title?: string | null; slug?: string | null; section?: string | null },
): Promise<void> {
  // The id alone is not always enough: a request can arrive from an older copy of
  // the app with an id no dataset carries, and then nobody can tell which work it
  // is. The title and the source slug travel with it.
  const body: Record<string, unknown> = { workId };
  if (note) body.note = note;
  if (about?.title) body.title = about.title;
  if (about?.slug) body.slug = about.slug;
  if (about?.section) body.section = about.section;
  const res = await fetch(`${BASE}/priority`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`priority ${res.status}`);
}

/** Which of these works already have an open request, by work id. */
export async function fetchPriority(workIds: string[]): Promise<Record<string, PriorityRequest>> {
  const ids = [...new Set(workIds.filter(Boolean))].slice(0, 200);
  if (!ids.length) return {};
  try {
    const res = await fetch(`${BASE}/priority/public?workIds=${encodeURIComponent(ids.join(','))}`, {
      headers: headers(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return {};
    const body = (await res.json()) as {
      items?: PriorityRequest[];
      requests?: PriorityRequest[];
      // The service answers with a map keyed by work id: { requested, status, id }.
      works?: Record<string, { requested?: boolean; status?: string; id?: string; createdAt?: string }>;
    };
    const out: Record<string, PriorityRequest> = {};
    for (const row of body.items ?? body.requests ?? []) {
      if (row?.workId) out[row.workId] = row;
    }
    for (const [workId, row] of Object.entries(body.works ?? {})) {
      if (row?.requested) out[workId] = { workId, status: row.status ?? 'open', at: row.createdAt };
    }
    return out;
  } catch {
    return {};
  }
}
