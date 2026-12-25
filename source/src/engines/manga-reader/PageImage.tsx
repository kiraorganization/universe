import { useEffect, useState } from 'react';
import { AlertTriangle, ImageOff, Loader2, RotateCcw } from 'lucide-react';
import { db } from '../../database/db';
import { useI18n } from '../../app/i18n';
import { cn } from '../../utils/cn';
import type { Page } from '../../types';

type Fit = 'contain' | 'width' | 'height' | 'original';

type State = 'loading' | 'ready' | 'error' | 'missing';

/**
 * One page image with its own loading, retry and error state (§4).
 * The box reserves the page's aspect ratio up front, so a late or differently
 * sized image can never reflow the reader into another mode.
 */
export function PageImage({
  page,
  fit = 'contain',
  className,
  onVisible,
  eager,
}: {
  page: Page;
  fit?: Fit;
  className?: string;
  onVisible?: () => void;
  eager?: boolean;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<State>(page.status === 'missing' ? 'missing' : 'loading');
  const [url, setUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (page.status === 'missing') {
      setState('missing');
      return;
    }
    let alive = true;
    let created: string | null = null;
    setState('loading');
    setUrl(null);
    db.media_files
      .get(page.mediaId)
      .then((media) => {
        if (!alive) return;
        if (!media) {
          setState('missing');
          return;
        }
        created = URL.createObjectURL(media.blob);
        setUrl(created);
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [page.mediaId, page.status, attempt]);

  const aspect = page.width && page.height ? `${page.width} / ${page.height}` : '2 / 3';
  const fitClass =
    fit === 'width'
      ? 'w-full h-auto'
      : fit === 'height'
        ? 'h-full w-auto max-w-none'
        : fit === 'original'
          ? 'max-w-none h-auto w-auto'
          : 'max-h-full max-w-full';

  return (
    <div
      className={cn('relative flex items-center justify-center overflow-hidden', className)}
      style={fit === 'width' ? undefined : { aspectRatio: aspect }}
      data-page-index={page.index}
      data-testid={`page-${page.index}`}
    >
      {url ? (
        <img
          src={url}
          alt={`${t('reader.page')} ${page.index + 1}`}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={() => {
            setState('ready');
            onVisible?.();
          }}
          onError={() => setState('error')}
          className={cn('select-none object-contain transition-opacity duration-200', fitClass, state === 'ready' ? 'opacity-100' : 'opacity-0')}
          draggable={false}
        />
      ) : null}

      {state === 'loading' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/40 text-muted">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-[11px]">{t('reader.loading')}</span>
        </div>
      ) : null}

      {state === 'error' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-danger/5 px-4 text-center">
          <AlertTriangle size={18} className="text-danger" />
          <span className="text-[11px] text-danger">{t('reader.imageError')}</span>
          <button
            type="button"
            onClick={() => setAttempt((a) => a + 1)}
            className="mt-1 inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] text-ink"
          >
            <RotateCcw size={12} />
            {t('reader.retry')}
          </button>
        </div>
      ) : null}

      {state === 'missing' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/40 text-center">
          <ImageOff size={18} className="text-warn" />
          <span className="text-[11px] text-warn">{t('reader.missing')}</span>
        </div>
      ) : null}
    </div>
  );
}
