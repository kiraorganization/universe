import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, List } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Badge';
import { fetchChapters, fetchChapterPages, fetchWork, saveProgress, type ChapterPage, type ChapterRow, type EngineWork } from './api';
import { isHidden, loadLibrary } from './libraryRead';

/**
 * Reading a chapter from the engine.
 *
 * The pages are the engine's own page rows in order; nothing is generated and
 * nothing is substituted when a page is missing.
 */
export function EngineReader() {
  const { id = '', chapter = '' } = useParams();
  const navigate = useNavigate();
  const number = Number(chapter);
  const [work, setWork] = useState<EngineWork | null>(null);
  const [pages, setPages] = useState<ChapterPage[] | null>(null);
  const [chapters, setChapters] = useState<ChapterRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<number, { reason: string } | boolean>>({});
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    setPages(null);
    setError(null);
    setFailed({});
    Promise.all([
      loadLibrary(),
      fetchWork(id).then((detail) => detail.work).catch(() => null),
      fetchChapterPages(id, number),
      fetchChapters(id).catch(() => ({ chapters: [] as ChapterRow[], count: 0 })),
    ])
      .then(([, detail, pagePayload, chapterPayload]) => {
        if (!alive) return;
        if (isHidden(id)) {
          setMissing(true);
          return;
        }
        setWork(detail);
        setPages(pagePayload.pages);
        setChapters(chapterPayload.chapters);
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [id, number]);

  useEffect(() => {
    if (!Number.isFinite(number)) return;
    saveProgress({ work_id: id, kind: 'read', chapter_no: number }).catch(() => undefined);
  }, [id, number]);

  const ordered = useMemo(() => [...chapters].sort((a, b) => a.number - b.number), [chapters]);
  const index = ordered.findIndex((row) => row.number === number);
  const prev = index > 0 ? ordered[index - 1] : null;
  const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : null;
  const name = work?.title || work?.title_en || id;

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-10 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Link to={`/engine/work/${encodeURIComponent(id)}`} className="shrink-0 text-muted hover:text-primaryLight" aria-label="رجوع">
              <List size={16} />
            </Link>
            <div className="min-w-0">
              <p className="line-clamp-1 text-xs font-medium text-ink">{name}</p>
              <p className="text-[11px] text-muted">الفصل {Number.isFinite(number) ? number : '—'}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={!prev}
              onClick={() => prev && navigate(`/engine/read/${encodeURIComponent(id)}/${prev.number}`)}
              className="rounded-full border border-line p-1.5 text-ink disabled:opacity-30"
              aria-label="الفصل السابق"
            >
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              disabled={!next}
              onClick={() => next && navigate(`/engine/read/${encodeURIComponent(id)}/${next.number}`)}
              className="rounded-full border border-line p-1.5 text-ink disabled:opacity-30"
              aria-label="الفصل التالي"
            >
              <ArrowLeft size={14} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-2 py-3">
        {missing ? (
          <EmptyState title="العمل مش موجود" body="العمل ده مش متاح للعرض." />
        ) : error ? (
          <EmptyState title="مش قادر أفتح الفصل" body={error} />
        ) : !pages ? (
          <div className="space-y-2">
            <Skeleton className="h-96 w-full rounded-xl2" />
            <Skeleton className="h-96 w-full rounded-xl2" />
          </div>
        ) : pages.length ? (
          <div className="space-y-1">
            {pages.map((page) => (
              <figure key={page.idx} className="overflow-hidden rounded-md bg-card">
                {failed[page.idx] ? (
                  <div className="flex h-40 flex-col items-center justify-center gap-1 px-4 text-center text-[11px] text-muted">
                    <span>الصفحة {page.idx + 1} مش متاحة.</span>
                    <span className="text-danger">
                      {typeof failed[page.idx] === 'object' ? (failed[page.idx] as { reason: string }).reason : 'المصدر مش راد'}
                    </span>
                  </div>
                ) : (
                  <img
                    src={page.url}
                    alt={`صفحة ${page.idx + 1}`}
                    loading={page.idx < 2 ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={async () => {
                      // The browser only says "error"; asking the same address for its
                      // status names the cause: a refusal, a missing page, or no answer.
                      let reason = 'الصورة مش وصلت';
                      try {
                        const res = await fetch(page.url, { method: 'HEAD' });
                        reason = res.ok ? 'المصدر رفض تحميل الصورة' : `المصدر رد ${res.status}`;
                      } catch {
                        reason = 'المصدر مش راد';
                      }
                      setFailed((prev) => ({ ...prev, [page.idx]: { reason } }));
                    }}
                    className="mx-auto block w-full"
                  />
                )}
              </figure>
            ))}
            <div className="flex items-center justify-between py-4">
              <button
                type="button"
                disabled={!prev}
                onClick={() => prev && navigate(`/engine/read/${encodeURIComponent(id)}/${prev.number}`)}
                className="rounded-xl2 border border-line px-3 py-1.5 text-xs text-ink disabled:opacity-30"
              >
                الفصل السابق
              </button>
              <Badge tone="neutral">{pages.length} صفحة</Badge>
              <button
                type="button"
                disabled={!next}
                onClick={() => next && navigate(`/engine/read/${encodeURIComponent(id)}/${next.number}`)}
                className="rounded-xl2 border border-line px-3 py-1.5 text-xs text-ink disabled:opacity-30"
              >
                الفصل التالي
              </button>
            </div>
          </div>
        ) : (
          <EmptyState
            title="مفيش صفحات للفصل ده"
            body="المحرك عنده الفصل من غير صفحات محفوظة، ومش بنعرض صفحة مش موجودة."
            action={
              <Link to={`/engine/work/${encodeURIComponent(id)}`} className="text-xs text-primaryLight hover:underline">
                رجوع لصفحة العمل
              </Link>
            }
          />
        )}
      </main>
    </div>
  );
}
