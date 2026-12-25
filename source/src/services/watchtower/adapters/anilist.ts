import { AdapterError, type RemoteItem, type RemoteWork, type SourceAdapter, type SourceRecord, type TrackedWork } from '../types';
import { fetchJson } from '../http';

const ENDPOINT = 'https://graphql.anilist.co';

interface AniListMedia {
  id: number;
  title: { romaji?: string; english?: string; native?: string };
  description?: string;
  startDate?: { year?: number };
  status?: string;
  episodes?: number | null;
  chapters?: number | null;
  format?: string;
  siteUrl?: string;
  airingSchedule?: { nodes: Array<{ episode: number; airingAt: number }> };
}

async function query<T>(body: { query: string; variables?: Record<string, unknown> }, signal?: AbortSignal): Promise<T> {
  const data = await fetchJson<{ data: T; errors?: Array<{ message: string }> }>(ENDPOINT, {
    signal,
    init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  });
  if (data.errors?.length) throw new AdapterError(data.errors[0].message, 'unavailable', true);
  return data.data;
}

const MEDIA_FIELDS = 'id title{romaji english native} description(asHtml:false) startDate{year} status episodes chapters format siteUrl';

/** AniList: public GraphQL API with CORS. The media id is the stable identity. */
export const anilistAdapter: SourceAdapter = {
  id: 'anilist',
  name: 'AniList',
  works: ['anime', 'manga'],
  capabilities: { feed: false, api: true, linkOnly: false },
  licenceNote: 'Public GraphQL API. Episode and chapter metadata only; content is never fetched.',

  async search(_source: SourceRecord, text: string, signal?: AbortSignal): Promise<RemoteWork[]> {
    const data = await query<{ Page: { media: AniListMedia[] } }>(
      {
        query: `query($search:String){Page(perPage:12){media(search:$search,sort:SEARCH_MATCH){${MEDIA_FIELDS}}}}`,
        variables: { search: text },
      },
      signal,
    );
    return (data.Page?.media ?? []).map((row) => ({
      externalId: String(row.id),
      title: row.title.english ?? row.title.romaji ?? row.title.native ?? 'Untitled',
      description: row.description?.replace(/<[^>]+>/g, '') ?? undefined,
      year: row.startDate?.year,
      status: row.status,
      type: row.format === 'NOVEL' ? ('novel' as const) : row.episodes || row.format === 'TV' ? ('anime' as const) : ('manga' as const),
      url: row.siteUrl,
    }));
  },

  async describeWork(_source: SourceRecord, ref: string, signal?: AbortSignal) {
    const data = await query<{ Media: AniListMedia }>(
      { query: `query($id:Int){Media(id:$id){${MEDIA_FIELDS}}}`, variables: { id: Number(ref) } },
      signal,
    );
    if (!data.Media) throw new AdapterError('work not found on AniList', 'shape', false);
    return { title: data.Media.title.english ?? data.Media.title.romaji ?? 'Untitled', url: data.Media.siteUrl };
  },

  async listItems(_source: SourceRecord, tracked: TrackedWork, signal?: AbortSignal): Promise<RemoteItem[]> {
    const id = Number(tracked.sourceRef);
    if (!id) throw new AdapterError('tracked work has no AniList id', 'shape', false);
    const data = await query<{ Media: AniListMedia }>(
      {
        query: `query($id:Int){Media(id:$id){id episodes chapters siteUrl airingSchedule(perPage:30,notYetAired:false){nodes{episode airingAt}}}}`,
        variables: { id },
      },
      signal,
    );
    const media = data.Media;
    if (!media) throw new AdapterError('work not found on AniList', 'shape', false);
    const nodes = media.airingSchedule?.nodes ?? [];
    if (nodes.length) {
      return nodes
        .slice()
        .sort((a, b) => b.episode - a.episode)
        .map((node) => ({
          externalId: `ep-${media.id}-${node.episode}`,
          label: `Episode ${node.episode}`,
          number: node.episode,
          publishedAt: node.airingAt ? node.airingAt * 1000 : undefined,
          url: media.siteUrl,
        }));
    }
    // Manga: AniList publishes a chapter total, not a per-chapter release list.
    // Only the latest few numbers are derived, and they are labelled as the
    // metadata total so nothing claims a release date the source never gave.
    if (tracked.type !== 'anime') {
      const chapters = media.chapters ?? 0;
      if (!chapters) throw new AdapterError('AniList has no chapter data for this title', 'shape', false);
      return Array.from({ length: Math.min(chapters, 3) }, (_, i) => {
        const chapter = chapters - i;
        return {
          externalId: `ch-${media.id}-${chapter}`,
          label: `Chapter ${chapter} (حسب AniList)`,
          number: chapter,
          url: media.siteUrl,
        };
      });
    }
    const total = media.episodes ?? 0;
    if (!total) throw new AdapterError('AniList has no episode data for this title', 'shape', false);
    return Array.from({ length: Math.min(total, 30) }, (_, i) => {
      const episode = total - i;
      return {
        externalId: `ep-${media.id}-${episode}`,
        label: `Episode ${episode}`,
        number: episode,
        url: media.siteUrl,
      };
    });
  },
};
