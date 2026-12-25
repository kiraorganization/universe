import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flame } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { proxiedUrl } from '../../services/discovery/arabicChapters';

/**
 * The works the Arabic source updates most, built at build time from the source
 * itself. A work only appears here when its newest chapter was opened during the
 * build and answered with pictures, so every card leads to something readable.
 * The card states the chapter count and the newest chapter the source lists.
 */
interface TrendingWork {
  slug: string;
  kind: 'manhwa' | 'manhua';
  title: string;
  cover: string | null;
  chapters: number;
  latest: number;
  pages: number;
}

export function TrendingSource({ limit = 12 }: { limit?: number }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [works, setWorks] = useState<TrendingWork[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [broken, setBroken] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    fetch(`${import.meta.env.BASE_URL}trending.json`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { works?: TrendingWork[] }) => {
        if (alive) setWorks((data.works ?? []).slice(0, limit));
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [limit]);

  const open = (work: TrendingWork) => {
    const query = new URLSearchParams({ slug: work.slug, kind: work.kind, new: String(work.latest) });
    navigate(`/source-work?${query.toString()}`);
  };

  const shell = (body: React.ReactNode) => (
    <section className="space-y-2" data-testid="trending-source">
      <div className="flex items-end justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <Flame size={14} className="text-primaryLight" />
          {t('trending.title')}
        </h2>
        <p className="text-[10px] text-muted">{t('trending.hint')}</p>
      </div>
      {body}
    </section>
  );

  if (failed) return null;

  if (!works) {
    return shell(
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-[132px] animate-pulse rounded-xl2 border border-line/60 bg-surface" />
        ))}
      </div>,
    );
  }

  if (!works.length) return null;

  return shell(
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="trending-grid">
      {works.map((work) => (
        <button
          key={work.slug}
          type="button"
          onClick={() => open(work)}
          data-testid={`trending-card-${work.slug}`}
          className="overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
        >
          <span className="block aspect-[2/3] w-full overflow-hidden bg-line/40">
            {work.cover && !broken.has(work.slug) ? (
              <img
                src={proxiedUrl(work.cover)}
                alt=""
                loading="lazy"
                onError={() => setBroken((prev) => new Set(prev).add(work.slug))}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-muted">
                {work.title.slice(0, 1)}
              </span>
            )}
          </span>
          <span className="block px-1.5 pb-1.5 pt-1">
            <span className="line-clamp-2 block text-[10px] leading-4 text-ink">{work.title}</span>
            <span className="mt-0.5 block text-[9px] text-primaryLight" data-testid={`trending-count-${work.slug}`}>
              {t('trending.chapters').replace('{n}', String(work.chapters))}
            </span>
            <span className="block text-[9px] text-muted">
              {t('trending.latest').replace('{n}', String(work.latest))}
            </span>
          </span>
        </button>
      ))}
    </div>,
  );
}
