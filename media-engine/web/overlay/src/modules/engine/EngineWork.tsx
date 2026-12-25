import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, BookOpen, ExternalLink, Play } from 'lucide-react';
import { Card, SectionCard } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { CoverImage } from '../../components/ui/CoverImage';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { Tabs } from '../../components/ui/Tabs';
import { sectionLabel } from '../../services/library/sections';
import { chapterTargets, type ChapterTarget } from './libraryRead';
import {
  fetchChapters,
  fetchEpisodes,
  fetchWork,
  saveProgress,
  type ChapterRow,
  type EpisodeRow,
  type WorkDetail,
} from './api';

type TabId = 'chapters' | 'episodes';

const minuteLabel = (value: number | null) => (value ? `${value} د` : null);

/** One work as the engine holds it: chapters, episodes, and what it links to. */
export function EngineWork() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<WorkDetail | null>(null);
  const [chapters, setChapters] = useState<ChapterRow[] | null>(null);
  const [episodes, setEpisodes] = useState<EpisodeRow[] | null>(null);
  const [tab, setTab] = useState<TabId>('chapters');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [targets, setTargets] = useState<ChapterTarget[] | null>(null);

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setChapters(null);
    setEpisodes(null);
    setTargets(null);
    setError(null);
    Promise.all([
      fetchWork(id),
      fetchChapters(id).catch(() => ({ chapters: [] as ChapterRow[], count: 0 })),
      fetchEpisodes(id).catch(() => ({ episodes: [] as EpisodeRow[], count: 0 })),
    ])
      .then(([work, chapterPayload, episodePayload]) => {
        if (!alive) return;
        setDetail(work);
        setChapters(chapterPayload.chapters);
        setEpisodes(episodePayload.episodes);
        setTab(work.episode_stats.n > 0 && work.chapter_stats.n === 0 ? 'episodes' : 'chapters');
        const pagesless = chapterPayload.chapters.every((row) => !row.page_count);
        if (chapterPayload.chapters.length === 0 || pagesless) {
          // The engine holds the numbers only, so the library says where they are read.
          chapterTargets(id, work.work.chapters ?? null)
            .then((rows) => alive && setTargets(rows))
            .catch(() => alive && setTargets([]));
        } else {
          setTargets([]);
        }
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="space-y-4">
        <Link to="/engine" className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-primaryLight">
          <ArrowRight size={12} />
          محرك الوسائط
        </Link>
        <EmptyState title="مش قادر أفتح العمل" body={error} />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 rounded-xl2" />
        <Skeleton className="h-64 rounded-xl2" />
      </div>
    );
  }

  const work = detail.work;
  const name = work.title || work.title_en || work.title_original || work.id;
  const siteSection = detail.sections[0] || work.section;
  const siteHref = siteSection ? `/sections/${siteSection}/${work.id}` : null;

  const openChapter = async (row: ChapterRow) => {
    setNote(null);
    try {
      await saveProgress({ work_id: work.id, kind: 'read', chapter_no: row.number });
    } catch {
      setNote('مقدرتش أسجّل موضع القراءة.');
    }
    navigate(`/engine/read/${encodeURIComponent(work.id)}/${row.number}`);
  };

  return (
    <div className="space-y-4" data-testid="engine-work">
      <Link to="/engine" className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-primaryLight">
        <ArrowRight size={12} />
        محرك الوسائط
      </Link>

      <Card className="p-4">
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="w-32 shrink-0 sm:w-40">
            <CoverImage src={work.cover} title={name} className="aspect-[2/3] w-full" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <h1 className="text-base font-semibold text-ink">{name}</h1>
            {work.title_en && work.title_en !== name ? (
              <p className="text-xs text-muted" dir="ltr">{work.title_en}</p>
            ) : null}
            {work.title_original && work.title_original !== name ? (
              <p className="text-xs text-muted">{work.title_original}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              {detail.sections.map((row) => (
                <Badge key={row} tone="neutral">{sectionLabel(row)}</Badge>
              ))}
              {work.kind ? <Badge tone="neutral">{work.kind}</Badge> : null}
              {work.year ? <Badge tone="neutral">{work.year}</Badge> : null}
              {work.status ? <Badge tone="neutral">{work.status}</Badge> : null}
              {work.rating ? <Badge tone="primary">{work.rating}</Badge> : null}
              <Badge tone="ok">{detail.chapter_stats.n} فصل</Badge>
              <Badge tone="ok">{detail.episode_stats.n} حلقة</Badge>
            </div>
            {work.description ? <p className="text-xs leading-6 text-muted">{work.description}</p> : null}
            {chapters && chapters.length && chapters.some((row) => row.page_count) ? (
              <button
                type="button"
                onClick={() => openChapter(chapters[chapters.length - 1])}
                className="inline-flex items-center gap-1 rounded-xl2 border border-primary/40 bg-primary/15 px-3 py-1.5 text-[11px] text-primaryLight"
              >
                <BookOpen size={12} />
                ابدأ من الفصل {chapters[chapters.length - 1].number}
              </button>
            ) : targets && targets.length ? (
              targets.some((row) => row.href) ? (
                <Link
                  to={(targets.find((row) => row.href) as ChapterTarget).href as string}
                  className="inline-flex items-center gap-1 rounded-xl2 border border-primary/40 bg-primary/15 px-3 py-1.5 text-[11px] text-primaryLight"
                >
                  <BookOpen size={12} />
                  اقرأ من المصدر ({targets.filter((row) => row.href).length} فصل)
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-xl2 border border-line px-3 py-1.5 text-[11px] text-muted">
                  <BookOpen size={12} />
                  مفيش فصل متاح للقراءة
                </span>
              )
            ) : (
              <span className="inline-flex items-center gap-1 rounded-xl2 border border-line px-3 py-1.5 text-[11px] text-muted">
                <BookOpen size={12} />
                مفيش مصدر قراءة مسجّل
              </span>
            )}
            {siteHref ? (
              <Link to={siteHref} className="inline-flex items-center gap-1 text-[11px] text-primaryLight hover:underline">
                <ExternalLink size={12} />
                صفحة العمل في الموقع
              </Link>
            ) : null}
            {note ? <p className="text-[11px] text-warn">{note}</p> : null}
          </div>
        </div>
      </Card>

      <SectionCard
        title="المحتوى"
        description="الفصول والحلقات زي ما هي مسجّلة في المحرك، من غير أي تخمين."
        action={
          <Tabs<TabId>
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'chapters', label: `فصول (${detail.chapter_stats.n})` },
              { id: 'episodes', label: `حلقات (${detail.episode_stats.n})` },
            ]}
          />
        }
      >
        {tab === 'chapters' ? (
          targets && targets.length ? (
            <div className="space-y-2">
              <p className="text-[11px] text-muted">
                الأرقام دي من المكتبة اللي الموقع بينشرها، وكل فصل بيفتح من مصدره وقت القراءة
                زي ما الموقع بيعمل — مفيش صور محفوظة عندنا.
              </p>
              <ol className="divide-y divide-line">
                {targets.slice(0, 300).map((row) => (
                  <li key={row.n} className="flex items-center justify-between gap-3 py-2">
                    {row.href ? (
                      row.external ? (
                        <a href={row.href} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-xs text-ink hover:text-primaryLight">
                          الفصل {row.n}
                          <ExternalLink size={11} className="text-muted" />
                        </a>
                      ) : (
                        <Link to={row.href} className="text-xs text-ink hover:text-primaryLight">
                          الفصل {row.n}
                        </Link>
                      )
                    ) : (
                      <span className="text-xs text-muted">الفصل {row.n}</span>
                    )}
                    <span className="shrink-0 text-[11px] text-muted">
                      {row.href ? (row.external ? 'على المصدر' : 'يقرأ من المصدر') : row.reason ?? 'غير متاح'}
                    </span>
                  </li>
                ))}
              </ol>
              {targets.length > 300 ? <p className="text-[11px] text-muted">أول ٣٠٠ فصل بس معروضين هنا.</p> : null}
            </div>
          ) : chapters && chapters.length ? (
            <ol className="divide-y divide-line">
              {chapters.slice(0, 200).map((row) => (
                <li key={row.number} className="flex items-center justify-between gap-3 py-2">
                  <button type="button" onClick={() => openChapter(row)} className="flex min-w-0 items-center gap-2 text-start">
                    <BookOpen size={13} className="shrink-0 text-muted" />
                    <span className="text-xs text-ink">الفصل {row.number}</span>
                    {row.title ? <span className="line-clamp-1 text-[11px] text-muted">{row.title}</span> : null}
                  </button>
                  <span className="shrink-0 text-[11px] text-muted">
                    {row.page_count ? `${row.page_count} صفحة` : 'صفحات غير متاحة'}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title="مفيش فصول" body="العمل ده مسجّل في المحرك من غير فصول، والمكتبة مالهاش مصدر قراءة ليه." />
          )
        ) : episodes && episodes.length ? (
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-[11px] text-muted">
              <Play size={12} />
              التشغيل جاي في المرحلة الخامسة؛ دي بيانات الحلقات فقط.
            </p>
            <ol className="divide-y divide-line">
              {episodes.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 text-xs text-ink">حلقة {row.number}</span>
                    {row.title ? (
                      <span className="line-clamp-1 text-[11px] text-muted">{row.title}</span>
                    ) : (
                      <span className="text-[11px] text-muted">بدون عنوان</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted">
                    {[minuteLabel(row.duration), row.air_date].filter(Boolean).join(' · ') || 'غير متاح'}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <EmptyState title="مفيش حلقات" body="العمل ده مسجّل في المحرك من غير حلقات لحد الآن." />
        )}
      </SectionCard>

      {detail.related.length ? (
        <SectionCard title="أعمال ذات صلة" description="نسخ وطبعات وتكملات مربوطة بالعمل، مش مدموجة معاه.">
          <ul className="divide-y divide-line">
            {detail.related.map((row) => (
              <li key={`${row.related_work_id}-${row.kind}`} className="flex items-center justify-between gap-3 py-2">
                <Link to={`/engine/work/${encodeURIComponent(row.related_work_id)}`} className="text-xs text-ink hover:text-primaryLight">
                  {row.title_ar || row.title_en || row.related_work_id}
                </Link>
                <Badge tone="neutral">{row.kind}</Badge>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </div>
  );
}
