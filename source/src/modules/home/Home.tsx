import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen, Clock3, Download, LibraryBig, Plus, Sparkles, TrendingUp, Tv } from 'lucide-react';
import { useI18n, useFormat } from '../../app/i18n';
import { useChapters, useLibraryCounts, useProgressMap, useWorks } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Card, SectionCard } from '../../components/ui/Card';
import { WorkCard } from '../../components/media-cards/WorkCard';
import { EmptyState } from '../../components/ui/EmptyState';
import { RecommendStrip, likedWorkIds } from '../../components/community/CommunityBits';
import { LatestChapters } from '../../components/catalog/LatestChapters';
import { PinnedRow } from '../../components/catalog/PinnedRow';
import { TopViewsStrip } from '../../components/catalog/TopViewsStrip';
import { loadManifest, loadOverlapCount } from '../../services/catalog/catalog';
import { proxiedUrl } from '../../services/discovery/arabicChapters';
import { SECTIONS } from '../../services/library/sections';
import { CardSkeleton } from '../../components/ui/Skeleton';
import { useEffect, useState } from 'react';
import { useMediaUrl } from '../../services/storage/media';
import { WorkFormModal } from '../manga/WorkFormModal';
import type { Work } from '../../types';
import { DB_EVENT, db } from '../../database/db';
import { ensureBootstrap, getDiscoveryState, type DiscoveryState } from '../../services/discovery/discover';

/**
 * The banner names the cause in Arabic. The raw source text goes to the console
 * for diagnosis; the screen never shows an engine message.
 */
function discoveryCause(error: string | undefined, t: (key: string) => string): string {
  const raw = error ?? '';
  if (/429/.test(raw)) return t('discover.causeRate');
  if (/fetch|network|offline|timeout|abort/i.test(raw)) return t('discover.causeNetwork');
  return t('discover.causeGeneric');
}

/**
 * The shelf-size artwork for a catalogue row. A cover that already is a full URL
 * (an open source's own host) goes through the proxy; a MangaDex file name needs
 * the size suffix, or the host answers 404 and the card stays empty.
 */
function shelfCover(row: { id: string; cover?: string | null }): string {
  if (!row.cover) return '';
  if (row.cover.startsWith('http')) return proxiedUrl(row.cover);
  return proxiedUrl(`https://uploads.mangadex.org/covers/${row.id}/${row.cover}.256.jpg`);
}

export function Home() {
  const { t } = useI18n();
  const fmt = useFormat();
  const works = useWorks();
  const counts = useLibraryCounts();
  const [catalogTotal, setCatalogTotal] = useState<number | null>(null);
  // A visitor who has just arrived has an empty shelf; the catalogue is still
  // full, so the home screen shows it instead of an invitation to add something.
  const [catalogPreview, setCatalogPreview] = useState<Array<{ id: string; title: string; titleAr?: string | null; cover?: string | null }>>([]);
  // A card is only drawn once its artwork has actually decoded: a row of grey
  // boxes on the first screen reads as a broken site, not as a loading state.
  const [readyCovers, setReadyCovers] = useState<string[]>([]);
  useEffect(() => {
    if (!catalogPreview.length) {
      setReadyCovers([]);
      return;
    }
    let alive = true;
    const ready: string[] = [];
    let pending = catalogPreview.length;
    const finish = () => {
      if (!alive) return;
      window.clearTimeout(timer);
      setReadyCovers([...ready]);
    };
    const timer = window.setTimeout(finish, 7000);
    catalogPreview.forEach((row) => {
      const url = shelfCover(row);
      if (!url) {
        pending -= 1;
        return;
      }
      const probe = new Image();
      probe.onload = () => {
        ready.push(row.id);
        pending -= 1;
        if (pending <= 0) finish();
      };
      probe.onerror = () => {
        pending -= 1;
        if (pending <= 0) finish();
      };
      probe.src = url;
    });
    return () => {

      {likedWorkIds().length ? (
        <RecommendStrip workId={likedWorkIds()[0]} title={t('community.forYou')} />
      ) : null}
      alive = false;
      window.clearTimeout(timer);
    };
  }, [catalogPreview]);

  const progress = useProgressMap();
  const [adding, setAdding] = useState(false);
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [retry, setRetry] = useState(0);
  const [stuck, setStuck] = useState<'blocked' | 'slow' | null>(null);

  // Nothing may sit on a skeleton forever: if the local database has not
  // answered in a few seconds, the screen says what happened and offers a way out.
  useEffect(() => {
    if (works !== undefined) {
      setStuck(null);
      return;
    }
    const timer = window.setTimeout(() => setStuck((current) => current ?? 'slow'), 7000);
    const onDb = (event: Event) => {
      const issue = (event as CustomEvent<string>).detail;
      setStuck(issue === 'versionchange' ? 'slow' : 'blocked');
    };
    window.addEventListener(DB_EVENT, onDb);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(DB_EVENT, onDb);
    };
  }, [works]);

  // The shelf number is the real catalogue, not just what this device has opened.
  useEffect(() => {
    let alive = true;
    loadManifest()
      .then(async (m) => {
        if (!m || !alive) return;
        const overlap = await loadOverlapCount().catch(() => 0);
        if (alive) setCatalogTotal(Math.max(0, (m.origins.manhwa ?? 0) + (m.origins.manhua ?? 0) - overlap));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    // The first shard is a plain static file: a visitor's first screen must not
    // wait on the catalogue's own loader, and must not depend on it succeeding.
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    fetch(`${base}/catalog/shard-000.json`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: Array<{ id: string; title: string; titleAr?: string | null; cover?: string | null }>) => {
        if (!alive || !Array.isArray(rows)) return;
        const withCovers = rows.filter((row) => row.cover);
        const pick = (withCovers.length ? withCovers : rows).slice(0, 18);
        setCatalogPreview(pick.map((row) => ({ id: row.id, title: row.title, titleAr: row.titleAr, cover: row.cover })));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    void (async () => {
      const state = await getDiscoveryState();
      const count = await db.works.count();
      if (count === 0 && state.status !== 'done' && !cancelled) setDiscovery({ status: 'loading' });
      // While the fill is still working the count moves, so the screen keeps
      // showing how many works are in rather than sitting on one number.
      timer = window.setInterval(() => {
        void getDiscoveryState().then((live) => {
          if (!cancelled && live.status === 'loading') setDiscovery(live);
        });
      }, 700);
      const result = await ensureBootstrap();
      if (timer) window.clearInterval(timer);
      if (!cancelled) setDiscovery(result);
    })();
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [retry]);

  const inProgress = (works ?? []).filter((w) => progress?.has(w.id));
  const shownPreview = catalogPreview.filter((row) => readyCovers.includes(row.id)).slice(0, 12);
  // A visitor whose screen already shows real works must not be told the site is
  // offline: the note only exists for a page that would otherwise be empty.
  const quietNotice =
    Boolean(discovery) &&
    (discovery?.status !== 'done' || discovery?.error === 'offline-catalogue') &&
    shownPreview.length === 0 &&
    (works?.length ?? 0) === 0;
  // Newest first across every type: a shelf that shows one kind and hides the
  // rest reads as "my anime is missing".
  const recent = [...(works ?? [])]
    .sort((a, b) => (b.createdAt ?? b.updatedAt ?? 0) - (a.createdAt ?? a.updatedAt ?? 0))
    .slice(0, 8);
  const anime = (works ?? []).filter((w) => w.type === 'anime').slice(0, 8);

  return (
    <div className="space-y-6">
      <TopViewsStrip />
      <PinnedRow />
      {quietNotice ? (
        <p className="px-1 text-[11px] text-muted" data-testid="home-quiet-notice">
          {t('home.offlineCatalogue')}
        </p>
      ) : null}
      {shownPreview.length ? (
        <section className="space-y-2" data-testid="home-catalog-preview">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">من كتالوج الموقع</h2>
            <Link to="/catalog" className="text-xs text-primaryLight hover:underline">
              {t('common.viewAll')}
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 xl:grid-cols-6">
            {shownPreview.map((row) => (
              <Link
                key={row.id}
                to="/catalog"
                className="overflow-hidden rounded-xl2 border border-line/70 bg-surface"
                data-testid="home-catalog-card"
              >
                <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                  <img
                    src={shelfCover(row)}
                    alt={row.titleAr ?? row.title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <p className="line-clamp-2 p-2 text-[11px] text-ink">{row.titleAr ?? row.title}</p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className="surface-grid overflow-hidden rounded-xl2 border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h1 className="text-xl font-semibold text-ink sm:text-2xl">{t('home.greeting')}</h1>
            <p className="mt-2 text-[13px] leading-6 text-muted">{t('home.subtitle')}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-testid="home-add-work">
                {t('manga.addWork')}
              </Button>
              <Link to="/import">
                <Button variant="secondary" icon={<Download size={16} />}>
                  {t('nav.import')}
                </Button>
              </Link>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3 text-center">
            {[
              { label: t('home.statCatalog'), value: catalogTotal ?? counts?.works ?? 0 },
              { label: t('home.statChapters'), value: counts?.chapters ? fmt.number(counts.chapters) : '—' },
              { label: t('home.statPages'), value: counts?.pages ? fmt.number(counts.pages) : '—' },
            ].map((stat) => (
              <div key={stat.label} className="min-w-[74px] rounded-xl border border-line bg-bg/50 px-3 py-2.5">
                <dt className="text-[11px] text-muted">{stat.label}</dt>
                <dd className="mt-0.5 text-lg font-semibold text-ink">{typeof stat.value === 'number' ? fmt.number(stat.value) : stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <LatestChapters limit={12} />

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Clock3 size={16} className="text-primaryLight" />
            {t('home.continueReading')}
          </h2>
        </div>
        {works === undefined ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : inProgress.length ? (
          <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {inProgress.map((work) => (
              <ContinueCard key={work.id} work={work} />
            ))}
          </div>
        ) : works && works.length === 0 ? null : (
          <EmptyState
            icon={<BookOpen size={22} />}
            title={t('home.noProgress')}
            body={t('home.noProgressBody')}
            action={
              <Link to="/manga">
                <Button variant="secondary">{t('nav.manga')}</Button>
              </Link>
            }
          />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">{t('home.recent')}</h2>
          <Link to="/library" className="flex items-center gap-1 text-xs text-primaryLight hover:underline">
            {t('common.viewAll')}
            <ArrowLeft size={12} className="rtl:rotate-0 ltr:rotate-180" />
          </Link>
        </div>
        {works === undefined && stuck ? (
          <Card className="p-4" data-testid="home-db-issue">
            <p className="text-sm text-danger">{t('home.dbStuck')}</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">
              {stuck === 'blocked' ? t('home.dbBlockedHint') : t('home.dbSlowHint')}
            </p>
            <Button size="sm" variant="secondary" className="mt-3" onClick={() => window.location.reload()}>
              {t('home.reload')}
            </Button>
          </Card>
        ) : works === undefined ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : recent.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {recent.map((work) => (
              <WorkCard key={work.id} work={work} />
            ))}
          </div>
        ) : null}
      </section>

      <section className="space-y-2" data-testid="home-sections">
        <h2 className="text-[15px] font-semibold text-ink">{t('nav.sections')}</h2>
        <div className="flex flex-wrap gap-2">
          {SECTIONS.map((section) => (
            <Link
              key={section.id}
              to={`/sections/${section.id}`}
              className="rounded-lg border border-line bg-card px-3 py-1.5 text-[12px] text-ink hover:border-primaryLight/60"
            >
              {section.label}
            </Link>
          ))}
        </div>
      </section>

      {anime.length ? (
        <section className="space-y-3" data-testid="home-anime">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <Tv size={16} className="text-primaryLight" />
              {t('nav.anime')}
            </h2>
            <Link to="/anime" className="flex items-center gap-1 text-xs text-primaryLight hover:underline">
              {t('common.viewAll')}
              <ArrowLeft size={12} className="rtl:rotate-0 ltr:rotate-180" />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {anime.map((work) => (
              <WorkCard key={work.id} work={work} />
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Suggestions works={works} />
        <SectionCard title={t('home.shortcuts')} action={<TrendingUp size={16} className="text-primaryLight" />}>
          <div className="grid grid-cols-2 gap-2">
            {[
              { to: '/library', label: t('library.reading'), icon: BookOpen },
              { to: '/library', label: t('library.completed'), icon: Sparkles },
              { to: '/library', label: t('library.favorites'), icon: LibraryBig },
              { to: '/search', label: t('nav.search'), icon: TrendingUp },
            ].map((item) => (
              <Link
                key={item.label}
                to={item.to}
                className="flex items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2.5 text-[13px] text-muted transition-colors hover:border-primaryLight/40 hover:text-ink"
              >
                <item.icon size={15} />
                {item.label}
              </Link>
            ))}
          </div>
        </SectionCard>
      </div>

      <WorkFormModal open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function ContinueCard({ work }: { work: Work }) {
  const { t } = useI18n();
  const progress = useProgressMap();
  const chapters = useChapters(work.id);
  const entry = progress?.get(work.id);
  const chapter = chapters?.find((c) => c.id === entry?.chapterId) ?? chapters?.[0];

  return (
    <Card className="w-64 shrink-0 overflow-hidden">
      <div className="flex gap-3 p-3">
        <Link to={`/manga/${work.id}`} className="w-16 shrink-0">
          <div className="aspect-[2/3] overflow-hidden rounded-lg border border-line bg-surface">
            <CoverThumb work={work} />
          </div>
        </Link>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-1 text-[13px] font-medium text-ink">{work.title}</h3>
          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted">
            {chapter ? `${chapter.title}` : t('work.noChapters')}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            {t('reader.page')} {(entry?.pageIndex ?? 0) + 1}
            {chapter ? ` ${t('reader.of')} ${chapter.pageCount}` : ''}
          </p>
          {chapter ? (
            <Link
              to={`/manga/${work.id}/read/${chapter.id}`}
              className="mt-2 inline-flex items-center gap-1 rounded-lg bg-primary/15 px-2.5 py-1 text-[11px] text-primaryLight hover:bg-primary/25"
            >
              {t('work.continueReading')}
            </Link>
          ) : (
            <Link to={`/manga/${work.id}`} className="mt-2 inline-flex text-[11px] text-primaryLight hover:underline">
              {t('common.viewAll')}
            </Link>
          )}
        </div>
      </div>
    </Card>
  );
}

function CoverThumb({ work }: { work: Work }) {
  const url = useMediaUrl(work.coverMediaId);
  return url ? (
    <img src={url} alt={work.title} className="h-full w-full object-cover" />
  ) : (
    <div className="h-full w-full bg-gradient-to-br from-primary/20 to-bg" />
  );
}

function Suggestions({ works }: { works?: Work[] }) {
  const { t } = useI18n();
  const progress = useProgressMap();
  if (!works) return null;

  const reading = works.filter((w) => progress?.has(w.id));
  const categories = new Set(reading.flatMap((w) => w.categoryIds));
  const suggested = works
    .filter((w) => !progress?.has(w.id) && w.categoryIds.some((c) => categories.has(c)))
    .slice(0, 4);

  return (
    <SectionCard
      title={t('home.suggestions')}
      description="اقتراحات مبنية على تصنيفات اللي بتقرأه، من مكتبتك المحلية فقط."
    >
      {suggested.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {suggested.map((work) => (
            <WorkCard key={work.id} work={work} />
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-muted">
          {t('library.empty')}
        </p>
      )}
    </SectionCard>
  );
}
