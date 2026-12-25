import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { fetchViews, recordView, shortCount, type WorkViews } from '../../services/api/views';

/** One request per screen, not one per card. */
export function useViews(workIds: string[]): Record<string, WorkViews> {
  const [views, setViews] = useState<Record<string, WorkViews>>({});
  // One call covers a whole screen: the batch route takes up to a thousand ids.
  const key = workIds.slice(0, 300).join(',');
  useEffect(() => {
    if (!key) return;
    let alive = true;
    fetchViews(key.split(',')).then((rows) => {
      if (alive) setViews(rows);
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return views;
}

export function ViewsBadge({ views, workId }: { views: Record<string, WorkViews>; workId: string }) {
  const { lang } = useI18n();
  const row = views[workId];
  // No answer means no badge: a zero would be a claim we cannot support.
  if (!row || !row.total) return null;
  return (
    <span className="flex items-center gap-1 text-[9px] text-muted" data-testid={`views-${workId}`}>
      <Eye size={10} />
      {shortCount(row.total, lang === 'ar' ? 'ar' : 'en')}
    </span>
  );
}

export function WorkViewsLine({ workId, chapterCount }: { workId: string; chapterCount?: number }) {
  const { t } = useI18n();
  const views = useViews([workId]);
  const row = views[workId];

  useEffect(() => {
    void recordView(workId);
  }, [workId]);

  if (!row) return null;
  return (
    <p className="text-[11px] text-muted" data-testid="work-views">
      {t('views.total').replace('{n}', String(row.total))}
      {chapterCount ?? row.chapterCount ? ` · ${t('views.chapters').replace('{n}', String(chapterCount ?? row.chapterCount))}` : ''}
    </p>
  );
}
