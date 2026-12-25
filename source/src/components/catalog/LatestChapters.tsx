import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { loadLatestFeed, latestWorkId, type LatestFeed, type ThreeAsqChapter } from '../../services/discovery/threeasq';
import { proxiedUrl } from '../../services/discovery/arabicChapters';
import { db } from '../../database/db';
import { saveCoverFromUrl } from '../../services/discovery/discover';

/** Keeps a series on the shelf the first time it is opened, so the reader has a work. */
async function ensureWork(row: ThreeAsqChapter): Promise<string> {
  const id = latestWorkId(row.slug);
  const existing = await db.works.get(id);
  if (existing) return id;
  const coverMediaId = row.cover ? await saveCoverFromUrl(row.cover).catch(() => undefined) : undefined;
  const now = Date.now();
  await db.works.put({
    id,
    type: 'manga',
    title: row.work,
    status: 'ongoing',
    categoryIds: [],
    libraryStatus: 'reading',
    coverMediaId,
    sourceId: '3asq',
    sourceRef: row.slug,
    createdAt: now,
    updatedAt: now,
  } as never);
  return id;
}

/** Keeps the series on the shelf the first time it is opened from the feed. */
async function ensureAzoraWork(row: ThreeAsqChapter): Promise<string> {
  const id = `azora-${row.slug}`;
  const existing = await db.works.get(id);
  if (existing) return id;
  const now = Date.now();
  await db.works.put({
    id,
    type: 'manga',
    title: row.work,
    status: 'ongoing',
    categoryIds: [],
    libraryStatus: 'reading',
    sourceId: 'azora',
    sourceRef: row.slug,
    createdAt: now,
    updatedAt: now,
  } as never);
  return id;
}

function ago(iso: string | null, t: (key: string) => string): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 0) return '';
  const minutes = Math.round(diff / 60000);
  if (minutes < 60) return minutes <= 1 ? t('latest.now') : t('latest.minutes').replace('{n}', String(minutes));
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('latest.hours').replace('{n}', String(hours));
  return t('latest.days').replace('{n}', String(Math.round(hours / 24)));
}

export function LatestChapters({ limit = 12, slug }: { limit?: number; slug?: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [feed, setFeed] = useState<LatestFeed | null>(null);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [broken, setBroken] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    loadLatestFeed()
      .then((data) => alive && setFeed(data))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const rows: ThreeAsqChapter[] = slug
    ? (feed?.works?.[slug]?.chapters ?? []).slice(0, limit).map((chapter) => ({
        slug,
        work: feed?.works?.[slug]?.work ?? '',
        cover: feed?.works?.[slug]?.cover ?? null,
        chapter: chapter.chapter,
        url: chapter.url,
        date: chapter.date,
      }))
    : (feed?.items ?? []).slice(0, limit);

  const open = async (row: ThreeAsqChapter) => {
    setOpening(row.url);
    // A source that serves its pages only on its own reader gets an in-app screen
    // that says so, with one explicit button; nothing leaves the app by surprise.
    if ((row as { source?: string }).source === 'azora') {
      // Azora serves its pages in the chapter HTML, so its chapters open in our
      // own reader like any other page set.
      const workId = await ensureAzoraWork(row);
      const chapterId = `az-${row.slug}-${row.chapter}`;
      const query = new URLSearchParams({ src: 'az', slug: row.slug, n: row.chapter, t: row.work });
      navigate(`/manga/${workId}/stream/${chapterId}?${query.toString()}`);
      setOpening(null);
      return;
    }
    if ((row as { source?: string }).source === 'man9a') {
      // A row is a work, not a lone chapter: it opens the work's own page with the
      // whole chapter list and the newest chapter marked.
      const query = new URLSearchParams({
        slug: row.slug,
        kind: (row as { kind?: string }).kind ?? 'manhwa',
        new: row.chapter,
      });
      navigate(`/source-work?${query.toString()}`);
      setOpening(null);
      return;
    }
    try {
      const workId = await ensureWork(row);
      const chapterId = `3asq-${row.slug}-${row.chapter}`;
      const query = new URLSearchParams({ src: '3q', slug: row.slug, n: row.chapter, t: row.work, cu: row.url });
      navigate(`/manga/${workId}/stream/${chapterId}?${query.toString()}`);
    } finally {
      setOpening(null);
    }
  };

  const shell = (body: React.ReactNode) => (
    <section className="space-y-2" data-testid="latest-chapters">
      <div className="flex items-end justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <Clock size={14} className="text-primaryLight" />
          {t('latest.title')}
        </h2>
        <p className="text-[10px] text-muted">{t('latest.hint')}</p>
      </div>
      {body}
    </section>
  );

  if (failed) {
    return shell(
      <p className="rounded-xl2 border border-line bg-surface p-3 text-[12px] text-muted" data-testid="latest-empty">
        {t('latest.empty')}
      </p>,
    );
  }

  if (!feed) {
    return shell(
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-[62px] animate-pulse rounded-xl2 border border-line/60 bg-surface" />
        ))}
      </div>,
    );
  }

  return shell(
    rows.length === 0 ? (
      <p className="rounded-xl2 border border-line bg-surface p-3 text-[12px] text-muted" data-testid="latest-empty">
        {t('latest.empty')}
      </p>
    ) : (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="latest-grid">
        {rows.map((row) => (
          <button
            key={row.url}
            type="button"
            onClick={() => void open(row)}
            data-testid={`latest-row-${row.slug}-${row.chapter}`}
            className="flex items-center gap-2 rounded-xl2 border border-line/70 bg-surface p-1.5 text-right"
          >
            <span className="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-line/40 text-[13px] font-semibold text-muted">
              {row.cover && !broken.has(row.url) ? (
                <img
                  src={proxiedUrl(row.cover)}
                  alt=""
                  loading="lazy"
                  onError={() => setBroken((prev) => new Set(prev).add(row.url))}
                  className="h-full w-full object-cover"
                />
              ) : (
                (row.work || '?').slice(0, 1)
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 block text-[11px] leading-4 text-ink">{row.work}</span>
              <span className="mt-0.5 block text-[10px] text-primaryLight">
                {t('latest.chapter')} {row.chapter}
                {opening === row.url ? ' …' : ''}
              </span>
              <span className="block text-[9px] text-muted">{ago(row.date, t)}</span>
            </span>
          </button>
        ))}
      </div>
    ),
  );
}
