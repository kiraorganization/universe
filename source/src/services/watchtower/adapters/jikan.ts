import { AdapterError, type RemoteItem, type RemoteWork, type SourceAdapter, type SourceRecord, type TrackedWork } from '../types';
import { fetchJson } from '../http';

const API = 'https://api.jikan.moe/v4';

interface JikanAnime {
  mal_id: number;
  title: string;
  title_english?: string;
  synopsis?: string;
  year?: number;
  status?: string;
  episodes?: number;
  url?: string;
}

/** Jikan (MyAnimeList): public, keyless, used as the anime fallback when AniList has no schedule. */
export const jikanAdapter: SourceAdapter = {
  id: 'jikan',
  name: 'Jikan (MyAnimeList)',
  works: ['anime'],
  capabilities: { feed: false, api: true, linkOnly: false },
  licenceNote: 'Public MyAnimeList mirror API. Metadata only; it rate-limits, so runs are throttled.',

  async search(_source: SourceRecord, text: string, signal?: AbortSignal): Promise<RemoteWork[]> {
    const data = await fetchJson<{ data: JikanAnime[] }>(`${API}/anime?q=${encodeURIComponent(text)}&limit=10&sfw`, { signal });
    return (data.data ?? []).map((row) => ({
      externalId: String(row.mal_id),
      title: row.title_english ?? row.title,
      description: row.synopsis ?? undefined,
      year: row.year ?? undefined,
      status: row.status,
      type: 'anime' as const,
      url: row.url,
    }));
  },

  async describeWork(_source: SourceRecord, ref: string, signal?: AbortSignal) {
    const data = await fetchJson<{ data: JikanAnime }>(`${API}/anime/${ref}`, { signal });
    if (!data?.data) throw new AdapterError('work not found on MyAnimeList', 'shape', false);
    return { title: data.data.title_english ?? data.data.title, url: data.data.url };
  },

  async listItems(_source: SourceRecord, tracked: TrackedWork, signal?: AbortSignal): Promise<RemoteItem[]> {
    const id = Number(tracked.sourceRef);
    if (!id) throw new AdapterError('tracked work has no MyAnimeList id', 'shape', false);
    const data = await fetchJson<{ data: Array<{ mal_id: number; title: string; aired?: string }> }>(
      `${API}/anime/${id}/episodes`,
      { signal },
    );
    if (!Array.isArray(data.data)) throw new AdapterError('unexpected episode list shape', 'shape', false);
    return data.data
      .map((row) => ({
        externalId: `mal-${id}-${row.mal_id}`,
        label: row.title || `Episode ${row.mal_id}`,
        number: row.mal_id,
        publishedAt: row.aired ? Date.parse(row.aired) : undefined,
        url: `https://myanimelist.net/anime/${id}`,
      }))
      .sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
  },
};
