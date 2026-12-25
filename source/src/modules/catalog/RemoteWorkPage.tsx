import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { proxiedUrl } from '../../services/discovery/arabicChapters';
import { man9aWork, type Man9aWork } from '../../services/discovery/man9a';

/**
 * A work that lives on the Arabic source: its own page with the whole chapter
 * list, from the first chapter to the newest one, with the newest marked so a
 * person can carry on where the updates are.
 */
export function RemoteWorkPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const slug = params.get('slug') ?? '';
  const kind = (params.get('kind') === 'manhua' ? 'manhua' : 'manhwa') as 'manhwa' | 'manhua';
  const newest = params.get('new') ?? '';
  const [work, setWork] = useState<Man9aWork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!slug) {
      setError('failed');
      return;
    }
    let alive = true;
    setWork(null);
    setError(null);
    // Five seconds, then the page says what happened. A source that never answers
    // must not leave the page turning a spinner and calling the work "loading"
    // for as long as the tab is open.
    const deadline = new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error('timeout')), 5000);
    });
    Promise.race([man9aWork(slug, kind), deadline])
      .then((data) => {
        if (alive) setWork(data as Man9aWork);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error && err.message === 'timeout' ? 'timeout' : 'failed');
      });
    return () => {
      alive = false;
    };
  }, [slug, kind, retry]);

  const openChapter = (n: string, url: string) => {
    // Read inside the app; the source page stays reachable from the reader.
    const query = new URLSearchParams({ src: 'm9', slug: slug ?? '', n });
    navigate(`/manga/${slug}/stream/${n}?${query.toString()}`);
  };

  return (
    <div className="space-y-4 py-2" data-testid="source-work">
      <Link to="/catalog" className="inline-flex items-center gap-1 text-[12px] text-muted" data-testid="source-work-back">
        <ArrowLeft size={14} /> {t('common.back')}
      </Link>

      {error ? (
        <p className="rounded-xl2 border border-line bg-surface p-4 text-[12px] text-danger" data-testid="source-work-error">
          {error === 'timeout' ? t('sourceWork.timeout') : t('sourceWork.failed')}
        </p>
      ) : null}

      <section className="flex flex-wrap gap-4 rounded-xl2 border border-line bg-surface p-4">
        <div className="h-[132px] w-[88px] shrink-0 overflow-hidden rounded-lg bg-card">
          {work?.cover ? (
            <img src={proxiedUrl(work.cover)} alt={work.title} className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-2xl font-semibold text-muted">
              {(work?.title ?? slug).slice(0, 1)}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-[16px] font-semibold text-ink" data-testid="source-work-title">
            {work?.title && work.title !== slug ? work.title : t('common.unknown')}
          </h1>
          <p className="mt-1 text-[11px] text-primaryLight">{t(kind === 'manhua' ? 'catalog.manhua' : 'catalog.manhwa')}</p>
          <p className="mt-2 text-[11px] text-muted" data-testid="source-work-count">
            {work
              ? work.chapters.length
                ? t('sourceWork.chapters').replace('{n}', String(work.chapters.length))
                : t('sourceWork.noChapters')
              : error
                ? t('sourceWork.unavailable')
                : t('common.loading')}
          </p>
          {error ? (
            <button
              type="button"
              onClick={() => setRetry((n) => n + 1)}
              className="mt-2 rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-ink"
              data-testid="source-work-retry"
            >
              {t('common.retry')}
            </button>
          ) : null}
          {work?.chapters.length ? (
            <button
              type="button"
              onClick={() => {
                const last = work.chapters[work.chapters.length - 1];
                if (last) openChapter(last.n, last.url);
              }}
              data-testid="source-work-last"
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-medium text-white"
            >
              <BookOpen size={14} /> {t('sourceWork.readLast')}
            </button>
          ) : null}
        </div>
      </section>

      {work?.chapters.length ? (
        <section className="rounded-xl2 border border-line bg-surface p-3" data-testid="source-work-chapters">
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('work.chapters')}</h2>
          <ul className="max-h-[420px] space-y-1 overflow-y-auto pe-1">
            {work.chapters.map((chapter) => {
              const isNew = chapter.n === newest;
              return (
                <li key={chapter.n}>
                  <button
                    type="button"
                    onClick={() => openChapter(chapter.n, chapter.url)}
                    data-testid={`source-chapter-${chapter.n}`}
                    className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[12px] ${
                      isNew ? 'border-primary/60 bg-primary/10 text-ink' : 'border-line/60 text-ink'
                    }`}
                  >
                    <span>
                      {t('latest.chapter')} {chapter.n}
                      {isNew ? <span className="ms-2 rounded bg-primary px-1.5 py-0.5 text-[10px] text-white">{t('sourceWork.newest')}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
