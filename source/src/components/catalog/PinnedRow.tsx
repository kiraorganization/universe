import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../app/i18n';
import { addCatalogWorkToLibrary, catalogCover, loadPinned, type CatalogWork } from '../../services/catalog/catalog';

/**
 * The pinned works, on the front page where people actually look. The catalogue
 * page is not the only way in: a work the owner pinned has to be reachable the
 * moment the app opens.
 *
 * Artwork is fetched before a card is drawn. A pinned entry whose cover is
 * missing or broken is left out, and a row with nothing to show does not render
 * at all: the first thing a visitor sees must never be grey boxes.
 */
export function PinnedRow() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [works, setWorks] = useState<CatalogWork[] | null>(null);
  const [ready, setReady] = useState<string[]>([]);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    let alive = true;
    loadPinned()
      .then((pins) => alive && setWorks(pins.slice(0, 12)))
      .catch(() => alive && setWorks([]));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!works) return;
    if (works.length === 0) {
      setSettled(true);
      return;
    }
    let alive = true;
    const readyIds: string[] = [];
    let pending = works.length;
    const finish = () => {
      if (!alive) return;
      window.clearTimeout(timer);
      setReady([...readyIds]);
      setSettled(true);
    };
    const timer = window.setTimeout(finish, 7000);
    works.forEach((work) => {
      const url = catalogCover(work);
      if (!url) {
        pending -= 1;
        return;
      }
      const probe = new Image();
      probe.onload = () => {
        readyIds.push(work.id);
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
      alive = false;
      window.clearTimeout(timer);
    };
  }, [works]);

  const shown = (works ?? []).filter((work) => ready.includes(work.id));
  if (!settled || shown.length === 0) return null;

  const open = async (work: CatalogWork) => {
    const id = await addCatalogWorkToLibrary(work);
    if (id) navigate(`/manga/${id}`);
  };

  return (
    <section className="space-y-3" data-testid="home-pinned">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink">{t('home.pinned')}</h2>
        <button type="button" onClick={() => navigate('/catalog')} className="text-[11px] text-primaryLight">
          {t('home.seeAll')}
        </button>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {shown.map((work) => (
          <button
            key={work.id}
            type="button"
            onClick={() => void open(work)}
            data-testid={`pinned-card-${work.id}`}
            className="w-28 shrink-0 overflow-hidden rounded-xl2 border border-line/70 bg-surface text-right"
          >
            <div className="aspect-[2/3] w-full overflow-hidden bg-card">
              <img src={catalogCover(work) ?? ''} alt={work.titleAr || work.title} className="h-full w-full object-cover" />
            </div>
            <p className="line-clamp-2 p-2 text-[11px] leading-4 text-ink">{work.titleAr || work.title}</p>
          </button>
        ))}
      </div>
    </section>
  );
}
