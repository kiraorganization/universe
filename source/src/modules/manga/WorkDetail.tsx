import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { resolveRedirect } from '../../services/library/redirects';
import { ArrowLeft, BookOpen, Heart, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useI18n, useFormat } from '../../app/i18n';
import { useCategories, useChapters, useFavoriteIds, useProgressMap, useWork } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { CoverImage } from '../../components/ui/CoverImage';
import { Rating } from '../../components/ui/Rating';
import { Modal } from '../../components/ui/Modal';
import { CommentsSection } from '../../components/community/CommentsSection';
import { LikeButton, RecommendStrip } from '../../components/community/CommunityBits';
import { PriorityButton } from '../../components/community/PriorityButton';
import { Select } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { db, deleteChapterCascade, deleteWorkCascade, getSetting, reindexChapters, setSetting } from '../../database/db';
import { WorkFormModal } from './WorkFormModal';
import { AddToWatchtowerModal } from '../watchtower/AddToWatchtowerModal';
import { Cloud } from 'lucide-react';
import { isAdmin } from '../../app/admin/adminMode';
import { publishWork } from '../../services/hosting/sync';
import { Radar } from 'lucide-react';
import type { LibraryStatus } from '../../types';
import { AnimeWatch } from '../anime/AnimeWatch';
import { EpisodeList } from '../anime/EpisodeList';
import { loadChapterIndex, type IndexedChapters } from '../../services/discovery/chapterIndex';
import { availableLanguages, importChapter, listChapters, type RemoteChapter } from '../../services/discovery/arabicChapters';
import { MT_PINNED, mtChapters } from '../../services/discovery/mangatime';
import { AZ_PINNED, azoraChapters } from '../../services/discovery/azora';
import { openSourceChapters, openSourceFor } from '../../services/discovery/openSources';
import { WorkFacts } from '../library/WorkFacts';


type RemoteRow = RemoteChapter & { unavailable?: boolean };

interface SourceChapterListProps {
  state: { status: 'idle' | 'loading' | 'ok' | 'error'; lang?: string; chapters: RemoteRow[]; error?: string; machine?: boolean; sourceLabel?: string };
  localByRef: Map<string, string>;
  openingId: string | null;
  onOpen: (chapter: RemoteRow) => void;
  onRetry: () => void;
  onShowOther: () => void;
  otherBusy: boolean;
  readPath: (chapterId: string) => string;
}

function SourceChapterList({ state, localByRef, openingId, onOpen, onRetry, readPath, onShowOther, otherBusy }: SourceChapterListProps) {
  const { t } = useI18n();
  // The screen never shows a raw engine message: the cause is named in Arabic
  // and the retry button sits next to it.
  const cause = (raw?: string) => {
    if (!raw) return t('work.errGeneric');
    if (/429/.test(raw)) return t('work.errRate');
    if (/\b5\d\d\b/.test(raw)) return t('work.errSource');
    if (/fetch|network|Failed|offline/i.test(raw)) return t('work.errNetwork');
    return t('work.errGeneric');
  };
  if (state.status === 'idle') return null;
  return (
    <div className="mb-3 rounded-lg border border-line/70 p-3" data-testid="remote-chapters">
      {state.status === 'loading' ? (
        <p className="text-[12px] text-muted">{t('work.loadingChapters')}</p>
      ) : state.status === 'error' ? (
        <div className="space-y-2" data-testid="chapters-error">
          <p className="text-[12px] text-danger">{t('work.chaptersFailed')}</p>
          <p className="text-[11px] text-muted">{cause(state.error)}</p>
          <button
            type="button"
            onClick={onRetry}
            data-testid="retry-chapters"
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:bg-card/70"
          >
            {t('work.retry')}
          </button>
        </div>
      ) : state.chapters.length ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] text-muted">
              {state.machine ? (
                <span className="me-2 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning" data-testid="machine-badge">
                  {t('work.machineTranslation')}
                </span>
              ) : null}
              {state.lang === 'ar'
                ? t('work.arabicChapters')
                : state.lang === 'en'
                  ? t('work.englishChapters')
                  : t('work.otherLanguageChapters').replace('{code}', (state.lang ?? '').toUpperCase())}{' '}
              · {state.chapters.length}
              {state.sourceLabel ? <span className="ms-2 text-[11px] text-muted" data-testid="chapter-source">· {state.sourceLabel}</span> : null}
            </span>
          </div>
          <ul className="max-h-56 space-y-1 overflow-y-auto thin-scroll">
            {state.chapters.map((chapter) =>
              chapter.unavailable ? (
                <li key={chapter.id} data-testid="unavailable-chapter">
                  <div className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-muted opacity-70">
                    <span>{chapter.label ?? `${t('work.chapterNumber')} ${chapter.number}`}</span>
                    <span className="rounded bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">{t('work.chapterUnavailable')}</span>
                  </div>
                </li>
              ) : (
              <li key={chapter.id}>
                <Link
                  to={localByRef.has(chapter.id) ? readPath(localByRef.get(chapter.id) as string) : '#'}
                  onClick={(event) => {
                    if (localByRef.has(chapter.id)) return;
                    event.preventDefault();
                    if (openingId === null) onOpen(chapter);
                  }}
                  data-testid="remote-chapter"
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-start text-[12px] text-ink hover:bg-card/70"
                >
                  <span>{chapter.label ?? (chapter.number ? `${t('work.chapterNumber')} ${chapter.number}` : chapter.title)}</span>
                  <span className={localByRef.has(chapter.id) ? 'text-[11px] text-primaryLight' : 'text-[11px] text-muted'}>
                    {localByRef.has(chapter.id)
                      ? t('work.imported')
                      : openingId === chapter.id
                        ? t('work.openingChapter')
                        : chapter.pages > 0
                          ? `${chapter.pages} ${t('work.pages')}`
                          : ''}
                  </span>
                </Link>
              </li>
              ),
            )}
          </ul>
        </div>
      ) : (
        <div className="space-y-2" data-testid="no-chapters">
          <p className="text-[12px] text-muted">{t('work.noArabic')}</p>
          <p className="text-[11px] text-muted">{t('work.otherLanguagesHint')}</p>
          <button
            type="button"
            onClick={onShowOther}
            disabled={otherBusy}
            data-testid="show-other-languages"
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:bg-card/70 disabled:opacity-50"
          >
            {otherBusy ? t('work.loadingChapters') : t('work.otherLanguages')}
          </button>
        </div>
      )}
    </div>
  );
}

export function WorkDetail() {
  const { workId } = useParams();
  const { t } = useI18n();
  const fmt = useFormat();
  const navigate = useNavigate();
  const { push } = useToast();
  const work = useWork(workId);
  // A merged-away copy sends its old link to the card that survived.
  const [mergedInto, setMergedInto] = useState<string | null>(null);
  useEffect(() => {
    if (!workId || work) return;
    let alive = true;
    resolveRedirect(workId)
      .then((target) => {
        if (!alive || !target) return;
        setMergedInto(target);
        navigate(`/manga/${target}`, { replace: true });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [workId, work, navigate]);
  // Novels and books open the document reader; manga opens the panel reader.
  const readPath = (chapterId: string) =>
    work && (work.type === 'novel' || work.type === 'book')
      ? `/read/doc/${work.id}/${chapterId}`
      : `/manga/${work?.id}/read/${chapterId}`;
  const chapters = useChapters(workId);
  const progress = useProgressMap();
  const favorites = useFavoriteIds();
  const categories = useCategories();
  const [editing, setEditing] = useState(false);
  // The owner's controls are absent from the page, not hidden: a visitor's DOM
  // must not contain a delete or edit control at all.
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    setAdmin(isAdmin());
  }, []);
  const [watchOpen, setWatchOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [fetchingArabic, setFetchingArabic] = useState(false);
  // A work that is not on this device is still a real work: it is looked up in
  // the published sections, and the page that knows its chapter list opens.
  const [sectionHit, setSectionHit] = useState<{ section: string; id: string } | null>(null);
  useEffect(() => {
    if (work || !workId) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      import('../../services/library/sections')
        .then((mod) => mod.loadAllSections())
        .then((rows) => {
          if (!alive) return;
          const hit = rows.find((row) => row.id === workId);
          if (hit) setSectionHit({ section: hit.section, id: hit.id });
        })
        .catch(() => undefined);
    }, 1200);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [work, workId]);

  // A page that cannot find its work stops saying "loading" after a few seconds.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    const timer = window.setTimeout(() => setWaited(true), 5000);
    return () => window.clearTimeout(timer);
  }, [workId]);

  const [remote, setRemote] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error'; lang?: string; chapters: RemoteRow[]; error?: string; machine?: boolean; sourceLabel?: string }>({
    status: 'idle',
    chapters: [],
  });
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // One list is drawn and one number counts it: source chapters first, then any
  // local chapter that the source list does not already cover.
  const localByRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const chapter of chapters ?? []) if (chapter.sourceRef) map.set(chapter.sourceRef, chapter.id);
    return map;
  }, [chapters]);
  // One row per chapter: the same number can arrive from more than one batch or
  // source, and the list must never show a chapter twice.
  const sourceRows = useMemo(() => {
    if (remote.status !== 'ok') return [];
    const seen = new Set<string>();
    return remote.chapters.filter((row) => {
      const key = `${row.lang ?? ''}:${row.number ?? row.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [remote]);
  const localOnly = (chapters ?? []).filter((chapter) => !chapter.sourceRef || !sourceRows.some((row) => row.id === chapter.sourceRef));
  const shownCount = sourceRows.length + localOnly.length;

  // The chapter list loads itself from the source: Arabic first, English second.
  // The Arabic source leads for the works it carries: its chapters are the ones
  // the owner can actually read in Arabic.
  // Machine-translated Arabic is opt-in: the owner turned it off because the
  // translation quality is poor, so human Arabic (MangaDex) leads by default.
  const [allowAutoTranslated, setAllowAutoTranslated] = useState(false);
  useEffect(() => {
    // A stored "true" from an older build would bring machine-written chapters
    // back, so it is cleared once here instead of being honoured.
    setSetting('sources.autoTranslated', false).catch(() => undefined);
  }, []);
  // A work that came from the Arabic source is read there; a MangaDex work only
  // falls back to it when the owner turns machine translation on.
  // Human-translated Arabic leads: Azora first, then the Arabic source the
  // owner turned off, then MangaDex.
  const azSlug = work?.sourceRef ? AZ_PINNED[work.sourceRef] : undefined;
  // Machine-translated Arabic is never shown unless the owner turned it on, and
  // a work that only exists there is not silently emptied: the screen explains
  // and offers the switch.
  // Machine-translated text is not a chapter. The owner's rule is that a chapter
  // shows its real pages or is marked unavailable, so this path is never used to
  // fill a list or a reader with written text.
  const mtSlug = undefined;
  const machineOnly = work?.sourceId === 'mangatime' && !allowAutoTranslated;
  // A work whose chapter list is only rendered by its source's JavaScript has a
  // real list kept in our index; it is used before any partial feed.
  const [indexed, setIndexed] = useState<IndexedChapters | null>(null);
  useEffect(() => {
    if (!work?.sourceRef) return;
    let alive = true;
    loadChapterIndex()
      .then((all) => {
        if (!alive) return;
        // The index is keyed by the catalogue id; a work added to the shelf from
        // the catalogue gets its own library id, so the name is matched as well.
        const norm = (value: string) =>
          String(value || '')
            .toLowerCase()
            .replace(/[\u064B-\u0652\u0640]/g, '')
            .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
            .replace(/\u0649/g, '\u064A')
            .replace(/\u0629/g, '\u0647')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
        const direct = all[work.sourceRef as string];
        const byTitle = Object.values(all).find((entry) => norm(entry.title) === norm(work.title));
        setIndexed(direct ?? byTitle ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [work?.sourceRef]);
  useEffect(() => {
    if (!indexed) return;
    setRemote({
      status: 'ok',
      lang: 'ar',
      chapters: indexed.chapters.map((n) => ({
        id: `ix:${n}`,
        number: n,
        title: `فصل ${n}`,
        pages: 0,
        lang: 'ar',
      })),
    });
  }, [indexed]);

  // An open Arabic source of its own leads the list: it is the one the pages can
  // actually be read from here, so its chapters are the ones shown first.
  const openSource = useMemo(() => openSourceFor(work), [work]);
  useEffect(() => {
    if (!openSource) return;
    // A source that renders only part of its list must not shrink the page: when
    // the published index already knows more chapters, the index is what stays.
    if (indexed && indexed.chapters.length > 0) {
      setRemote({
        status: 'ok',
        lang: 'ar',
        chapters: indexed.chapters.map((n) => ({ id: `ix:${n}`, number: n, title: `فصل ${n}`, pages: 0, lang: 'ar' })),
      });
      return;
    }
    let cancelled = false;
    setRemote({ status: 'loading', chapters: [] });
    openSourceChapters(openSource)
      .then((rows) => {
        if (cancelled) return;
        if (!rows.length) throw new Error('no-chapters');
        setRemote({
          status: 'ok',
          lang: 'ar',
          machine: false,
          sourceLabel: openSource.label,
          chapters: rows.map((row) => ({
            id: `${openSource.kind}:${row.number}`,
            number: row.number,
            title: row.title,
            pages: 0,
            lang: 'ar',
            unavailable: row.available === false,
          })),
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRemote({ status: 'error', chapters: [], error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [openSource, reloadKey, indexed]);

  useEffect(() => {
    if (openSource) return;
    if (!work?.sourceRef) return;
    if (work.sourceId !== 'mangadex' && work.sourceId !== 'mangatime') return;
    // A work whose only feed is machine translation has nothing to list while
    // that is switched off; asking MangaDex for a MangaTime slug only produced a
    // 404 the screen reported as a broken chapter list.
    if (work.sourceId === 'mangatime' && !allowAutoTranslated) {
      setRemote({ status: 'ok', chapters: [], lang: 'ar', machine: true });
      return;
    }
    // A MangaDex work is keyed by its uuid; anything else is not a MangaDex id.
    if (work.sourceId === 'mangadex' && !/^[0-9a-f-]{32,36}$/i.test(work.sourceRef)) {
      setRemote({ status: 'ok', chapters: [], lang: 'ar' });
      return;
    }
    let cancelled = false;
    void (async () => {
      if (azSlug) {
        setRemote({ status: 'loading', chapters: [] });
        try {
          const rows = await azoraChapters(azSlug);
          if (cancelled) return;
          if (rows.length) {
            setRemote({
              status: 'ok',
              lang: 'ar',
              // Azora publishes human Arabic translation: labelling it machine
              // told the reader the chapters were auto-generated, which is false.
              machine: false,
              sourceLabel: 'أزورا',
              chapters: rows.map((row) => ({
                id: `az:${row.number}`,
                number: row.number,
                title: row.title,
                pages: row.pages,
                lang: 'ar',
              })),
            });
            return;
          }
        } catch {
          /* fall through to the next source */
        }
      }
      if (mtSlug) {
        setRemote({ status: 'loading', chapters: [] });
        try {
          const rows = await mtChapters(mtSlug);
          if (cancelled) return;
          if (rows.length) {
            setRemote({
              status: 'ok',
              lang: 'ar',
              machine: true,
              chapters: rows.map((row) => ({
                id: `mt:${row.number}`,
                number: row.number,
                title: row.title?.trim() || `فصل ${row.number}`,
                pages: row.pageCount ?? 0,
                lang: row.language ?? 'ar',
              })),
            });
            return;
          }
        } catch {
          /* the Arabic source failed; the MangaDex path below still runs */
        }
      }
      setRemote({ status: 'loading', chapters: [] });
      try {
        let lang = 'ar';
        // One language failing must not hide the other: an Arabic feed that
        // errors and an Arabic feed that is empty are two different things.
        let list = await listChapters(work.sourceRef as string, 'ar', 40).catch(() => []);
        if (!list.length) {
          lang = 'en';
          list = await listChapters(work.sourceRef as string, 'en', 40);
        }
        // A work whose chapters exist in another language still has real chapters;
        // the list says which language they are instead of showing nothing.
        if (!list.length) {
          const available = await availableLanguages(work.sourceRef as string).catch(() => []);
          for (const candidate of available) {
            if (candidate === 'ar' || candidate === 'en') continue;
            const rows = await listChapters(work.sourceRef as string, candidate, 40).catch(() => []);
            if (rows.length) {
              lang = candidate;
              list = rows;
              break;
            }
          }
        }
        if (!cancelled) setRemote({ status: 'ok', lang, chapters: list });
      } catch (err) {
        // The stack goes to the console so a real defect is diagnosable; the
        // screen still gets a plain-language message.
        console.error('chapter list failed', err);
        if (!cancelled) setRemote({ status: 'error', chapters: [], error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [work?.id, work?.sourceRef, work?.sourceId, reloadKey, mtSlug, azSlug, openSource]);

  // A source chapter opens straight away and streams its pages; nothing is
  // downloaded first. The pages that get read are cached in the background.
  function openRemoteChapter(chapter: RemoteRow) {
    if (!work) return;
    // A chapter no source can serve is not opened at all: no reader, no redirect.
    if (chapter.unavailable) return;
    if (chapter.id.startsWith('ix:') && indexed) {
      const url = `${indexed.base}${chapter.number}`;
      const query = new URLSearchParams({
        work: work.title,
        n: String(chapter.number ?? ''),
        url,
        page: `https://megamanhwa.com/work/${indexed.slug}`,
      });
      navigate(`/source-chapter?${query.toString()}`);
      return;
    }
    const query = new URLSearchParams({ n: chapter.number ? String(chapter.number) : '', t: chapter.title });
    // The chapter the person is in the middle of decides what comes next, so the
    // reader is told both neighbours up front instead of guessing them itself.
    const list = remote.chapters;
    const at = list.findIndex((row) => row.id === chapter.id);
    if (at >= 0) {
      const prev = list[at - 1];
      const next = list[at + 1];
      if (prev) {
        query.set('pv', prev.number ? String(prev.number) : '');
        query.set('pvi', prev.id);
        query.set('pvt', prev.title ?? '');
      }
      if (next) {
        query.set('nx', next.number ? String(next.number) : '');
        query.set('nxi', next.id);
        query.set('nxt', next.title ?? '');
      }
    }
    if (openSource) {
      // The open source's own pages are read here, in this reader.
      query.set('src', openSource.kind);
      query.set('slug', openSource.slug);
    } else if (azSlug) {
      // The source's pages are read here, in this reader: sending the reader to
      // another site to read a chapter is not reading on this site.
      query.set('src', 'az');
      query.set('slug', azSlug);
    } else if (mtSlug) {
      query.set('src', 'mt');
      query.set('slug', mtSlug);
    }
    navigate(`/manga/${work.id}/stream/${chapter.id}?${query.toString()}`);
  }

  async function fetchArabicChapter() {
    if (!work?.sourceRef) return;
    setFetchingArabic(true);
    try {
      const list = await listChapters(work.sourceRef, 'ar', 24);
      if (!list.length) {
        push(t('work.noArabic'), 'error');
        return;
      }
      const result = await importChapter(work, list[0]);
      if (!result.pages) {
        push(t('work.noArabic'), 'error');
        return;
      }
      navigate(readPath(result.chapterId));
    } catch (err) {
      push(`${t('work.fetchFailed')}: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setFetchingArabic(false);
    }
  }
  const [otherBusy, setOtherBusy] = useState(false);

  /**
   * A work with no Arabic or English chapters is not a dead end: the source
   * usually carries it in other languages, so the screen offers those instead of
   * leaving an empty list.
   */
  async function showOtherLanguages() {
    if (!work?.sourceRef || otherBusy) return;
    setOtherBusy(true);
    try {
      const langs = (await availableLanguages(work.sourceRef)).filter((code) => code !== 'ar' && code !== 'en');
      for (const code of langs) {
        const list = await listChapters(work.sourceRef, code, 40);
        if (list.length) {
          setRemote({ status: 'ok', lang: code, chapters: list });
          return;
        }
      }
      push(t('work.noOtherLanguages'), 'error');
    } catch (err) {
      push(`${t('work.chaptersFailed')}: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setOtherBusy(false);
    }
  }

  const [chapterToDelete, setChapterToDelete] = useState<string | null>(null);


  const entry = workId ? progress?.get(workId) : undefined;
  const favorite = workId ? favorites?.has(workId) : false;
  const categoryNames = useMemo(
    () => (work?.categoryIds ?? []).map((id) => categories?.find((c) => c.id === id)?.name).filter(Boolean) as string[],
    [work, categories],
  );

  const currentChapter = chapters?.find((c) => c.id === entry?.chapterId) ?? chapters?.[0];

  if (!work) {
    // A work that is not on this device is not "loading": waiting forever is the
    // one answer that never helps. After five seconds the page says what it knows.
    return (
      <div className="py-16 text-center text-sm text-muted" data-testid="work-missing-or-loading">
        {sectionHit ? (
          <Navigate to={`/sections/${sectionHit.section}/${sectionHit.id}`} replace />
        ) : waited ? (
          <>
            <p className="text-ink">{t('work.notInLibrary')}</p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Link to="/sections" className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink">
                {t('nav.sections')}
              </Link>
              <Link to="/catalog" className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink">
                {t('nav.catalog')}
              </Link>
            </div>
          </>
        ) : (
          t('common.loading')
        )}
      </div>
    );
  }

  async function toggleFavorite() {
    if (!work) return;
    if (favorite) await db.favorites.delete(work.id);
    else await db.favorites.put({ workId: work.id, createdAt: Date.now() });
  }

  async function setRating(value: number) {
    if (!work) return;
    await db.works.update(work.id, { rating: value || undefined, updatedAt: Date.now() });
  }

  async function setLibraryStatus(value: LibraryStatus) {
    if (!work) return;
    await db.works.update(work.id, { libraryStatus: value, updatedAt: Date.now() });
    push(t('toast.saved'), 'success');
  }

  async function removeWork() {
    if (!work) return;
    await deleteWorkCascade(work.id);
    push(t('toast.deleted'), 'success');
    navigate('/manga');
  }

  async function removeChapter() {
    if (!chapterToDelete || !work) return;
    await deleteChapterCascade(chapterToDelete);
    await reindexChapters(work.id);
    setChapterToDelete(null);
    push(t('toast.deleted'), 'success');
  }

  return (
    <div className="space-y-5">
      <Link to="/manga" className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
        <ArrowLeft size={13} className="rtl:rotate-180" />
        {t('nav.manga')}
      </Link>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-5 p-4 sm:flex-row sm:p-5">
          <div className="mx-auto w-36 shrink-0 sm:mx-0">
            <CoverImage mediaId={work.coverMediaId} title={work.title} className="aspect-[2/3] w-full" />
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <h1 className="text-lg font-semibold text-ink" data-testid="work-title-heading">
                {work.title}
              </h1>
              {work.titleEn ? <p className="text-xs text-muted">{work.titleEn}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="primary">{t(`work.status.${work.status}`)}</Badge>
              {work.authorName ? <Badge>{work.authorName}</Badge> : null}
              {work.isDemo ? <Badge tone="warn">demo</Badge> : null}
              {categoryNames.map((name) => (
                <Badge key={name}>{name}</Badge>
              ))}
            </div>
            {work.description ? (
              <p className="max-w-2xl text-[13px] leading-6 text-muted">{work.description}</p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              {currentChapter ? (
                <Link to={readPath(currentChapter.id)}>
                  <Button variant="primary" icon={<BookOpen size={16} />} data-testid="work-continue">
                    {entry ? t('work.continueReading') : t('work.startReading')}
                  </Button>
                </Link>
              ) : (
                <Link to={`/import?work=${work.id}`}>
                  <Button variant="primary" icon={<Upload size={16} />}>
                    {t('nav.import')}
                  </Button>
                </Link>
              )}
              <Button
                variant={favorite ? 'primary' : 'secondary'}
                icon={<Heart size={15} className={favorite ? 'fill-white' : ''} />}
                onClick={toggleFavorite}
                data-testid="work-favorite"
              >
                {favorite ? t('work.unfavorite') : t('work.favorite')}
              </Button>
              <div className="flex items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2">
                <span className="text-[11px] text-muted">{t('work.rate')}</span>
                <Rating value={work.rating} onChange={admin ? setRating : undefined} label={t('work.rate')} />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
              <Select
                value={work.libraryStatus}
                onChange={(e) => setLibraryStatus(e.target.value as LibraryStatus)}
                className="h-9 w-auto min-w-[150px] text-xs"
                aria-label={t('work.libraryStatus')}
              >
                <option value="reading">{t('library.reading')}</option>
                <option value="watching">{t('library.watching')}</option>
                <option value="completed">{t('library.completed')}</option>
                <option value="paused">{t('library.paused')}</option>
                <option value="plan_to_read">{t('library.planToRead')}</option>
                <option value="plan_to_watch">{t('library.planToWatch')}</option>
                <option value="none">{t('common.none')}</option>
              </Select>
              <span>{t('work.added')} {fmt.date(work.createdAt)}</span>
              <span>·</span>
              <span>{t('work.updated')} {fmt.date(work.updatedAt)}</span>
            </div>
          </div>

          {admin ? (
          <div className="flex shrink-0 flex-col gap-2" data-testid="admin-actions">
            <Button
              variant="secondary"
              icon={<Cloud size={14} />}
              onClick={async () => {
                const result = await publishWork(work.id);
                if (result.ok) push(t('hosting.published'), 'success');
                else if (result.error === 'hosting-disabled') push(t('hosting.disabledFirst'), 'error');
                else if (result.error?.startsWith('quota-exceeded')) push(t('hosting.quotaFull'), 'error');
                else push(t('hosting.publishFailed'), 'error');
              }}
              data-testid="work-publish"
            >
              {t('hosting.publish')}
            </Button>
            <Button variant="secondary" icon={<Radar size={14} />} onClick={() => setWatchOpen(true)} data-testid="work-watchtower">
              {t('wt.addToWatchtower')}
            </Button>
            <Button variant="secondary" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
              {t('work.edit')}
            </Button>
            <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>
              {t('work.delete')}
            </Button>
          </div>
          ) : null}
        </div>
      </Card>

      {work.type === 'anime' ? <EpisodeList workId={work.id} /> : null}

      {work.type === 'anime' ? (
        <AnimeWatch
          title={work.title}
          titleEn={work.titleEn}
          trailerId={work.trailerId}
          episodes={work.episodes}
          seasonYear={work.seasonYear}
          format={work.format}
        />
      ) : null}

      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">
            {work.type === 'anime' ? t('anime.episodesOnDevice') : t('work.chapters')}
            <span className="ms-2 text-xs font-normal text-muted" data-testid="chapter-count">
              {shownCount}
            </span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {sourceRows.length ? (
              <Button
                size="sm"
                variant="primary"
                icon={<BookOpen size={14} />}
                onClick={() => openRemoteChapter(sourceRows[sourceRows.length - 1])}
                data-testid="open-last-chapter"
              >
                {t('work.lastChapter')}
              </Button>
            ) : null}
            {work.sourceRef && work.sourceId === 'mangadex' ? (
              <a
                href={`https://mangadex.org/title/${work.sourceRef}`}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-source"
                className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-ink"
              >
                {t('work.openSource')}
              </a>
            ) : null}
            {!chapters?.length && work.sourceRef && work.sourceId === 'mangadex' ? (
              <Button
                size="sm"
                variant="primary"
                icon={<BookOpen size={14} />}
                loading={fetchingArabic}
                onClick={() => void fetchArabicChapter()}
                data-testid="fetch-arabic"
              >
                {remote.lang && remote.lang !== 'ar' ? t('work.readChapterIn').replace('{code}', remote.lang.toUpperCase()) : t('work.fetchArabic')}
              </Button>
            ) : null}
            <Link to={`/import?work=${work.id}`}>
              <Button size="sm" variant="secondary" icon={<Plus size={14} />}>
                {t('nav.import')}
              </Button>
            </Link>
          </div>
        </div>

        {machineOnly ? (
          <Card className="mb-3 p-3" data-testid="machine-only-notice">
            <p className="text-[12px] text-ink">{t('work.machineOnlyTitle')}</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">{t('work.machineOnlyBody')}</p>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                variant="primary"
                data-testid="allow-machine"
                onClick={() => {
                  void setSetting('sources.autoTranslated', true);
                  setAllowAutoTranslated(true);
                }}
              >
                {t('work.allowMachine')}
              </Button>
              <Link to="/settings">
                <Button size="sm" variant="secondary">
                  {t('nav.settings')}
                </Button>
              </Link>
            </div>
          </Card>
        ) : null}

        <SourceChapterList
          state={remote}
          localByRef={localByRef}
          openingId={openingId}
          onOpen={openRemoteChapter}
          onRetry={() => setReloadKey((key) => key + 1)}
          readPath={readPath}
          onShowOther={() => void showOtherLanguages()}
          otherBusy={otherBusy}
        />

        {!chapters?.length && remote.status === 'loading' ? (
          <p className="text-[12px] text-muted">{t('work.loadingChapters')}</p>
        ) : null}

        {localOnly.length ? (
          <ul className="divide-y divide-line/70" data-testid="chapter-list">
            {localOnly.map((chapter) => {
              const active = entry?.chapterId === chapter.id;
              return (
                <li key={chapter.id} className="flex items-center gap-3 py-2.5">
                  <Link
                    to={readPath(chapter.id)}
                    className="min-w-0 flex-1 rounded-lg px-1 py-0.5 hover:text-primaryLight"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-ink">
                        {chapter.number ? `${t('work.chapterNumber')} ${chapter.number}` : chapter.title}
                      </span>
                      {active ? <Badge tone="primary">{t('library.reading')}</Badge> : null}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {chapter.title} · {fmt.number(chapter.pageCount)} {t('work.pages')}
                      {active && entry ? ` · ${t('reader.page')} ${entry.pageIndex + 1}` : ''}
                    </div>
                  </Link>
                  <button
                    type="button"
                    aria-label={t('work.deleteChapter')}
                    onClick={() => setChapterToDelete(chapter.id)}
                    className="rounded-lg p-2 text-muted transition-colors hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : remote.status === 'ok' && remote.chapters.length ? null : remote.status === 'error' ? null : remote.status === 'loading' ? null : (
          <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-xs text-muted">
            {t('work.noChapters')}
          </p>
        )}
      </Card>

      <WorkFormModal open={editing} onClose={() => setEditing(false)} work={work} />
      <AddToWatchtowerModal work={work} open={watchOpen} onClose={() => setWatchOpen(false)} />

      <WorkFacts titles={[work.title, work.titleEn]} />

      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title={t('work.delete')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={removeWork}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted">{t('work.deleteConfirm')}</p>
      </Modal>

      <Modal
        open={!!chapterToDelete}
        onClose={() => setChapterToDelete(null)}
        title={t('work.deleteChapter')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setChapterToDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={removeChapter}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted">{t('work.deleteChapterConfirm')}</p>
      </Modal>

      <PriorityButton workId={work.id} incomplete={!work.coverMediaId || !shownCount} />

      <div className="flex flex-wrap items-center gap-2" data-testid="work-community">
        <LikeButton workId={work.id} />
      </div>

      <RecommendStrip workId={work.id} />

      <CommentsSection workId={work.id} />
    </div>
  );
}
