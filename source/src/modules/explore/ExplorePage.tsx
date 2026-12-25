import { useEffect, useState } from 'react';
import { Compass, Plus, Search } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Field';
import { addRemoteWork, exploreSearch, type RemoteCard } from '../../services/discovery/discover';
import { addCatalogWorkToLibrary, loadAllWorks, type CatalogWork } from '../../services/catalog/catalog';
import { searchCatalog } from '../../services/search/arabicSearch';
import { CoverImage } from '../../components/media-cards/CoverImage';
import { catalogCover } from '../../services/catalog/catalog';
import { useNavigate } from 'react-router-dom';

type Kind = 'anime' | 'manga';

/** Explore: real search over the public sources, one tap to add into the library. */
export function ExplorePage() {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>('anime');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<RemoteCard[] | null>(null);
  const [added, setAdded] = useState<Record<string, 'added' | 'exists'>>({});
  // The catalogue is searched here too: this is where people actually type, and
  // an Arabic name typed without a hamza has to find its work.
  const [localHits, setLocalHits] = useState<CatalogWork[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setLocalHits([]);
      return;
    }
    let alive = true;
    setLocalLoading(true);
    const timer = window.setTimeout(() => {
      loadAllWorks()
        .then((all) => alive && setLocalHits(searchCatalog(all, text, 24).map((hit) => hit.work)))
        .catch(() => undefined)
        .finally(() => alive && setLocalLoading(false));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function runSearch(nextKind: Kind = kind) {
    const text = query.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      setResults(await exploreSearch(nextKind, text));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function add(card: RemoteCard) {
    setAdded((prev) => ({ ...prev, [card.externalId]: 'added' }));
    const work = await addRemoteWork(card);
    setAdded((prev) => ({ ...prev, [card.externalId]: work ? 'added' : 'exists' }));
  }

  return (
    <div className="space-y-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Compass size={18} className="text-primaryLight" />
            {t('explore.title')}
          </h1>
          <p className="mt-1 text-xs leading-5 text-muted">{t('explore.subtitle')}</p>
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {(['anime', 'manga'] as const).map((option) => (
          <Button
            key={option}
            size="sm"
            variant={kind === option ? 'primary' : 'secondary'}
            onClick={() => {
              setKind(option);
              if (results) void runSearch(option);
            }}
            data-testid={`explore-kind-${option}`}
          >
            {option === 'anime' ? t('explore.anime') : t('explore.manga')}
          </Button>
        ))}
      </div>

      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runSearch();
          }}
          placeholder={t('explore.placeholder')}
          className="h-11"
          data-testid="explore-input"
        />
        <Button variant="primary" icon={<Search size={15} />} loading={busy} onClick={() => void runSearch()} data-testid="explore-search">
          {t('common.search')}
        </Button>
      </div>

      {localLoading ? (
        <p className="text-xs text-muted" data-testid="explore-catalog-loading">
          {t('search.catalogLoading')}
        </p>
      ) : null}

      {localHits.length ? (
        <section className="space-y-2" data-testid="explore-catalog-results">
          <h2 className="text-sm font-semibold text-ink">{t('search.inCatalog')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {localHits.map((work) => {
              const cover = catalogCover(work);
              return (
                <button
                  key={work.id}
                  type="button"
                  onClick={async () => {
                    const id = await addCatalogWorkToLibrary(work);
                    if (id) navigate(`/manga/${id}`);
                  }}
                  data-testid={`explore-catalog-${work.id}`}
                  className="overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
                >
                  <div className="aspect-[2/3] w-full overflow-hidden bg-card">
                    {cover ? <CoverImage src={cover} alt={work.title} /> : null}
                  </div>
                  <p className="line-clamp-2 p-2 text-[11px] leading-4 text-ink">{work.titleAr || work.title}</p>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {busy ? <p className="text-xs text-muted">{t('explore.searching')}</p> : null}
      {error ? (
        <Card className="p-4">
          <p className="text-sm text-danger">{t('explore.failed')}</p>
          <p className="mt-1 text-[11px] text-muted" dir="ltr">{error}</p>
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => void runSearch()}>
            {t('common.retry')}
          </Button>
        </Card>
      ) : null}

      {results && !results.length && !busy ? (
        <Card className="p-6 text-center text-sm text-muted">{t('common.noResults')}</Card>
      ) : null}

      {results && results.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8" data-testid="explore-results">
          {results.map((card) => {
            const state = added[card.externalId];
            return (
              <Card key={`${card.source}-${card.externalId}`} className="overflow-hidden">
                <div className="aspect-[2/3] w-full bg-bg">
                  {card.coverUrl ? (
                    <img src={card.coverUrl} alt={card.title} loading="lazy" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="space-y-2 p-2.5">
                  <p className="line-clamp-2 text-[12px] font-medium leading-5 text-ink">{card.title}</p>
                  <Button
                    size="sm"
                    variant={state === 'added' ? 'secondary' : 'primary'}
                    icon={<Plus size={13} />}
                    disabled={Boolean(state)}
                    onClick={() => void add(card)}
                    data-testid="explore-add"
                    className="w-full"
                  >
                    {state === 'added' ? t('explore.added') : state === 'exists' ? t('explore.exists') : t('explore.add')}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
