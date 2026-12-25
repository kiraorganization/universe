import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Card } from '../../components/ui/Card';
import { CommentsSection } from '../../components/community/CommentsSection';
import { LikeButton, RecommendStrip } from '../../components/community/CommunityBits';
import { PriorityButton } from '../../components/community/PriorityButton';
import { FollowButton } from '../../components/community/FollowButton';
import { WorkViewsLine } from '../../components/community/ViewsBadge';
import { arabicDescription, arabicName, countryLabel, displayTitle, languageLabel, loadAllSections, loadSection, sectionLabel, statusLabel, type SectionWork } from '../../services/library/sections';
import { findMangaDex, proxiedUrl } from '../../services/discovery/arabicChapters';
import { loadChapterIndex, type IndexedChapters } from '../../services/discovery/chapterIndex';

/**
 * One work from the curated sections, on its own page.
 *
 * The sections are their own dataset, so this page reads the section file itself
 * instead of looking the work up in the catalogue. A work that is not there says
 * so and offers the way back: a blank screen is never an answer.
 */
export function SectionWorkPage() {
  const { section, workId } = useParams();
  const { t } = useI18n();
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [rows, setRows] = useState<SectionWork[]>([]);
  // Each language is its own edition with its own chapter list and its own place
  // in the reading. English comes from MangaDex's English uploads only.
  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [enState, setEnState] = useState<'idle' | 'loading' | 'ready' | 'none' | 'external' | 'error'>('idle');
  const [enChapters, setEnChapters] = useState<Array<{ id: string; number?: number; title: string }>>([]);
  const enStarted = useRef(false);
  const [lastEn, setLastEn] = useState<number | null>(null);


  useEffect(() => {
    if (!section) {
      setState('missing');
      return;
    }
    let alive = true;
    setState('loading');
    loadSection(section)
      .then((data) => {
        if (!alive) return;
        setRows(data);
        setState('ready');
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [section]);

  const work = useMemo(() => rows.find((row) => row.id === workId), [rows, workId]);

  // Works whose chapter list only the source's JavaScript renders have their real
  // numbers kept in our own index; that list is what the chapter grid below uses
  // when the work carries no read list of its own.
  const [indexed, setIndexed] = useState<IndexedChapters | null>(null);
  useEffect(() => {
    setIndexed(null);
    if (!work) return;
    let alive = true;
    loadChapterIndex()
      .then((all) => {
        if (alive) setIndexed(all[work.id] ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [work]);

  useEffect(() => {
    // A different work is a different page: the English list, its state and the
    // reading marker all belong to the work that was open before.
    enStarted.current = false;
    setEnState('idle');
    setEnChapters([]);
    setLang('ar');
    if (!workId) return;
    try {
      const saved = localStorage.getItem(`kira:en:progress:${workId}`);
      setLastEn(saved ? Number(saved) || null : null);
    } catch {
      setLastEn(null);
    }
  }, [workId]);

  useEffect(() => {
    // The guard is a ref, not the state: setting the state here would change the
    // effect's own dependencies and cancel the work it just started.
    if (lang !== 'en' || !work || enStarted.current) return;
    enStarted.current = true;
    let alive = true;
    setEnState('loading');
    (async () => {
      try {
        const name = work.title_english || work.title_original || '';
        const id = await findMangaDex(name);
        if (!id) {
          if (alive) setEnState('none');
          return;
        }
        // The list is asked for here, with its own deadline: a source that stops
        // answering must end as a clear message, never as a spinner that never stops.
        const url =
          `https://api.mangadex.org/manga/${id}/feed?limit=100` +
          `&translatedLanguage%5B%5D=en&order%5Bchapter%5D=asc` +
          `&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&contentRating%5B%5D=erotica`;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 15000);
        const res = await fetch(proxiedUrl(url), { signal: controller.signal });
        window.clearTimeout(timer);
        const body = (await res.json()) as {
          data?: Array<{ id: string; attributes: { chapter?: string; title?: string; pages?: number; externalUrl?: string | null } }>;
        };
        const all = body.data ?? [];
        const rows = all
          .filter((row) => !row.attributes.externalUrl && (row.attributes.pages ?? 0) > 0)
          .map((row) => ({
            id: row.id,
            number: Number(row.attributes.chapter) || undefined,
            title: row.attributes.title?.trim() || `Chapter ${row.attributes.chapter ?? ''}`.trim(),
          }));
        if (!alive) return;
        setEnChapters(rows);
        // English chapters that exist only as links to the publisher's own site
        // are not something this reader can open, and saying "not available"
        // would be wrong: the edition exists, the pages just live elsewhere.
        setEnState(rows.length ? 'ready' : all.length ? 'external' : 'none');
      } catch {
        if (alive) setEnState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [lang, work]);


  // The same story as a comic and as a novel is two works, not one: they stay
  // separate cards, and each page points at its other edition.
  const [others, setOthers] = useState<SectionWork[]>([]);
  useEffect(() => {
    if (!work) return;
    let alive = true;
    const base = (value: string | null | undefined) =>
      String(value || '')
        .toLowerCase()
        .replace(/[ً-ْـ]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/\bروايه\b|\bرواية\b|\bnovel\b/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    const keys = new Set(
      [work.title_arabic, work.title_english, work.title_original].map(base).filter(Boolean),
    );
    loadAllSections()
      .then((all) => {
        if (!alive) return;
        setOthers(
          all.filter(
            (row) =>
              row.id !== work.id &&
              [row.title_arabic, row.title_english, row.title_original].some((name) => keys.has(base(name))),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [work]);
  const unknown = t('common.unknown');

  if (state === 'loading') {
    return <p className="py-16 text-center text-sm text-muted" data-testid="section-work-loading">{t('common.loading')}</p>;
  }

  if (state === 'error' || !work) {
    return (
      <div className="py-16 text-center" data-testid="section-work-missing">
        <p className="text-sm text-ink">{state === 'error' ? t('common.loadError') : t('section.workMissing')}</p>
        <Link to={section ? `/sections/${section}` : '/sections'} className="mt-3 inline-flex items-center gap-1 text-[12px] text-primaryLight hover:underline">
          <ArrowRight size={13} className="rtl:rotate-180" />
          {section ? sectionLabel(section) : t('nav.sections')}
        </Link>
      </div>
    );
  }

  const title = displayTitle(work) ?? unknown;
  const description = arabicDescription(work);

  // The list the reader can actually open from here: a novel's own text, the
  // pages that already live on our host, or the source chapters kept in our index.
  // A work with none of those shows no grid at all rather than a dead list.
  const readSource = work.read_source ?? null;
  // The chapters that arrived without images are part of the list too: they are
  // drawn disabled so the list matches the real chapter numbers, and nobody taps
  // a number that opens on nothing.
  // The published index is the list of chapters the work has; a read_source only
  // says where those chapters are read. Both are used, so a work with a hosted
  // edition still shows its whole list.
  // A record that names its source but not its list is listed from its own count:
  // chapter 1 to N, which is the list the source itself shows.
  const declared =
    readSource?.chapters?.length
      ? readSource.chapters
      : work.chapters && work.chapters > 0
        ? Array.from({ length: Math.floor(work.chapters) }, (_, i) => i + 1).filter((n) => n > 0)
        : [];
  const chapterNumbers = [...new Set([
    ...declared.filter((n) => n > 0),
    ...(readSource?.unavailable ?? []),
    ...(indexed?.chapters ?? []),
  ])].sort((a, b) => a - b);
  const unavailable = new Set(readSource?.unavailable ?? []);
  const chapterLinks = chapterNumbers.map((n) => {
    // A work read on the source itself opens there, in its own tab: the site does
    // not host those pages, so an in-app link would open on nothing.
    if (readSource?.kind === 'fx') {
      const slug = readSource.slug ?? work.id;
      return { n, href: `https://fareeqx.com/series/${slug}/${n}`, external: true };
    }
    if (readSource?.kind === 'novel') return { n, href: `/novels/${work.id}/read/${n}`, external: false };
    if (readSource?.kind === 'md') {
      // MangaDex numbers its chapters with an id of its own: the map is the bridge.
      const chapterId = readSource.chapterIds?.[String(n)] ?? String(n);
      return {
        n,
        href: `/manga/${work.id}/stream/${chapterId}?${new URLSearchParams({ src: 'md', slug: chapterId, n: String(n) }).toString()}`,
        external: false,
      };
    }
    if (readSource?.kind === 'static') {
      return {
        n,
        href: `/manga/${work.id}/stream/${n}?${new URLSearchParams({ src: 'st', slug: work.id, n: String(n) }).toString()}`,
        external: false,
      };
    }
    // A work whose reading source is the record's own (mt, mr, m9…) opens there;
    // the published index only supplies the source when the record names none.
    const src = readSource?.kind && readSource.kind !== 'st' ? readSource.kind : indexed?.source ?? '';
    const slug = readSource?.slug ?? indexed?.slug ?? work.id;
    return {
      n,
      href: `/manga/${work.id}/stream/${n}?${new URLSearchParams({ src, slug, n: String(n) }).toString()}`,
      external: false,
    };
  });
  // The real total is only known when the row carries one; otherwise the list is
  // all there is and it says so instead of implying the work has this many.
  const chapterTotal = work.chapters && work.chapters > chapterLinks.length ? work.chapters : 0;

  const facts: Array<[string, string]> = [
    [t('facts.original'), work.title_original || unknown],
    [t('facts.english'), work.title_english || unknown],
    [t('facts.author'), (work.author ?? []).join('، ') || unknown],
    [t('facts.artist'), (Array.isArray(work.artist) ? work.artist.join('، ') : work.artist) || unknown],
    [t('facts.country'), countryLabel(work.country) ?? unknown],
    [t('facts.year'), work.year ? String(work.year) : unknown],
    [t('facts.status'), statusLabel(work.status) ?? unknown],
    [t('facts.chapters'), work.chapters ? String(work.chapters) : unknown],
    ...(work.section === 'anime' || work.episodes !== undefined || work.season_label
      ? ([
          [t('facts.episodes'), work.episodes == null ? t('facts.episodesUnknown') : String(work.episodes)],
          [t('facts.season'), work.season_label || unknown],
          [t('facts.studio'), (work.studio ?? []).join('، ') || unknown],
          [t('facts.status'), work.status_arabic || statusLabel(work.status) || unknown],
        ] as Array<[string, string]>)
      : []),
    [t('facts.volumes'), work.volumes ? String(work.volumes) : unknown],
    [t('facts.rating'), work.rating != null ? `${work.rating} ★ ${work.rating_source ?? ''}`.trim() : unknown],
    [t('facts.genres'), (work.genres ?? []).join('، ') || unknown],
    [t('facts.language'), languageLabel(work.language) ?? unknown],
  ];

  return (
    <div className="space-y-4" data-testid="section-work-page">
      <Link to={`/sections/${work.section}`} className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">
        <ArrowRight size={13} className="rtl:rotate-180" />
        {sectionLabel(work.section)}
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="w-40 shrink-0 overflow-hidden rounded-xl2 border border-line bg-card">
          <div className="aspect-[2/3] w-full">
            {work.cover_url ? (
              <img src={work.cover_url} alt={title} className="h-full w-full object-cover" data-testid="section-work-cover" />
            ) : (
              <div className="flex h-full items-center justify-center text-[11px] text-muted">{t('facts.noCover')}</div>
            )}
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primaryLight">{sectionLabel(work.section)}</span>
            {readSource?.kind === 'novel' || work.kind === 'novel' ? (
              <span className="inline-block rounded bg-ok/15 px-1.5 py-0.5 text-[10px] text-ok" data-testid="section-work-kind">
                {t('facts.kindNovel')}
              </span>
            ) : null}
          </span>
          <h1 className="text-lg font-semibold text-ink" data-testid="section-work-title">{title}</h1>
          {work.title_english ? <p className="text-[12px] text-muted">{work.title_english}</p> : null}
          {description ? (
            <p className="text-[12px] leading-6 text-muted" data-testid="section-work-description">{description}</p>
          ) : null}
          {work.source_url ? (
            <a
              href={work.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-primaryLight hover:underline"
            >
              <ExternalLink size={12} />
              {t('facts.source')}
            </a>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2" data-testid="section-work-lang">
        <span className="text-[11px] text-muted">{t('facts.edition')}</span>
        <div className="flex overflow-hidden rounded-lg border border-line">
          <button
            type="button"
            onClick={() => setLang('ar')}
            data-testid="lang-ar"
            className={lang === 'ar' ? 'bg-primary px-3 py-1.5 text-[12px] text-white' : 'px-3 py-1.5 text-[12px] text-ink'}
          >
            عربي
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            data-testid="lang-en"
            className={lang === 'en' ? 'bg-primary px-3 py-1.5 text-[12px] text-white' : 'px-3 py-1.5 text-[12px] text-ink'}
          >
            English
          </button>
        </div>
      </div>

      {lang === 'en' ? (
        <Card className="p-4" data-testid="section-work-english">
          {enState === 'loading' ? (
            <p className="text-[12px] text-muted">{t('facts.enLoading')}</p>
          ) : enState === 'none' ? (
            <p className="text-[12px] text-muted" data-testid="english-unavailable">{t('facts.enUnknown')}</p>
          ) : enState === 'external' ? (
            <p className="text-[12px] text-muted" data-testid="english-external">{t('facts.enExternal')}</p>
          ) : enState === 'error' ? (
            <p className="text-[12px] text-muted" data-testid="english-error">{t('facts.enError')}</p>
          ) : (
            <>
              <p className="mb-2 text-[12px] text-muted">{t('facts.enList').replace('{n}', String(enChapters.length))}</p>
              {lastEn ? (
                <p className="mb-2 text-[11px] text-primaryLight" data-testid="english-progress">
                  {t('facts.lastRead').replace('{n}', String(lastEn))}
                </p>
              ) : null}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" data-testid="english-chapters">
                {enChapters.map((chapter) => (
                  <Link
                    key={chapter.id}
                    to={`/manga/x/stream/${chapter.id}?src=md&slug=${chapter.id}&n=${chapter.number ?? ''}`}
                    onClick={() => {
                      // The English reading keeps its own place: where an Arabic
                      // chapter was left says nothing about the English one.
                      try {
                        localStorage.setItem(`kira:en:progress:${work.id}`, String(chapter.number ?? ''));
                        setLastEn(chapter.number ?? null);
                      } catch {
                        /* the marker is a convenience */
                      }
                    }}
                    className={
                      chapter.number && chapter.number === lastEn
                        ? 'rounded-lg border border-primary px-2 py-1.5 text-center text-[11px] text-primaryLight'
                        : 'rounded-lg border border-line px-2 py-1.5 text-center text-[11px] text-ink hover:border-primary'
                    }
                  >
                    {chapter.number ?? chapter.title}
                  </Link>
                ))}
              </div>
            </>
          )}
        </Card>
      ) : null}

      {others.length ? (
        <Card className="p-3" data-testid="section-work-other-editions">
          <p className="mb-2 text-[12px] text-muted">{t('facts.otherEdition')}</p>
          <div className="flex flex-wrap gap-2">
            {others.map((row) => (
              <Link
                key={`${row.section}:${row.id}`}
                to={`/sections/${row.section}/${row.id}`}
                className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-primaryLight hover:underline"
              >
                {sectionLabel(row.section)} — {arabicName(row) ?? row.title_english ?? row.title_original}
              </Link>
            ))}
          </div>
        </Card>
      ) : null}

      {chapterLinks.length ? (
        <Card className="p-4" data-testid="section-work-chapters">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-ink">{t('facts.chaptersTitle')}</h2>
            <span className="text-[10px] text-muted">
              {(readSource?.unavailable?.length ?? 0) > 0
                ? t('facts.chaptersAvailability')
                    .replace('{ok}', String(chapterLinks.length - (readSource?.unavailable?.length ?? 0)))
                    .replace('{bad}', String(readSource?.unavailable?.length ?? 0))
                : chapterTotal
                  ? t('facts.chaptersPartial').replace('{shown}', String(chapterLinks.length)).replace('{total}', String(chapterTotal))
                  : t('novel.loadedCount').replace('{n}', String(chapterLinks.length))}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8" dir="ltr" data-testid="section-work-chapter-grid">
            {chapterLinks.map((row) =>
              unavailable.has(row.n) ? (
                <span
                  key={row.n}
                  aria-disabled="true"
                  title={t('facts.chapterUnavailable')}
                  className="rounded-lg border border-line px-1 py-1.5 text-center text-[11px] text-muted line-through opacity-50"
                  data-testid={`chapter-unavailable-${row.n}`}
                >
                  {row.n}
                </span>
              ) : row.external ? (
                <a
                  key={row.n}
                  href={row.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-line px-1 py-1.5 text-center text-[11px] text-ink hover:border-primary"
                  data-testid={`chapter-${row.n}`}
                >
                  {row.n}
                </a>
              ) : (
                <Link
                  key={row.n}
                  to={row.href}
                  className="rounded-lg border border-line px-1 py-1.5 text-center text-[11px] text-ink hover:border-primary"
                  data-testid={`chapter-${row.n}`}
                >
                  {row.n}
                </Link>
              ),
            )}
          </div>
          <p className="mt-2 text-[10px] text-muted">{t('facts.chaptersLoadNote')}</p>
        </Card>
      ) : null}

      {!chapterLinks.length && work.section !== 'anime' ? (
        <Card className="p-4" data-testid="section-work-soon">
          <p className="text-[12px] text-muted">{readSource?.kind === 'none' ? t('facts.sourceDown') : t('facts.soon')}</p>
        </Card>
      ) : null}

      <Card className="p-4" data-testid="section-work-facts">
        <h2 className="mb-3 text-[13px] font-semibold text-ink">{t('facts.title')}</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[10px] text-muted">{label}</dt>
              <dd className="truncate text-[12px] text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {readSource?.kind === 'fx' ? (
        <Card className="p-4" data-testid="fx-read">
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('facts.fxTitle')}</h2>
          <a
            href={`https://fareeqx.com/series/${readSource.slug ?? work.id}/${readSource.chapter ?? 1}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-medium text-white"
            data-testid="fx-read-link"
          >
            <ExternalLink size={13} />
            {t('facts.readOnFx')}
          </a>
          <p className="mt-2 text-[10px] leading-5 text-muted">{t('facts.fxNote')}</p>
        </Card>
      ) : null}

      {work.section === 'anime' ? (
        <Card className="p-4" data-testid="anime-watch">
          <h2 className="mb-2 text-[13px] font-semibold text-ink">{t('facts.watchTitle')}</h2>
          {(work.watch_links ?? []).some((link) => link.verified) ? (
            <div className="flex flex-wrap gap-2">
              {(work.watch_links ?? [])
                .filter((link) => link.verified)
                .map((link) => (
                  <a
                    key={`${link.provider}:${link.url}`}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-medium text-white"
                    data-testid={`watch-${link.provider.toLowerCase()}`}
                  >
                    <ExternalLink size={13} />
                    {t('facts.watchOn').replace('{p}', link.provider)}
                  </a>
                ))}
            </div>
          ) : (
            <p className="text-[12px] text-muted" data-testid="anime-no-watch">{t('facts.watchNone')}</p>
          )}
          <p className="mt-2 text-[10px] text-muted">{t('facts.watchNote')}</p>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <FollowButton workId={work.id} />
      </div>

      <PriorityButton
        workId={work.id}
        title={title}
        slug={work.read_source?.slug ?? work.id}
        section={work.section}
        incomplete={
          !work.cover_url ||
          (work.section === 'anime' ? work.episodes == null : !(work.chapters ?? 0))
        }
      />

      <div className="flex flex-wrap items-center gap-2" data-testid="section-work-community">
        <LikeButton workId={work.id} />
        <WorkViewsLine workId={work.id} chapterCount={work.chapters ?? undefined} />
      </div>

      <RecommendStrip workId={work.id} genres={work.genres ?? undefined} />

      <CommentsSection workId={work.id} />
    </div>
  );
}
