import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass, ExternalLink } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { LatestChapters } from '../../components/catalog/LatestChapters';
import { TrendingSource } from '../../components/catalog/TrendingSource';
import { CoverImage } from '../../components/media-cards/CoverImage';
import {
  addCatalogWorkToLibrary,
  catalogCover,
  loadManifest,
  loadPinned,
  loadOverlapCount,
  loadShard,
  type CatalogManifest,
  type CatalogOrigin,
  type CatalogWork,
} from '../../services/catalog/catalog';
import { inSections, sectionNameIndex } from '../../services/library/identity';

/**
 * The shelf opens on Korean manhwa and Chinese manhua only. Japanese manga is a
 * separate last tab: it is the smaller half of this catalogue and the one the
 * person asked to see less of, not the default face of the app.
 */
type OriginFilter = 'korean-chinese' | CatalogOrigin;

const ORIGINS: Array<{ key: OriginFilter; label: string }> = [
  { key: 'korean-chinese', label: 'catalog.manhwaManhua' },
  { key: 'manhwa', label: 'catalog.manhwa' },
  { key: 'manhua', label: 'catalog.manhua' },
];

/**
 * The whole catalogue, read one shard at a time. Nothing is fetched until the
 * screen opens, and each "more" adds one shard, so the list never loads 20,000
 * works to show twenty.
 */
export function CatalogPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [adding, setAdding] = useState<string | null>(null);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  // Named shelves (like "بطل غير إتيادي") are curated lists, not guessed genres.
  const [collections, setCollections] = useState<Array<{ id: string; nameAr: string; nameEn: string; ids: string[] }>>([]);
  const [collection, setCollection] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}collections.json`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => setCollections(Array.isArray(rows) ? rows : []))
      .catch(() => undefined);
  }, []);
  const activeCollection = collections.find((item) => item.id === collection) ?? null;
  // Every card in the app opens the work inside the app: nothing sends the person
  // out to another site when they tap a cover.
  const openWork = async (work: CatalogWork) => {
    setAdding(work.id);
    try {
      const id = await addCatalogWorkToLibrary(work);
      if (id) navigate(`/manga/${id}`);
    } finally {
      setAdding(null);
    }
  };
  const [manifest, setManifest] = useState<CatalogManifest | null>(null);
  const [pinned, setPinned] = useState<CatalogWork[]>([]);
  const [rows, setRows] = useState<CatalogWork[]>([]);
  const [nextShard, setNextShard] = useState(0);
  const [origin, setOrigin] = useState<OriginFilter>('korean-chinese');
  // A screen shows a slice at a time: hundreds of covers at once would queue on
  // the image proxy and leave the shelf full of empty frames.
  const [visible, setVisible] = useState(60);
  const [loading, setLoading] = useState(false);

  const loadMore = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      const batch = await loadShard(nextShard);
      if (batch.length) {
        setRows((prev) => [...prev, ...batch]);
        setNextShard((n) => n + 1);
      } else {
        setNextShard(Number.MAX_SAFE_INTEGER);
      }
    } finally {
      setLoading(false);
    }
  }, [loading, nextShard]);

  useEffect(() => {
    void loadManifest().then((data) => {
      setManifest(data);
      if (data) void loadMore();
    });
    void loadPinned().then(setPinned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A work the sections already show is not printed here a second time: the
  // catalogue is the way in for what the curated sections do not carry.
  const [sectionIndex, setSectionIndex] = useState<Set<string>>(new Set());
  const [overlap, setOverlap] = useState(0);
  useEffect(() => {
    let alive = true;
    sectionNameIndex().then((index) => alive && setSectionIndex(index)).catch(() => undefined);
    loadOverlapCount().then((n) => alive && setOverlap(n)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const inOrigin =
      origin === 'korean-chinese'
        ? rows.filter((row) => row.origin === 'manhwa' || row.origin === 'manhua')
        : rows.filter((row) => row.origin === origin);
    if (!sectionIndex.size) return inOrigin;
    return inOrigin.filter((row) => !inSections(sectionIndex, [row.title, row.titleAr, ...(Array.isArray(row.aliases) ? row.aliases : [])]));
  }, [rows, origin, sectionIndex]);
  const shown = useMemo(() => filtered.slice(0, visible), [filtered, visible]);

  const exhausted = nextShard === Number.MAX_SAFE_INTEGER;

  return (
    <div className="space-y-4" data-testid="catalog-page">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Compass size={18} className="text-primaryLight" />
            {t('catalog.title')}
          </h1>
          <p className="mt-1 text-[11px] leading-5 text-muted">
            {t('catalog.count').replace('{n}', String(Math.max(0, (manifest?.count ?? 0) - overlap)))}
          </p>
        </div>
      </header>

      {collections.length ? (
        <div className="flex flex-wrap gap-2" data-testid="catalog-collections">
          {collections.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCollection((current) => (current === item.id ? null : item.id))}
              data-testid={`catalog-collection-${item.id}`}
              className={`rounded-full px-3 py-1.5 text-[12px] ${
                collection === item.id ? 'bg-primary text-white' : 'border border-line text-ink'
              }`}
            >
              {item.nameAr}
            </button>
          ))}
        </div>
      ) : null}

      {activeCollection ? (
        <section className="space-y-2" data-testid="catalog-collection-section">
          <h2 className="text-[13px] font-semibold text-ink">{activeCollection.nameAr}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[...pinned, ...rows]
              .filter((work, index, all) => activeCollection.ids.includes(work.id) && all.findIndex((w) => w.id === work.id) === index)
              .map((work) => {
                const cover = catalogCover(work);
                return (
                  <button
                    key={work.id}
                    type="button"
                    onClick={() => void openWork(work)}
                    data-testid={`collection-card-${work.id}`}
                    className="overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
                  >
                    <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                      {cover && !broken.has(work.id) ? (
                        <CoverImage
                          src={cover}
                          alt={work.title}
                          onGiveUp={() => setBroken((prev) => new Set(prev).add(work.id))}
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-[26px] font-semibold text-muted">
                          {(work.titleAr || work.title).slice(0, 1)}
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-2 p-2 text-[11px] leading-4 text-ink">{work.titleAr || work.title}</p>
                  </button>
                );
              })}
          </div>
        </section>
      ) : null}

      <TrendingSource limit={12} />
      <LatestChapters limit={6} />

      <div className="flex flex-wrap gap-2">
        {ORIGINS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              setOrigin(item.key);
              setVisible(60);
            }}
            data-testid={`catalog-tab-${item.key}`}
            className={`rounded-full px-3 py-1.5 text-[12px] ${
              origin === item.key ? 'bg-primary text-white' : 'border border-line text-ink'
            }`}
          >
            {t(item.label)}
            {manifest
              ? ` · ${
                  item.key === 'korean-chinese'
                    ? manifest.count
                    : manifest.origins[item.key] ?? 0
                }`
              : ''}
          </button>
        ))}
      </div>

      {pinned.length ? (
        <section className="space-y-2" data-testid="catalog-pinned">
          <h2 className="text-[13px] font-semibold text-ink">{t('catalog.pinned')}</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {pinned.map((work) => {
              const cover = catalogCover(work);
              return (
                <button
                  key={work.id}
                  type="button"
                  onClick={() => void openWork(work)}
                  data-testid={`catalog-pinned-${work.id}`}
                  className="w-[110px] shrink-0 overflow-hidden rounded-xl2 border border-primary/40 bg-surface text-right"
                >
                  <div className="aspect-[2/3] w-full bg-card">
                    {cover && !broken.has(work.id) ? (
                      <CoverImage
                          src={cover}
                          alt={work.title}
                          onGiveUp={() => setBroken((prev) => new Set(prev).add(work.id))}
                        />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center bg-card text-[22px] font-semibold text-muted">
                        {(work.titleAr || work.title).slice(0, 1)}
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 p-1.5 text-[11px] leading-4 text-ink">{work.titleAr || work.title}</p>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {shown.map((work) => {
          const cover = catalogCover(work);
          return (
            <button
              key={work.id}
              type="button"
              onClick={() => void openWork(work)}
              data-testid={`catalog-card-${work.id}`}
              className="group overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
            >
              <div className="aspect-[2/3] w-full bg-card">
                {cover ? (
                  <img src={cover} alt={work.title} loading="lazy" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="space-y-1 p-2">
                <p className="line-clamp-2 text-[12px] leading-4 text-ink">{work.titleAr || work.title}</p>
                <p className="flex items-center gap-1 text-[10px] text-muted">
                  {t(`catalog.${work.origin}`)}
                  {work.year ? ` · ${work.year}` : ''}
                  {adding === work.id ? <span className="text-primaryLight">…</span> : null}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {shown.length === 0 && !loading ? (
        <p className="py-8 text-center text-[12px] text-muted">{t('catalog.empty')}</p>
      ) : null}

      {shown.length < filtered.length ? (
        <button
          type="button"
          onClick={() => setVisible((n) => n + 60)}
          data-testid="catalog-more"
          className="mx-auto block rounded-xl border border-line px-4 py-2 text-[12px] text-ink"
        >
          {t('catalog.more')}
        </button>
      ) : !exhausted ? (
        <button
          type="button"
          onClick={() => {
            setVisible((n) => n + 60);
            void loadMore();
          }}
          data-testid="catalog-load-shard"
          className="mx-auto block rounded-xl border border-line px-4 py-2 text-[12px] text-ink"
        >
          {loading ? t('catalog.loading') : t('catalog.more')}
        </button>
      ) : null}
    </div>
  );
}
