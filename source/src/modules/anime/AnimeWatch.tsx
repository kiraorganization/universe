import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Play, Tv } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Card } from '../../components/ui/Card';
import { OFFICIAL_CHANNELS, PLATFORMS, channelSearchUrl, youtubeWatchUrl } from '../../services/discovery/animeSources';

declare global {
  interface Window {
    YT?: {
      Player: new (el: HTMLElement | string, options: Record<string, unknown>) => {
        destroy?: () => void;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;

/** Loads YouTube's own player API once, so a refused video reports itself. */
function loadPlayerApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('player-api-timeout')), 12000);
    const done = () => {
      window.clearTimeout(timer);
      resolve();
    };
    window.onYouTubeIframeAPIReady = done;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('player-api-failed'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

/**
 * The official video a source publishes for this work, played inside the app.
 * When YouTube refuses it (embedding disabled, region, removed) the screen says
 * so in Arabic and offers the way out to YouTube itself — never a black box.
 */
export function AnimeWatch({
  title,
  titleEn,
  trailerId,
  episodes,
  seasonYear,
  format,
}: {
  title: string;
  titleEn?: string;
  trailerId?: string;
  episodes?: number;
  seasonYear?: number;
  format?: string;
}) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<'idle' | 'ready' | 'blocked'>(trailerId ? 'idle' : 'blocked');

  useEffect(() => {
    if (!trailerId || !host.current) return;
    let player: { destroy?: () => void } | undefined;
    let cancelled = false;
    void loadPlayerApi()
      .then(() => {
        if (cancelled || !host.current || !window.YT) return;
        player = new window.YT.Player(host.current, {
          videoId: trailerId,
          playerVars: { rel: 0, playsinline: 1 },
          events: {
            onReady: () => !cancelled && setState('ready'),
            // 2, 5, 100, 101 and 150 all mean the player will not show this video.
            onError: () => !cancelled && setState('blocked'),
          },
        });
      })
      .catch(() => !cancelled && setState('blocked'));
    return () => {
      cancelled = true;
      player?.destroy?.();
    };
  }, [trailerId]);

  const searchTitle = titleEn || title;

  return (
    <Card className="p-4" data-testid="anime-watch">
      <div className="mb-2 flex items-center gap-2">
        <Tv size={16} className="text-primaryLight" />
        <p className="text-sm font-medium text-ink">{t('anime.watchTitle')}</p>
      </div>
      <p className="mb-2 text-[11px] leading-5 text-muted" data-testid="anime-watch-note">
        {t('anime.watchNote')}
      </p>

      {episodes || seasonYear || format ? (
        <p className="mb-3 text-[11px] font-medium text-primaryLight" data-testid="anime-length">
          {[
            episodes ? t('anime.episodeCount').replace('{n}', String(episodes)) : null,
            format ? format.replace(/_/g, ' ') : null,
            seasonYear ? String(seasonYear) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ) : null}

      <div className="mb-3 grid grid-cols-2 gap-2">
        {PLATFORMS.map((platform) => (
          <a
            key={platform.name}
            href={platform.url(platform.prefer === 'ar' ? title : searchTitle)}
            target="_blank"
            rel="noreferrer"
            data-testid="platform-link"
            className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-center text-[12px] font-medium text-primaryLight hover:bg-primary/20"
          >
            {t('anime.watchOn').replace('{name}', platform.name)}
          </a>
        ))}
      </div>

      {trailerId && state !== 'blocked' ? (
        <div className="mb-3 overflow-hidden rounded-xl border border-line/70">
          <div className="relative aspect-video w-full bg-black">
            <div ref={host} className="absolute inset-0 h-full w-full" data-testid="anime-player" />
          </div>
        </div>
      ) : (
        <div className="mb-3 rounded-xl border border-line/70 bg-bg/60 p-3" data-testid="anime-watch-blocked">
          <p className="text-[12px] text-ink">{t('anime.watchBlocked')}</p>
          {trailerId ? (
            <a
              href={youtubeWatchUrl(trailerId)}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-[12px] text-primaryLight"
            >
              <ExternalLink size={13} /> {t('anime.openOnYouTube')}
            </a>
          ) : null}
        </div>
      )}

      <div className="space-y-2">
        {OFFICIAL_CHANNELS.map((channel) => (
          <a
            key={channel.handle}
            href={channelSearchUrl(channel.handle, searchTitle)}
            target="_blank"
            rel="noreferrer"
            data-testid="official-channel"
            className="flex items-center justify-between rounded-lg border border-line/70 px-3 py-2 text-[12px] text-ink hover:bg-card/70"
          >
            <span className="flex items-center gap-2">
              <Play size={13} className="text-primaryLight" />
              {channel.name}
            </span>
            <span className="max-w-[45%] truncate text-[10px] text-muted">{channel.note}</span>
          </a>
        ))}
      </div>
    </Card>
  );
}
