import { AdapterError, type RemoteItem, type RemoteWork, type SourceAdapter, type SourceRecord, type TrackedWork } from '../types';
import { fetchJson } from '../http';

const API = 'https://api.mangadex.org';

interface MdManga {
  id: string;
  attributes: { title: Record<string, string>; description?: Record<string, string>; year?: number | null; status?: string };
}
interface MdChapter {
  id: string;
  attributes: { chapter?: string | null; title?: string | null; publishAt?: string | null; pages?: number };
}

function pickTitle(titles: Record<string, string>): string {
  return titles.en ?? titles.ar ?? Object.values(titles)[0] ?? 'Untitled';
}

/**
 * MangaDex: public API, no key, CORS enabled for browser requests.
 * The chapter's own id is the stable identity; the number is only a label.
 */
export const mangadexAdapter: SourceAdapter = {
  id: 'mangadex',
  name: 'MangaDex',
  works: ['manga'],
  capabilities: { feed: false, api: true, linkOnly: false },
  licenceNote: 'Public API. Chapter pages are read on MangaDex; this app only tracks metadata and links.',

  async search(_source: SourceRecord, query: string, signal?: AbortSignal): Promise<RemoteWork[]> {
    const url = `${API}/manga?title=${encodeURIComponent(query)}&limit=10&order[relevance]=desc`;
    const data = await fetchJson<{ data: MdManga[] }>(url, { signal });
    return (data.data ?? []).map((row) => ({
      externalId: row.id,
      title: pickTitle(row.attributes.title),
      description: row.attributes.description?.en ?? row.attributes.description?.ar,
      year: row.attributes.year ?? undefined,
      status: row.attributes.status,
      type: 'manga' as const,
      url: `https://mangadex.org/title/${row.id}`,
    }));
  },

  async describeWork(_source: SourceRecord, ref: string, signal?: AbortSignal) {
    const data = await fetchJson<{ data: MdManga }>(`${API}/manga/${ref}`, { signal });
    if (!data?.data) throw new AdapterError('work not found on MangaDex', 'shape', false);
    return { title: pickTitle(data.data.attributes.title), url: `https://mangadex.org/title/${ref}` };
  },

  async listItems(_source: SourceRecord, tracked: TrackedWork, signal?: AbortSignal): Promise<RemoteItem[]> {
    if (!tracked.sourceRef) throw new AdapterError('tracked work has no MangaDex id', 'shape', false);
    const language = (tracked as unknown as { language?: string }).language ?? 'en';
    const url = `${API}/manga/${tracked.sourceRef}/feed?limit=40&translatedLanguage[]=${language}&order[chapter]=desc`;
    const data = await fetchJson<{ data: MdChapter[] }>(url, { signal });
    if (!Array.isArray(data.data)) throw new AdapterError('unexpected feed shape', 'shape', false);
    return data.data
      .filter((row) => row.attributes.pages !== 0)
      .map((row) => ({
        externalId: row.id,
        label: row.attributes.chapter ? `Chapter ${row.attributes.chapter}` : (row.attributes.title ?? 'Chapter'),
        number: row.attributes.chapter ? Number(row.attributes.chapter) : undefined,
        publishedAt: row.attributes.publishAt ? Date.parse(row.attributes.publishAt) : undefined,
        url: `https://mangadex.org/chapter/${row.id}`,
      }));
  },
};
