import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Trash2 } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Card } from '../../components/ui/Card';
import { deleteEpisode, formatBytes, listEpisodes } from '../../services/storage/episodes';
import type { Episode } from '../../types';

/** The episodes this person brought for one work, in number order. */
export function EpisodeList({ workId }: { workId: string }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Episode[] | null>(null);

  const load = () => {
    void listEpisodes(workId).then(setRows).catch(() => setRows([]));
  };

  useEffect(() => {
    load();
    // The list is local, so a refresh on focus keeps it honest after a delete.
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId]);

  if (!rows?.length) return null;

  return (
    <Card className="p-4 sm:p-5" data-testid="episode-list">
      <h2 className="mb-3 text-[15px] font-semibold text-ink">{t('anime.episodesOnDevice')}</h2>
      <ul className="space-y-1">
        {rows.map((episode) => (
          <li
            key={episode.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-line/60 px-2 py-1.5"
            data-testid="episode-row"
          >
            <Link
              to={`/anime/${workId}/watch/${episode.id}`}
              className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-ink"
            >
              <Play size={13} className="shrink-0 text-primaryLight" />
              <span className="truncate">{episode.title}</span>
              <span className="shrink-0 text-[10px] text-primaryLight">{t('anime.onDevice')}</span>
            </Link>
            <span className="shrink-0 text-[10px] text-muted">{formatBytes(episode.size)}</span>
            <button
              type="button"
              aria-label={t('common.delete')}
              data-testid="episode-delete"
              onClick={() => {
                void deleteEpisode(episode.id).then(load);
              }}
              className="rounded-lg p-1 text-muted hover:text-danger"
            >
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
