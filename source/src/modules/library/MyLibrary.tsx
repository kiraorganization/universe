import { useEffect } from 'react';
import { useMemo, useState } from 'react';
import { LibraryBig } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useFavoriteIds, useProgressMap, useWorks } from '../../hooks/useLibrary';
import { Tabs } from '../../components/ui/Tabs';
import { WorkCard } from '../../components/media-cards/WorkCard';
import { EmptyState } from '../../components/ui/EmptyState';
import { CardSkeleton } from '../../components/ui/Skeleton';

type Shelf = 'all' | 'reading' | 'watching' | 'completed' | 'paused' | 'plan_to_read' | 'plan_to_watch' | 'favorites';

export function MyLibrary() {
  useEffect(() => {
    // Covers that failed to save when the work was added are fetched again once,
    // quietly, so a blank frame does not stay blank forever.
    void import('../../services/catalog/catalog').then((m) => m.repairLibraryCovers().catch(() => 0));
  }, []);
  const { t } = useI18n();
  const works = useWorks();
  const favorites = useFavoriteIds();
  const progress = useProgressMap();
  const [shelf, setShelf] = useState<Shelf>('all');

  const list = useMemo(() => {
    // The same work can reach the shelf twice, once per source it was added from.
    // It is drawn once; the copy with the most progress leads.
    const raw = works ?? [];
    const seen = new Map<string, (typeof raw)[number]>();
    const fold = (value: string) =>
      String(value || '')
        .toLowerCase()
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    for (const work of raw) {
      const key = fold(work.title) || fold(work.titleEn ?? '') || work.id;
      const current = seen.get(key);
      if (!current) {
        seen.set(key, work);
        continue;
      }
      const score = (w: (typeof raw)[number]) =>
        (progress?.get(w.id) ? 2 : 0) + (w.coverMediaId ? 1 : 0) + (w.updatedAt ?? 0) / 1e13;
      if (score(work) > score(current)) seen.set(key, work);
    }
    const all = [...seen.values()];
    // "الكل" is the default: every work the person owns, whatever its status and
    // whatever its type, so nothing looks missing because of the opening tab.
    if (shelf === 'all') return all;
    if (shelf === 'favorites') return all.filter((w) => favorites?.has(w.id));
    return all.filter((w) => w.libraryStatus === shelf);
  }, [works, shelf, favorites, progress]);

  const count = (value: Shelf) => {
    const all = works ?? [];
    if (value === 'all') return all.length;
    if (value === 'favorites') return all.filter((w) => favorites?.has(w.id)).length;
    return all.filter((w) => w.libraryStatus === value).length;
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t('library.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('library.subtitle')}</p>
      </header>

      <Tabs
        value={shelf}
        onChange={setShelf}
        tabs={[
          { id: 'all', label: t('library.all'), count: count('all') },
          { id: 'reading', label: t('library.reading'), count: count('reading') },
          { id: 'watching', label: t('library.watching'), count: count('watching') },
          { id: 'completed', label: t('library.completed'), count: count('completed') },
          { id: 'paused', label: t('library.paused'), count: count('paused') },
          { id: 'plan_to_read', label: t('library.planToRead'), count: count('plan_to_read') },
          { id: 'plan_to_watch', label: t('library.planToWatch'), count: count('plan_to_watch') },
          { id: 'favorites', label: t('library.favorites'), count: count('favorites') },
        ]}
      />

      {works === undefined ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : list.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10" data-testid="library-grid">
          {list.map((work) => (
            <WorkCard key={work.id} work={work} favorite={favorites?.has(work.id)} progress={null} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<LibraryBig size={22} />} title={t('library.empty')} body={t('home.emptyBody')} />
      )}
    </div>
  );
}
