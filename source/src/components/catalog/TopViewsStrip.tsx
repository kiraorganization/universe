import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { shortCount, topViews } from '../../services/api/views';
import { coverOf, displayTitle, loadAllSections, type SectionWork } from '../../services/library/sections';

/**
 * The works people actually opened most.
 *
 * The counter is the service's own: when it does not answer, the strip is simply
 * not drawn — a made-up ranking would be worse than no ranking.
 */
export function TopViewsStrip() {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<Array<{ work: SectionWork; total: number }> | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([topViews(12), loadAllSections()])
      .then(([top, all]) => {
        if (!alive) return;
        const byId = new Map(all.map((row) => [row.id, row]));
        const out = top
          .map((item) => ({ work: byId.get(item.workId), total: item.total }))
          .filter((row): row is { work: SectionWork; total: number } => Boolean(row.work));
        setRows(out);
      })
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);

  if (!rows || !rows.length) return null;

  return (
    <section className="space-y-2" data-testid="top-views">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-ink">{t('topViews.title')}</h2>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {rows.map(({ work, total }) => (
          <Link
            key={work.id}
            to={`/sections/${work.section}/${work.id}`}
            className="w-28 shrink-0"
            data-testid={`top-view-${work.id}`}
          >
            <div className="aspect-[2/3] w-full overflow-hidden rounded-xl2 border border-line bg-card">
              {coverOf(work) ? (
                <img src={coverOf(work) as string} alt={displayTitle(work) ?? ''} loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center text-[10px] text-muted">{t('facts.noCover')}</div>
              )}
            </div>
            <p className="mt-1 line-clamp-2 text-[11px] text-ink">{displayTitle(work) ?? work.id}</p>
            <p className="flex items-center gap-1 text-[10px] text-muted">
              <Eye size={10} />
              {shortCount(total, lang === 'ar' ? 'ar' : 'en')}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
