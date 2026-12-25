import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { LibraryBig, Plus, Search } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useFavoriteIds, useProgressMap, useWorks } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Field';
import { WorkCard } from '../../components/media-cards/WorkCard';
import { EmptyState } from '../../components/ui/EmptyState';
import { AnimeImport } from '../anime/AnimeImport';
import { CardSkeleton } from '../../components/ui/Skeleton';
import { WorkFormModal } from './WorkFormModal';
import type { WorkType } from '../../types';
import { workLanguage, type LibraryLanguage } from '../../services/discovery/language';
import { loadSection, type SectionWork } from '../../services/library/sections';
import { proxiedUrl } from '../../services/discovery/arabicChapters';

/** The name a work is recognised by, whichever language it was added in. */
const foldName = (value: string) =>
  String(value || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export function MangaLibrary({ type = 'manga' }: { type?: WorkType } = {}) {
  const { t } = useI18n();
  const works = useWorks();
  const progress = useProgressMap();
  const favorites = useFavoriteIds();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'updated' | 'title' | 'rating'>('updated');
  const [adding, setAdding] = useState(false);
  const [lang, setLang] = useState<LibraryLanguage>('both');

  // The shelf is read from the device's own database. On a fresh install, or
  // when that database is still opening, the page would sit on skeletons with
  // nothing to show. The published section files are the same works, so they
  // stand in until the database answers, and stay if it never does.
  const kind = String(type);
  const sectionIds = kind === 'manga'
    ? ['korean_manhwa', 'chinese_manhua']
    : kind === 'novel'
      ? ['web_novels', 'light_novels', 'novels']
      : kind === 'book'
        ? ['books']
        : kind === 'comic'
          ? ['comics']
          : [];
  const [fallback, setFallback] = useState<Array<SectionWork & { section: string }> | null>(null);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!sectionIds.length) return;
    let alive = true;
    Promise.all(
      sectionIds.map((id) =>
        loadSection(id)
          .then((rows) => rows.map((row) => ({ ...row, section: id })))
          .catch(() => [] as Array<SectionWork & { section: string }>),
      ),
    ).then((groups) => {
      if (alive) setFallback(groups.flat());
    });
    return () => {
      alive = false;
    };
  }, [sectionIds.join(',')]);
  useEffect(() => {
    if (works !== undefined) return;
    const timer = window.setTimeout(() => setStalled(true), 6000);
    return () => window.clearTimeout(timer);
  }, [works]);
  const showFallback = works !== undefined && works.length === 0 && !!fallback?.length;
  const filteredFallback = useMemo(() => {
    if (!fallback) return [];
    const q = query.trim().toLowerCase();
    const kept: typeof fallback = [];
    const seen = new Set<string>();
    for (const row of fallback) {
      // A work with no chapters and a work with no cover are not shown as cards:
      // a card that opens on nothing is worse than no card.
      if (!row.cover_url) continue;
      if (q && ![row.title_arabic, row.title_english, row.title_original].some((v) => (v ?? '').toLowerCase().includes(q))) continue;
      const key = foldName(row.title_arabic ?? '') || foldName(row.title_english ?? '') || foldName(row.title_original ?? '') || row.id;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(row);
      if (kept.length >= 120) break;
    }
    return kept;
  }, [fallback, query]);

  // The count the empty state reports is the section's own, not the whole library.
  const sectionCount = useMemo(() => (works ?? []).filter((w) => w.type === type).length, [works, type]);
  const list = useMemo(() => {
    const base = (works ?? []).filter(
      (w) => w.type === type && (lang === 'both' || workLanguage(w) === lang),
    );
    const q = query.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (w) =>
            w.title.toLowerCase().includes(q) ||
            (w.titleEn ?? '').toLowerCase().includes(q) ||
            (w.authorName ?? '').toLowerCase().includes(q),
        )
      : base;
    const sorted = filtered.slice();
    if (sort === 'title') sorted.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
    if (sort === 'rating') sorted.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    if (sort === 'updated') sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    // The same work can reach the shelf twice, once from each source it was added
    // from. It is drawn once: the copy the reader actually got furthest in leads,
    // and the other copies are hidden rather than deleted.
    const groups = new Map<string, (typeof sorted)[number]>();
    for (const work of sorted) {
      const key = foldName(work.title) || foldName(work.titleEn ?? '') || work.id;
      const current = groups.get(key);
      if (!current) {
        groups.set(key, work);
        continue;
      }
      const score = (w: (typeof sorted)[number]) =>
        (progress?.get(w.id) ? 2 : 0) + (w.coverMediaId ? 1 : 0) + (w.updatedAt ?? 0) / 1e13;
      if (score(work) > score(current)) groups.set(key, work);
    }
    return [...groups.values()];
  }, [works, query, sort, type, lang, progress]);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ink">{t(`library.title.${type}`)}</h1>
          <p className="mt-1 text-xs text-muted">{t('manga.subtitle')}</p>
        </div>
        <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-testid="manga-add-work">
          {t('manga.addWork')}
        </Button>
      </header>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={15} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('manga.searchPlaceholder')}
            className="ps-9"
            aria-label={t('common.search')}
          />
        </div>
        <Select
          value={lang}
          onChange={(e) => setLang(e.target.value as LibraryLanguage)}
          className="w-auto min-w-[120px]"
          data-testid="library-language"
        >
          <option value="both">{t('lang.both')}</option>
          <option value="ar">{t('lang.ar')}</option>
          <option value="en">{t('lang.en')}</option>
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-auto min-w-[140px]">
          <option value="updated">{t('work.updated')}</option>
          <option value="title">{t('work.details')}</option>
          <option value="rating">{t('work.rate')}</option>
        </Select>
      </div>

      {type === 'anime' ? (
        <>
          <p className="text-[11px] leading-5 text-muted" data-testid="anime-tab-note">
            {t('anime.tabNote')}
          </p>
          <AnimeImport />
        </>
      ) : null}

      {works === undefined && !stalled ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : works === undefined && stalled ? (
        <EmptyState
          icon={<LibraryBig size={22} />}
          title={t('library.stalledTitle')}
          body={t('library.stalledBody')}
          action={
            <Button variant="primary" onClick={() => window.location.reload()} data-testid="library-retry">
              {t('common.retry')}
            </Button>
          }
        />
      ) : list.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10" data-testid="manga-grid">
          {list.map((work) => {
            const entry = progress?.get(work.id);
            return (
              <WorkCard
                key={work.id}
                work={work}
                favorite={favorites?.has(work.id)}
                progress={entry ? { pageIndex: entry.pageIndex } : null}
              />
            );
          })}
        </div>
      ) : (sectionCount ? (
        // The section has works; the language filter is what hid them. Saying so
        // and offering the way back beats an empty grid that looks like a bug.
        <EmptyState
          icon={<LibraryBig size={22} />}
          title={t('library.filterEmptyTitle')}
          body={t('library.filterEmptyBody').replace('{n}', String(sectionCount))}
          action={
            <Button variant="primary" onClick={() => setLang('both')} data-testid="library-clear-filter">
              {t('library.showAllLanguages')}
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<Plus size={22} />}
          title={t(type === 'book' ? 'books.emptyTitle' : 'manga.emptyTitle')}
          body={t(type === 'book' ? 'books.emptyBody' : 'manga.emptyBody')}
          action={
            <Button variant="primary" onClick={() => setAdding(true)}>
              {t('manga.addWork')}
            </Button>
          }
        />
      ))}

      {showFallback ? (
        <section className="space-y-2" data-testid="library-fallback">
          <p className="text-[11px] text-muted">{t('library.fromPublished').replace('{n}', String(filteredFallback.length))}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10">
            {filteredFallback.map((row) => (
              <Link
                key={`${row.section}-${row.id}`}
                to={`/sections/${row.section}/${row.id}`}
                className="overflow-hidden rounded-xl2 border border-line/70 bg-surface"
                data-testid={`fallback-card-${row.id}`}
              >
                <span className="block aspect-[2/3] w-full overflow-hidden bg-line/40">
                  {row.cover_url ? (
                    <img src={proxiedUrl(row.cover_url)} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-muted">
                      {(row.title_arabic ?? row.title_english ?? '?').slice(0, 1)}
                    </span>
                  )}
                </span>
                <span className="block px-2 py-1.5">
                  <span className="line-clamp-2 block text-[11px] leading-4 text-ink">{row.title_arabic ?? row.title_english ?? row.id}</span>
                  {row.chapters ? <span className="block text-[9px] text-muted">{row.chapters} فصل</span> : null}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <WorkFormModal open={adding} onClose={() => setAdding(false)} defaultType={type} />
    </div>
  );
}
