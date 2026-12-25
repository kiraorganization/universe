import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../../components/ui/Card';
import { useI18n } from '../../app/i18n';
import { readFollows } from '../../components/community/FollowButton';
import { coverOf, displayTitle, loadAllSections, type SectionWork } from '../../services/library/sections';

/** The works this device follows, in the order they were followed. */
export function FollowsPage() {
  const { t } = useI18n();
  const [rows, setRows] = useState<SectionWork[] | null>(null);
  const [missing, setMissing] = useState(0);

  useEffect(() => {
    const ids = readFollows();
    if (!ids.length) {
      setRows([]);
      return;
    }
    let alive = true;
    loadAllSections()
      .then((all) => {
        if (!alive) return;
        const byId = new Map(all.map((row) => [row.id, row]));
        const found: SectionWork[] = [];
        let lost = 0;
        for (const id of ids) {
          const row = byId.get(id);
          if (row) found.push(row);
          else lost += 1;
        }
        setRows(found);
        setMissing(lost);
      })
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-4" data-testid="follows-page">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t('follow.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('follow.subtitle')}</p>
      </header>
      {rows === null ? (
        <p className="py-10 text-center text-sm text-muted">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-center text-[12px] text-muted">{t('follow.empty')}</Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8" data-testid="follows-grid">
          {rows.map((work) => (
            <Card key={work.id} className="overflow-hidden p-0">
              <Link to={`/sections/${work.section}/${work.id}`} className="block">
                <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                  {coverOf(work) ? (
                    <img src={coverOf(work) as string} alt={displayTitle(work) ?? ''} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[11px] text-muted">{t('facts.noCover')}</div>
                  )}
                </div>
                <p className="line-clamp-2 p-2 text-[12px] text-ink">{displayTitle(work) ?? work.id}</p>
              </Link>
            </Card>
          ))}
        </div>
      )}
      {missing > 0 ? (
        <p className="text-[11px] text-muted" data-testid="follows-missing">
          {t('follow.missing').replace('{n}', String(missing))}
        </p>
      ) : null}
    </div>
  );
}
