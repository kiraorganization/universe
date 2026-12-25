import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Gauge, RotateCcw, RotateCw, SkipForward } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { db } from '../../database/db';
import { listEpisodes, saveProgress } from '../../services/storage/episodes';
import { useMediaUrl } from '../../services/storage/media';
import type { Episode } from '../../types';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/**
 * Plays a video file the person imported. The file comes from IndexedDB through
 * an object URL, so the player never touches the network and works offline.
 * Progress is written back every few seconds and on leaving.
 */
export function EpisodePlayer() {
  const { workId, episodeId } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement | null>(null);
  const [episode, setEpisode] = useState<Episode | null>(null);
  const [next, setNext] = useState<Episode | undefined>();
  const [speed, setSpeed] = useState(1);
  const resumed = useRef(false);
  const url = useMediaUrl(episode?.mediaId);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!episodeId || !workId) return;
      const row = await db.episodes.get(episodeId);
      const list = await listEpisodes(workId);
      if (!alive) return;
      setEpisode(row ?? null);
      const index = list.findIndex((item) => item.id === episodeId);
      setNext(index >= 0 ? list[index + 1] : undefined);
    })();
    return () => {
      alive = false;
    };
  }, [episodeId, workId]);

  /**
   * The episode row loads asynchronously, so the saved second is applied only
   * once both the row and the video's metadata are there — otherwise the resume
   * is silently skipped and the file starts from zero.
   */
  const applyResume = useCallback(() => {
    const element = video.current;
    if (!element || resumed.current || !episode) return;
    const saved = episode?.progress ?? 0;
    if (saved > 3 && (!element.duration || saved < element.duration - 5)) {
      element.currentTime = saved;
    }
    resumed.current = true;
  }, [episode]);

  useEffect(() => {
    if (episode && video.current && video.current.readyState >= 1) applyResume();
  }, [episode, url, applyResume]);

  const persist = useCallback(() => {
    const element = video.current;
    if (!element || !episodeId) return;
    void saveProgress(episodeId, element.currentTime, element.duration || undefined);
  }, [episodeId]);

  useEffect(() => {
    const timer = window.setInterval(persist, 5000);
    const onHide = () => persist();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
      persist();
    };
  }, [persist]);

  const jump = (delta: number) => {
    const element = video.current;
    if (!element) return;
    element.currentTime = Math.max(0, Math.min(element.duration || Infinity, element.currentTime + delta));
  };

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-black" data-testid="episode-player">
      <div className="flex items-center justify-between gap-2 bg-black/80 px-3 py-2 text-white">
        <Link to={`/manga/${workId}`} className="rounded-lg p-2" data-testid="episode-back">
          <ArrowLeft size={18} />
        </Link>
        <p className="min-w-0 flex-1 truncate text-center text-[12px]">
          {episode ? episode.title : t('common.loading')}
        </p>
        <button
          type="button"
          onClick={() => {
            const index = SPEEDS.indexOf(speed);
            const value = SPEEDS[(index + 1) % SPEEDS.length];
            setSpeed(value);
            if (video.current) video.current.playbackRate = value;
          }}
          className="flex items-center gap-1 rounded-lg border border-white/20 px-2 py-1 text-[11px]"
          data-testid="episode-speed"
        >
          <Gauge size={13} /> {speed}×
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-hidden">
        {url ? (
          <video
            ref={video}
            src={url}
            controls
            playsInline
            className="h-full w-full bg-black object-contain"
            data-testid="episode-video"
            onLoadedMetadata={(event) => {
              event.currentTarget.playbackRate = speed;
              applyResume();
            }}
            onEnded={() => {
              persist();
              if (next) navigate(`/anime/${workId}/watch/${next.id}`);
            }}
          />
        ) : (
          <p className="text-sm text-white/70">{t('common.loading')}</p>
        )}
      </div>

      <div className="flex items-center justify-center gap-6 bg-black/80 py-2 text-white">
        <button type="button" onClick={() => jump(-10)} data-testid="episode-back-10" className="p-2">
          <RotateCcw size={18} />
        </button>
        <button type="button" onClick={() => jump(10)} data-testid="episode-forward-10" className="p-2">
          <RotateCw size={18} />
        </button>
        <button
          type="button"
          disabled={!next}
          onClick={() => next && navigate(`/anime/${workId}/watch/${next.id}`)}
          data-testid="episode-next"
          className="flex items-center gap-1 p-2 text-[12px] disabled:opacity-40"
        >
          <SkipForward size={16} /> {t('anime.nextEpisode')}
        </button>
      </div>
    </div>
  );
}
