import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search as SearchIcon, SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useCategories, useFavoriteIds, useWorks } from '../../hooks/useLibrary';
import { Input, Select } from '../../components/ui/Field';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { WorkCard } from '../../components/media-cards/WorkCard';
import { EmptyState } from '../../components/ui/EmptyState';
import type { LibraryStatus, WorkStatus, WorkType } from '../../types';
import { addCatalogWorkToLibrary, catalogCover, loadAllWorks, type CatalogWork } from '../../services/catalog/catalog';
import { searchCatalog } from '../../services/search/arabicSearch';
import { arabicName, loadAllSections, searchSections, sectionLabel, type SectionWork } from '../../services/library/sections';
import { inSections, sectionNameIndex } from '../../services/library/identity';

function dedupeWorks<T extends { title: string; titleEn?: string | null }>(list: T[]): T[] {
  // The same work can reach the screen twice: added to the shelf twice, or
  // present in the shelf and in the catalogue. One card per work.
  const key = (value: string) =>
    value
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of list) {
    const id = key(item.title || item.titleEn || '');
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    out.push(item);
  }
  return out;
}

export function SearchPage() {
  const { t } = useI18n();
  const works = useWorks();
  const categories = useCategories() ?? [];
  const favorites = useFavoriteIds();

  const [query, setQuery] = useState('');
  const [type, setType] = useState<WorkType | 'all'>('all');
  const [status, setStatus] = useState<WorkStatus | 'all'>('all');
  const [shelf, setShelf] = useState<LibraryStatus | 'all'>('all');
  const [minRating, setMinRating] = useState(0);
  const [categoryId, setCategoryId] = useState('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const navigate = useNavigate();
  // The catalogue is searched too: the person's own shelf is small, and a name
  // typed in Arabic has to find the work even before it is added.
  const [catalogHits, setCatalogHits] = useState<CatalogWork[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [sectionHits, setSectionHits] = useState<SectionWork[]>([]);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  // The sections already show this work under its own Arabic name; the
  // catalogue's second copy is the same work and is not printed again.
  const [sectionIndex, setSectionIndex] = useState<Set<string>>(new Set());
  useEffect(() => {
    let alive = true;
    sectionNameIndex().then((index) => alive && setSectionIndex(index)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setCatalogHits([]);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setCatalogLoading(true);
      loadAllWorks()
        .then((all) => {
          if (!alive) return;
          setCatalogHits(searchCatalog(all, text, 30).map((hit) => hit.work));
        })
        .catch(() => undefined)
        .finally(() => alive && setCatalogLoading(false));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  // The expanded library is searched too, so the works it added are findable
  // from the same box as everything else.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setSectionHits([]);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      loadAllSections()
        .then((rows) => alive && setSectionHits(searchSections(rows, text, 24)))
        .catch(() => undefined);
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const openCatalogWork = async (work: CatalogWork) => {
    const id = await addCatalogWorkToLibrary(work);
    if (id) navigate(`/manga/${id}`);
  };

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (works ?? []).filter((w) => {
      if (type !== 'all' && w.type !== type) return false;
      if (status !== 'all' && w.status !== status) return false;
      if (shelf !== 'all' && w.libraryStatus !== shelf) return false;
      if (minRating && (w.rating ?? 0) < minRating) return false;
      if (categoryId !== 'all' && !w.categoryIds.includes(categoryId)) return false;
      if (!q) return true;
      const catNames = w.categoryIds
        .map((id) => categories.find((c) => c.id === id)?.name ?? '')
        .join(' ')
        .toLowerCase();
      return (
        w.title.toLowerCase().includes(q) ||
        (w.titleEn ?? '').toLowerCase().includes(q) ||
        (w.authorName ?? '').toLowerCase().includes(q) ||
        (w.description ?? '').toLowerCase().includes(q) ||
        catNames.includes(q)
      );
    });
  }, [works, query, type, status, shelf, minRating, categoryId, categories]);

  const uniqueResults = useMemo(() => dedupeWorks(results), [results]);

  // The same work must not appear twice on one screen: a work already on the
  // shelf is not repeated from the catalogue, and a work the catalogue already
  // shows is not repeated from the library sections.
  const foldName = (value: string | undefined | null) =>
    String(value || '')
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  const shelfKeys = useMemo(
    () => new Set(uniqueResults.flatMap((work) => [foldName(work.title), foldName(work.titleEn)].filter(Boolean))),
    [uniqueResults],
  );

  // The sections are the richer record of a work, so they win: the catalogue
  // only adds works the sections do not already show, and the shelf is never
  // repeated from either.
  const shownSectionHits = useMemo(
    () =>
      sectionHits.filter((work) => {
        const keys = [foldName(arabicName(work)), foldName(work.title_english), foldName(work.title_original)].filter(Boolean);
        return !keys.some((key) => shelfKeys.has(key));
      }),
    [sectionHits, shelfKeys],
  );

  const catalogOnly = useMemo(
    () =>
      dedupeWorks(catalogHits)
        .filter((row) => !inSections(sectionIndex, [row.title, row.titleAr, ...(Array.isArray(row.aliases) ? row.aliases : [])]))
        .filter((row) => !shelfKeys.has(foldName(row.title)) && !shelfKeys.has(foldName(row.titleAr))),
    [catalogHits, sectionIndex, shelfKeys],
  );

  const unifiedCount = uniqueResults.length + shownSectionHits.length + catalogOnly.length;

  const reset = () => {
    setType('all');
    setStatus('all');
    setShelf('all');
    setMinRating(0);
    setCategoryId('all');
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t('search.title')}</h1>
      </header>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <SearchIcon size={15} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search.placeholder')}
            className="ps-9"
            aria-label={t('search.title')}
            data-testid="search-input"
          />
        </div>
        <Button
          variant={showAdvanced ? 'primary' : 'secondary'}
          icon={<SlidersHorizontal size={15} />}
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
        >
          {t('search.advanced')}
        </Button>
      </div>

      {showAdvanced ? (
        <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="search-filters">
          <label className="space-y-1.5 text-[12px] text-muted">
            <span>{t('search.type')}</span>
            <Select value={type} onChange={(e) => setType(e.target.value as WorkType | 'all')}>
              <option value="all">{t('common.all')}</option>
              <option value="manga">Manga / Manhwa</option>
              <option value="anime">Anime</option>
              <option value="novel">Novel</option>
              <option value="book">Book</option>
            </Select>
          </label>
          <label className="space-y-1.5 text-[12px] text-muted">
            <span>{t('search.status')}</span>
            <Select value={status} onChange={(e) => setStatus(e.target.value as WorkStatus | 'all')}>
              <option value="all">{t('common.all')}</option>
              <option value="ongoing">{t('work.status.ongoing')}</option>
              <option value="completed">{t('work.status.completed')}</option>
              <option value="hiatus">{t('work.status.hiatus')}</option>
              <option value="planned">{t('work.status.planned')}</option>
            </Select>
          </label>
          <label className="space-y-1.5 text-[12px] text-muted">
            <span>{t('search.libraryStatus')}</span>
            <Select value={shelf} onChange={(e) => setShelf(e.target.value as LibraryStatus | 'all')}>
              <option value="all">{t('common.all')}</option>
              <option value="reading">{t('library.reading')}</option>
              <option value="watching">{t('library.watching')}</option>
              <option value="completed">{t('library.completed')}</option>
              <option value="paused">{t('library.paused')}</option>
              <option value="plan_to_read">{t('library.planToRead')}</option>
              <option value="plan_to_watch">{t('library.planToWatch')}</option>
            </Select>
          </label>
          <label className="space-y-1.5 text-[12px] text-muted">
            <span>{t('search.category')}</span>
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="all">{t('common.all')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1.5 text-[12px] text-muted">
            <span>
              {t('search.minRating')} ({minRating})
            </span>
            <input
              type="range"
              min={0}
              max={5}
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              className="w-full"
            />
          </label>
          <div className="flex items-end">
            <Button variant="ghost" onClick={reset} className="w-full">
              {t('common.clear')}
            </Button>
          </div>
        </Card>
      ) : null}

      <p className="text-xs text-muted" data-testid="search-count">
        {t('search.results')}: {unifiedCount}
        {catalogLoading ? ' …' : ''}
      </p>

      {unifiedCount ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10" data-testid="search-results">
          {uniqueResults.map((work) => (
            <WorkCard key={`shelf-${work.id}`} work={work} favorite={favorites?.has(work.id)} />
          ))}
          {shownSectionHits.map((work) => (
            <Link
              key={`section-${work.section}-${work.id}`}
              to={`/sections/${work.section}/${work.id}`}
              data-testid={`search-section-${work.id}`}
              className="overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
            >
              <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                {work.cover_url ? (
                  <img src={work.cover_url} alt={arabicName(work) ?? work.title_english ?? ''} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-[10px] text-muted">مفيش غلاف</div>
                )}
              </div>
              <div className="space-y-0.5 p-2">
                <span className="inline-block rounded bg-primary/15 px-1.5 py-0.5 text-[9px] text-primaryLight">{t('nav.sections')}</span>
                <p className="line-clamp-2 text-[11px] text-ink">{arabicName(work) ?? work.title_english ?? work.title_original}</p>
                <p className="text-[10px] text-muted">{sectionLabel(work.section)}</p>
              </div>
            </Link>
          ))}
          {catalogOnly.map((work) => {
            const cover = catalogCover(work);
            return (
              <button
                key={`catalog-${work.id}`}
                type="button"
                onClick={() => void openCatalogWork(work)}
                data-testid={`search-catalog-${work.id}`}
                className="overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                  {cover && !broken.has(work.id) ? (
                    <img
                      src={cover}
                      alt={work.title}
                      loading="lazy"
                      onError={() => setBroken((prev) => new Set(prev).add(work.id))}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-[24px] font-semibold text-muted">
                      {(work.titleAr || work.title).slice(0, 1)}
                    </span>
                  )}
                </div>
                <div className="space-y-0.5 p-2">
                  <span className="inline-block rounded bg-line/60 px-1.5 py-0.5 text-[9px] text-muted">{t('nav.catalog')}</span>
                  <p className="line-clamp-2 text-[11px] leading-4 text-ink">{work.titleAr || work.title}</p>
                </div>
              </button>
            );
          })}
        </div>
      ) : catalogLoading ? (
        <div className="rounded-xl border border-line/70 bg-surface p-6 text-center text-sm text-muted" data-testid="search-catalog-loading">
          {t('search.catalogLoading')}
        </div>
      ) : (
        <EmptyState icon={<SearchIcon size={22} />} title={t('common.noResults')} body={t('search.empty')} />
      )}
    </div>
  );
}
