import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { WorkTile } from './WorkTile';
import { fetchWorks, type EngineWork } from './api';
import { readableIds } from './libraryRead';

/**
 * The works that open: the engine's own list, cut down to the ones the library
 * knows where to read. Everything else stays listed in its section; it just is
 * not offered as something to read.
 */
export function EngineReadable() {
  const [rows, setRows] = useState<EngineWork[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ids = await readableIds();
      const first = await fetchWorks({ page: 1, limit: 100, sort: 'updated' });
      const pages = Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => i + 2);
      const rest = await Promise.all(
        pages.map((page) => fetchWorks({ page, limit: 100, sort: 'updated' }).catch(() => ({ items: [] as EngineWork[] }))),
      );
      const all = [first.items, ...rest.map((payload) => payload.items)].flat();
      return all.filter((work) => ids.has(work.id));
    })()
      .then((list) => alive && setRows(list))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-4" data-testid="engine-readable">
      <header>
        <Link to="/engine" className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-primaryLight">
          <ArrowRight size={12} />
          محرك الوسائط
        </Link>
        <h1 className="mt-1 flex items-center gap-2 text-lg font-semibold text-ink">
          <BookOpen size={18} className="text-primaryLight" />
          متاح للقراءة
        </h1>
        <p className="mt-1 text-xs leading-6 text-muted">
          الأعمال اللي المكتبة عارفة مصدر قراءتها. الفصل بيفتح من مصدره وقت القراءة، زي الموقع بالظبط.
        </p>
      </header>

      {error ? (
        <EmptyState title="مش قادر أجهّز القائمة" body={error} />
      ) : !rows ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 12 }).map((_, index) => (
            <Skeleton key={index} className="aspect-[2/3] rounded-xl2" />
          ))}
        </div>
      ) : rows.length ? (
        <>
          <p className="text-xs text-muted">{rows.length} عمل قابل للقراءة من أصل أعمال المحرك.</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {rows.map((work) => (
              <WorkTile key={work.id} work={work} />
            ))}
          </div>
        </>
      ) : (
        <EmptyState title="مفيش أعمال قابلة للقراءة" body="المكتبة مالهاش مصدر قراءة لأي عمل من أعمال المحرك لحد الآن." />
      )}
    </div>
  );
}
