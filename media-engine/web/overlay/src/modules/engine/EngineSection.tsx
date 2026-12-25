import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { sectionLabel } from '../../services/library/sections';
import { WorkTile } from './WorkTile';
import { fetchWorks, type EngineWork } from './api';
import { isHidden, loadLibrary } from './libraryRead';

const SORTS: Array<{ id: string; label: string }> = [
  { id: 'title', label: 'بالاسم' },
  { id: 'updated', label: 'آخر تحديث' },
  { id: 'year', label: 'السنة' },
  { id: 'rating', label: 'التقييم' },
];

/** One engine section, paged straight from the engine. */
export function EngineSection() {
  const { section = '' } = useParams();
  const [rows, setRows] = useState<EngineWork[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('title');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [section, sort]);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError(null);
    Promise.all([fetchWorks({ section, q: query.trim() || undefined, page, sort, limit: 24 }), loadLibrary()])
      .then(([payload]) => {
        if (!alive) return;
        setRows(payload.items.filter((work) => !isHidden(work.id)));
        setTotal(payload.total);
        setPages(payload.pages);
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [section, query, page, sort]);

  return (
    <div className="space-y-4" data-testid="engine-section">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/engine" className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-primaryLight">
            <ArrowRight size={12} />
            محرك الوسائط
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-ink">{sectionLabel(section)}</h1>
          <p className="mt-1 text-xs text-muted">{total} عمل في المحرك</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl2 border border-line bg-card px-3 py-1.5">
            <Search size={14} className="text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="دوّر بالاسم"
              className="w-40 bg-transparent text-xs text-ink outline-none placeholder:text-muted"
            />
          </div>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="rounded-xl2 border border-line bg-card px-3 py-1.5 text-xs text-ink"
          >
            {SORTS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </header>

      {error ? (
        <EmptyState title="مش قادر أقرأ القسم" body={error} />
      ) : !rows ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 12 }).map((_, index) => (
            <Skeleton key={index} className="aspect-[2/3] rounded-xl2" />
          ))}
        </div>
      ) : rows.length ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {rows.map((work) => (
              <WorkTile key={work.id} work={work} />
            ))}
          </div>
          {pages > 1 ? (
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                className="rounded-xl2 border border-line px-3 py-1.5 text-xs text-ink disabled:opacity-40"
              >
                السابق
              </button>
              <span className="text-xs text-muted">
                صفحة {page} من {pages}
              </span>
              <button
                type="button"
                disabled={page >= pages}
                onClick={() => setPage((value) => Math.min(pages, value + 1))}
                className="rounded-xl2 border border-line px-3 py-1.5 text-xs text-ink disabled:opacity-40"
              >
                التالي
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <Card className="p-4">
          <EmptyState title="مفيش نتائج" body="القسم ده فاضي في المحرك، أو البحث مالقاش حاجة." />
        </Card>
      )}
    </div>
  );
}
