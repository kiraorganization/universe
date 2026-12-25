import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, Layers } from 'lucide-react';
import { Card, SectionCard } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { Badge } from '../../components/ui/Badge';
import { sectionLabel } from '../../services/library/sections';
import { WorkTile } from './WorkTile';
import { API_BASE, fetchHome, fetchProgress, fetchWork, type EngineWork, type HomePayload, type ProgressRow } from './api';
import { isHidden, loadLibrary } from './libraryRead';

interface ContinueRow {
  row: ProgressRow;
  work: EngineWork | null;
}

/** The engine's own front page: what it holds, and where the reader stopped. */
export function EngineHome() {
  const [home, setHome] = useState<HomePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [continuing, setContinuing] = useState<ContinueRow[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([fetchHome(), loadLibrary()])
      .then(([payload]) => {
        if (!alive) return;
        setHome({
          ...payload,
          recently_added: payload.recently_added.filter((work) => !isHidden(work.id)),
          recently_updated: payload.recently_updated.filter((work) => !isHidden(work.id)),
        });
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    fetchProgress()
      .then(async (payload) => {
        const rows = (payload.items ?? []).slice(0, 8);
        const loaded = await Promise.all(
          rows.map(async (row) => {
            const work = await fetchWork(row.work_id).then((detail) => detail.work).catch(() => null);
            return { row, work };
          }),
        );
        if (alive) setContinuing(loaded);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-5" data-testid="engine-home">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Database size={18} className="text-primaryLight" />
            محرك الوسائط
          </h1>
          <p className="mt-1 text-xs leading-6 text-muted">
            نسخة معاينة تقرأ من محرك الوسائط الموحّد. الموقع الحالي شغّال زي ما هو، والصفحة دي مساحة منفصلة عنه.
          </p>
        </div>
        <Badge tone="primary">{API_BASE.replace(/^https?:\/\//, '')}</Badge>
      </header>

      {error ? (
        <EmptyState title="المحرك مش بيرد" body={error} />
      ) : !home ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-20 rounded-xl2" />
          ))}
        </div>
      ) : (
        <>
          <SectionCard title="الأقسام في المحرك" description="كل قسم وعدد الأعمال اللي فيه، مقروءة من قاعدة المحرك." action={<Layers size={16} className="text-muted" />}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {home.sections.map((row) => (
                <Link key={row.section} to={`/engine/section/${encodeURIComponent(row.section)}`} className="block">
                  <Card className="flex items-center justify-between p-3 hover:border-primaryLight/50">
                    <span className="text-xs font-medium text-ink">{sectionLabel(row.section)}</span>
                    <span className="text-xs text-primaryLight">{row.works ?? row.n ?? '—'}</span>
                  </Card>
                </Link>
              ))}
            </div>
          </SectionCard>

          {continuing.length ? (
            <SectionCard title="كمّل من حيث وقفت" description="آخر الأعمال اللي اتفتحت على الجهاز ده.">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {continuing.map(({ row, work }) =>
                  work ? (
                    <WorkTile
                      key={row.work_id}
                      work={work}
                      progress={row.chapter_no ? `فصل ${row.chapter_no}` : row.episode_no ? `حلقة ${row.episode_no}` : 'مفتوح'}
                    />
                  ) : null,
                )}
              </div>
            </SectionCard>
          ) : null}

          <SectionCard
            title="متاح للقراءة"
            description="الأعمال اللي المكتبة عارفة مصدر قراءتها — الفصل بيفتح من مصدره وقت القراءة."
            action={
              <Link to="/engine/readable" className="text-[11px] text-primaryLight hover:underline">
                الكل
              </Link>
            }
          >
            <Link to="/engine/readable" className="inline-flex items-center gap-1.5 rounded-xl2 border border-primary/40 bg-primary/15 px-3 py-1.5 text-[11px] text-primaryLight">
              افتح قائمة القابل للقراءة
            </Link>
          </SectionCard>

          <SectionCard title="أضيف حديثًا" description="آخر الأعمال اللي دخلت المحرك.">
            {home.recently_added.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {home.recently_added.map((work) => (
                  <WorkTile key={work.id} work={work} />
                ))}
              </div>
            ) : (
              <EmptyState title="المحرك فاضي" body="مفيش أعمال متسجّلة لحد الآن." />
            )}
          </SectionCard>

          <SectionCard title="اتحدّث حديثًا" description="أعمال اتغيّر فيها حاجة في المحرك.">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {home.recently_updated.map((work) => (
                <WorkTile key={`u-${work.id}`} work={work} />
              ))}
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
