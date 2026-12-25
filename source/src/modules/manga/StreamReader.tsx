import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { chapterHref, neighbourFrom } from './readerNav';
import { man9aPages } from '../../services/discovery/man9a';
import { openSourceChapters } from '../../services/discovery/openSources';
import { ArrowLeft, Download, Flag } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useWork } from '../../hooks/useLibrary';
import { getChapterSource, importChapter, mangadexPages, proxiedUrl, type ChapterSource } from '../../services/discovery/arabicChapters';
import { MT_PINNED, mtPages } from '../../services/discovery/mangatime';
import { azoraPages } from '../../services/discovery/azora';
import { threeAsqPages } from '../../services/discovery/threeasq';
import { riwaqPages } from '../../services/discovery/riwaq';
import { mangarabiPages } from '../../services/discovery/mangarabi';
import { reportChapter } from '../../services/audit/reports';
import { imageThroughServer } from '../../services/discovery/serverProxy';
import { CommentsSection } from '../../components/community/CommentsSection';
import { getSetting } from '../../database/db';

/**
 * Reads a source chapter straight from the network: the reader opens at once and
 * every page loads as it is reached, with the next few fetched ahead. Nothing has
 * to be downloaded first. The pages that do load are cached in the background so
 * the same chapter opens offline next time.
 */
/**
 * The address a page is actually fetched from.
 *
 * Our proxy exists to get around hosts that refuse the browser. It is not free:
 * every picture goes Cloudflare → source → Cloudflare → phone, so a host that
 * serves the browser directly is faster without it. Some hosts refuse the proxy
 * outright, so those must go direct. The choice is made per host, and a direct
 * picture that fails falls back to the proxy.
 */
const DIRECT_HOSTS = ['appswat.com', 'riwaqmanhwa.com'];
const PROXY_ONLY_HOSTS = ['reader-cdn.mangarabi.com'];

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * A page redrawn at phone width before it is sent.
 *
 * Webtoon pages are published for a desktop screen: 800-1000 px wide and up to
 * ten thousand pixels tall, which is hundreds of kilobytes for one picture. The
 * phone shows them at about 400 px, so the same page is fetched at 800 px wide
 * and WebP — the artwork and the lettering stay sharp, the bytes fall by a third
 * to two thirds. The resize service is only used where the source allows it; a
 * source that blocks it keeps its original file.
 */
const RESIZE_HOSTS = ['riwaqmanhwa.com', 'reader-cdn.mangarabi.com'];

/**
 * How long the chapter took, from the tap to the first picture and to the last.
 *
 * Written to the console and to `window.__kiraTiming` so a measurement can be
 * read from a real browser instead of being estimated.
 */
export interface ChapterTiming {
  pages: number | null;
  first: number | null;
  last: number | null;
}

/** Page lists that already live on our own host, kept for the session. */
let staticPagesCache: Record<string, { pages?: Record<string, string[]> }> | null = null;
const loadStaticPages = async (): Promise<Record<string, { pages?: Record<string, string[]> }>> => {
  if (staticPagesCache) return staticPagesCache;
  const res = await fetch(`${import.meta.env.BASE_URL}chapters.json`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('no-list');
  staticPagesCache = (await res.json()) as Record<string, { pages?: Record<string, string[]> }>;
  return staticPagesCache;
};

const preload = (url: string, high = false) =>
  new Promise<void>((resolve) => {
    const image = new Image();
    if (high) image.fetchPriority = 'high';
    image.onload = () => resolve();
    image.onerror = () => resolve();
    image.src = url;
    if (image.complete) resolve();
  });

export function resizedPageUrl(raw: string): string | null {
  const host = hostOf(raw);
  if (!RESIZE_HOSTS.some((h) => host.endsWith(h))) return null;
  const target = raw.replace(/^https?:\/\//, '');
  return `https://images.weserv.nl/?url=${encodeURIComponent(target)}&w=700&output=webp&q=68&we`;
}

export function pageUrl(raw: string, index = 99): string {
  const host = hostOf(raw);
  if (PROXY_ONLY_HOSTS.some((h) => host.endsWith(h))) return proxiedUrl(raw);
  // The first two pictures decide how fast the chapter feels, so they are taken
  // exactly as the source serves them: no extra hop in front of the first paint.
  const resized = index < 2 ? null : resizedPageUrl(raw);
  if (resized) return resized;
  if (DIRECT_HOSTS.some((h) => host.endsWith(h))) return raw;
  return proxiedUrl(raw);
}

/** The next address to try when the first one did not arrive. */
export function pageUrlFallback(raw: string): string | null {
  const host = hostOf(raw);
  const resized = resizedPageUrl(raw);
  if (resized) return raw; // the original file, if the resized copy failed
  if (PROXY_ONLY_HOSTS.some((h) => host.endsWith(h))) return null;
  return proxiedUrl(raw);
}

export function StreamReader() {
  const { workId, chapterId } = useParams();
  const [params] = useSearchParams();
  const { t } = useI18n();
  const work = useWork(workId);
  const [source, setSource] = useState<ChapterSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const [retried, setRetried] = useState<Record<number, string>>({});
  const [attempts, setAttempts] = useState<Record<number, number>>({});
  const [reloadTick, setReloadTick] = useState(0);
  // A frame's height comes from the picture itself once it has arrived.
  const [ratios, setRatios] = useState<Record<number, number>>({});
  // A picture far shorter than a page is not a page: it is the source's own
  // banner. It is hidden rather than counted as part of the chapter.
  const [skipped, setSkipped] = useState<Record<number, boolean>>({});
  // The first picture has ten seconds. After that the reader says so instead of
  // spinning for ever.
  const [slow, setSlow] = useState(false);
  const firstSeen = useRef(false);
  const [saved, setSaved] = useState(false);
  const [reported, setReported] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const isTextChapter = error === 'text-chapter' || error === 'cover-only';
  const boxRef = useRef<HTMLDivElement | null>(null);
  const touchStart = useRef<number | null>(null);
  // The measurement starts when the chapter is asked for, not when it paints.
  const timing = useRef<{ start: number; pages: number | null; first: number | null; last: number | null }>({
    start: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    pages: null,
    first: null,
    last: null,
  });
  const navigate = useNavigate();
  // Full quality unless the person turned the smaller copy on themselves.
  const [dataSaver, setDataSaver] = useState(false);
  useEffect(() => {
    getSetting<boolean>('reader.dataSaver', false)
      .then((value) => setDataSaver(value === true))
      .catch(() => undefined);
  }, []);

  const number = params.get('n') ?? '';
  const title = params.get('t') ?? '';
  // Arabic chapters come from MangaTime; MangaDex chapters carry their own id.
  const srcParam = params.get('src');
  const mtSlug = srcParam === 'mt' ? params.get('slug') : null;
  const azSlug = srcParam === 'az' ? params.get('slug') : null;
  const m9Slug = srcParam === 'm9' ? params.get('slug') : null;
  const asSlug = srcParam === '3q' ? params.get('slug') : null;
  const rqSlug = srcParam === 'rq' ? params.get('slug') : null;
  const mrSlug = srcParam === 'mr' ? params.get('slug') : null;
  const mdSlug = srcParam === 'md' ? params.get('slug') : null;
  const stSlug = srcParam === 'st' ? params.get('slug') : null;
  // The chapter's own page on the source: the referrer a picture may be checked against.
  const sourcePage =
    stSlug || srcParam === 'fx'
      ? `https://${srcParam === 'fx' ? 'fareeqx.com/series' : 'man9a.net'}/${params.get('slug') ?? ''}/${number}`
      : null;
  const asUrl = srcParam === '3q' ? params.get('cu') : null;
  const [mtUrls, setMtUrls] = useState<string[] | null>(null);
  const sourceUrl =
    params.get('src') === 'az' && params.get('slug') && number
      ? `https://azorafly.com/series/${params.get('slug')}/chapter-${number}`
      : null;

  // Both neighbours arrive with the chapter, so the end of a chapter is a place
  // to keep reading from instead of a dead end.
  const srcKind: 'az' | 'mt' | '3q' | 'rq' | 'mr' | 'm9' | null = azSlug
    ? 'az'
    : m9Slug
      ? 'm9'
      : rqSlug
      ? 'rq'
      : mrSlug
        ? 'mr'
        : mtSlug
          ? 'mt'
          : asSlug
            ? '3q'
            : null;
  const sourceSlug = azSlug ?? m9Slug ?? rqSlug ?? mrSlug ?? mtSlug ?? asSlug ?? null;
  const neighbour = (prefix: 'pv' | 'nx') => {
    const found = neighbourFrom(params, prefix);
    if (!found) return null;
    return {
      num: found.number ?? '',
      label: found.title || (found.number ? `${t('work.chapterNumber')} ${found.number}` : ''),
      href: chapterHref({
        workId: workId ?? '',
        chapterId: chapterId ?? '',
        current: found,
        prefix,
        source: srcKind,
        slug: sourceSlug,
      }),
    };
  };
  const prevChapter = neighbour('pv');
  const nextChapter = neighbour('nx');

  // A chapter opened from outside the app (a shared link, a search result) has
  // no neighbours in its address. The source still knows the whole list, so the
  // neighbours are read from it and the reader never becomes a dead end.
  const [autoNav, setAutoNav] = useState<{ prev: number | null; next: number | null } | null>(null);
  useEffect(() => {
    setAutoNav(null);
    const kind = srcKind;
    const slug = sourceSlug;
    const current = Number(number);
    if (!kind || !slug || !current || (kind !== 'm9' && kind !== 'rq' && kind !== 'mr')) return;
    let alive = true;
    openSourceChapters({ kind, slug, label: '' })
      .then((rows) => {
        if (!alive || !rows.length) return;
        const numbers = rows.map((row) => row.number).sort((a, b) => a - b);
        const lower = numbers.filter((n) => n < current);
        const higher = numbers.filter((n) => n > current);
        setAutoNav({
          prev: lower.length ? lower[lower.length - 1] : null,
          next: higher.length ? higher[0] : null,
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [srcKind, sourceSlug, number]);

  const sourceHref = (chapter: number) =>
    `/manga/${workId ?? ''}/stream/${chapter}?${new URLSearchParams({
      src: String(srcParam ?? ''),
      slug: String(sourceSlug ?? ''),
      n: String(chapter),
    }).toString()}`;
  const prevTarget = prevChapter
    ? prevChapter.href
    : autoNav?.prev
      ? sourceHref(autoNav.prev)
      : null;
  const nextTarget = nextChapter
    ? nextChapter.href
    : autoNav?.next
      ? sourceHref(autoNav.next)
      : null;
  const prevNumber = prevChapter?.num ?? (autoNav?.prev ? String(autoNav.prev) : '');
  const nextNumber = nextChapter?.num ?? (autoNav?.next ? String(autoNav.next) : '');

  // Reading mode: the chrome gets out of the way on its own, and a tap in the
  // middle of the page brings it back. The choice is remembered for the next
  // chapter, so a person who reads without bars keeps reading without bars.
  const [chromeHidden, setChromeHidden] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('reader.chrome') === 'hidden';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem('reader.chrome', chromeHidden ? 'hidden' : 'shown');
    } catch {
      /* private mode: the choice simply is not remembered */
    }
  }, [chromeHidden]);
  useEffect(() => {
    if (chromeHidden) return;
    const timer = window.setTimeout(() => setChromeHidden(true), 2000);
    return () => window.clearTimeout(timer);
  }, [chromeHidden, number]);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const now = window.scrollY;
      if (Math.abs(now - last) < 24) return;
      setChromeHidden(now > last);
      last = now;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // Hidden chrome gives its space back: a bar that keeps its height leaves a
  // black band over the top of the page, which is worse than the bar itself.
  const chromeClass = chromeHidden
    ? 'hidden'
    : 'max-h-24 opacity-100';

  useEffect(() => {
    let alive = true;
    if (!chapterId) return;
    setSource(null);
    setError(null);
    // A new chapter is a new measurement: the old one says nothing about it.
    timing.current = { start: performance.now(), pages: null, first: null, last: null };
    setRatios({});
    if (asUrl) {
      threeAsqPages(asUrl)
        .then((pages) => {
          if (!alive) return;
          const urls = pages.map((url, index) => pageUrl(url, index));
          setMtUrls(urls);
          setSource({ baseUrl: '', hash: '', files: urls });
        })
        .catch((err: unknown) => {
          if (alive) setError(err instanceof Error ? err.message : String(err));
        });
      return () => {
        alive = false;
      };
    }
    if (stSlug) {
      // Pages that already live on our own host: the list is published with the
      // site, so the chapter opens without asking any source.
      const chapterNumber = Number(number);
      if (!chapterNumber) {
        setError('bad-chapter');
        return;
      }
      loadStaticPages()
        .then(async (data) => {
          const hosted = data[stSlug]?.pages?.[String(chapterNumber)] ?? [];
          if (hosted.length >= 2) return hosted;
          // The chapters that are not hosted yet stay in the list and are read from
          // the source itself: a hosted work is faster, never narrower.
          // The pinned map is keyed by the catalogue id, but a reader link may carry
          // the source's own slug; both name the same work.
          const sourceSlug = workId
            ? MT_PINNED[workId] ?? (Object.values(MT_PINNED).includes(workId) ? workId : undefined)
            : undefined;
          if (!sourceSlug) throw new Error('no-pages');
          const fromSource = await mtPages(sourceSlug, chapterNumber);
          if (fromSource.pages.length < 2) throw new Error('no-pages');
          return fromSource.pages;
        })
        .then((urls) => {
          if (!alive) return;
          setMtUrls(urls);
          setSource({ baseUrl: '', hash: '', files: urls });
        })
        .catch((err) => {
          if (alive) setError(err instanceof Error ? err.message : String(err));
        });
      return () => {
        alive = false;
      };
    }
    if (azSlug || rqSlug || mrSlug || mtSlug || m9Slug || mdSlug) {
      const chapterNumber = Number(number);
      if (!chapterNumber) {
        setError('bad-chapter');
        return;
      }
      // A chapter that was opened before keeps its page list on the device: the
      // pictures can start loading at once instead of waiting for the source to
      // answer again. Signed links (mangarabi) expire, so they are never kept.
      const cacheKey = `kira:pages:${srcParam}:${params.get('slug') ?? ''}:${chapterNumber}`;
      if (srcParam !== 'mr') {
        try {
          const saved = JSON.parse(localStorage.getItem(cacheKey) || 'null') as { at: number; pages: string[] } | null;
          if (saved && Array.isArray(saved.pages) && saved.pages.length > 1 && Date.now() - saved.at < 12 * 3600 * 1000) {
            const urls = saved.pages.map((url, index) => pageUrl(url, index));
            setMtUrls(urls);
            setSource({ baseUrl: '', hash: '', files: urls });
          }
        } catch {
          /* a broken cache entry is simply ignored */
        }
      }
      (azSlug
        ? azoraPages(azSlug, chapterNumber)
        : mdSlug
          ? mangadexPages(mdSlug)
          : rqSlug
          ? riwaqPages(rqSlug, chapterNumber)
          : mrSlug
            ? mangarabiPages(mrSlug, chapterNumber)
            : m9Slug
          ? man9aPages(m9Slug, chapterNumber)
          : mtPages(mtSlug as string, chapterNumber).then((d) => d.pages))
        .then((pages) => {
          // A chapter that arrives as a single picture is the work's artwork, not
          // a page of it: no real chapter is one image long.
          if (pages.length < 2) throw new Error('cover-only');
          if (srcParam !== 'mr') {
            try {
              localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), pages }));
            } catch {
              /* the cache is a convenience, never a requirement */
            }
          }
          return pages.map((url, index) => pageUrl(url, index));
        })
        .then((urls) => {
          if (!alive) return;
          setMtUrls(urls);
          setSource({ baseUrl: '', hash: '', files: urls });
        })
        .catch((err: unknown) => {
          if (alive) setError(err instanceof Error ? err.message : String(err));
        });
      return () => {
        alive = false;
      };
    }
    getChapterSource(chapterId, dataSaver)
      .then((next) => {
        if (alive) setSource(next);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [chapterId, attempt, mtSlug, azSlug, rqSlug, mrSlug, m9Slug, asUrl, number, params, dataSaver]);

  const urls = useMemo(() => {
    if (mtUrls) return mtUrls;
    if (!source) return [];
    const dir = source.dir ?? 'data';
    return source.files.map((file) => proxiedUrl(`${source.baseUrl}/${dir}/${source.hash}/${file}`));
  }, [source, mtUrls]);

  // Ten seconds without a single picture is not a slow chapter, it is a chapter
  // that is not coming; the page offers a retry instead of a spinner.
  useEffect(() => {
    if (!urls.length || firstSeen.current) return;
    const timer = window.setTimeout(() => setSlow(true), 10000);
    return () => window.clearTimeout(timer);
  }, [urls]);

  // When the list of pages arrived, the pictures could start: that is the first
  // half of the measurement.
  useEffect(() => {
    if (!urls.length || timing.current.pages != null) return;
    timing.current.pages = Math.round(performance.now() - timing.current.start);
  }, [urls]);

  // The first two pages are the ones the reader is waiting for, so they are
  // fetched at high priority the moment the list arrives — and kept on the
  // device, so the next open paints them before the network is asked.
  useEffect(() => {
    if (!urls.length || typeof caches === 'undefined') return;
    caches
      .open('kira-universe-images')
      .then((cache) => Promise.all(urls.slice(0, 2).map((url) => cache.add(url).catch(() => undefined))))
      .catch(() => undefined);
  }, [urls]);

  // The first two pages are the ones the reader is waiting for, so they are
  // fetched at high priority the moment the list arrives — the rest can follow.
  useEffect(() => {
    if (!urls.length) return;
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = new URL(urls[0]).origin;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
    for (const url of urls.slice(0, 2)) {
      const image = new Image();
      image.fetchPriority = 'high';
      image.src = url;
    }
    return () => {
      link.remove();
    };
  }, [urls]);

  // Pictures are fetched in order: the first three the moment the list arrives,
  // the rest in the background two at a time. The reader never waits for the whole
  // chapter, and the network is never asked for sixty pictures at once.
  useEffect(() => {
    if (!urls.length) return;
    let cancelled = false;
    const rest = urls.slice(3);
    (async () => {
      await Promise.all(urls.slice(0, 3).map((url) => preload(url, true)));
      // The rest follow the eye: a picture is fetched when its frame comes near the
      // screen, so a chapter that is scrolled slowly is not downloaded twice over.
      const frames = Array.from(document.querySelectorAll('[data-testid^=stream-frame-]'));
      const near = new Set<Element>();
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) near.add(entry.target);
          }
        },
        { rootMargin: '1200px 0px' },
      );
      frames.forEach((frame) => observer.observe(frame));
      for (let i = 3; i < urls.length && !cancelled; i += 1) {
        const frame = frames[i];
        if (frame && !near.has(frame)) {
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          i -= 1;
          continue;
        }
        void preload(urls[i]);
      }
      observer.disconnect();
      if (!cancelled && timing.current.last == null) {
        timing.current.last = Math.round(performance.now() - timing.current.start);
        (window as unknown as { __kiraTiming?: ChapterTiming }).__kiraTiming = {
          pages: timing.current.pages,
          first: timing.current.first,
          last: timing.current.last,
        };
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urls]);

  // Reaching the last three pages means the next chapter is a moment away: its
  // first pictures are fetched now, so opening it starts already warm. Only lists
  // that already live on our host are read ahead; a source is never asked twice.
  useEffect(() => {
    if (!urls.length || !stSlug || page < urls.length - 3) return;
    const nextNum = Number(nextNumber) || 0;
    if (!nextNum) return;
    let alive = true;
    loadStaticPages()
      .then((all) => {
        if (!alive) return;
        const pages = all[stSlug]?.pages?.[String(nextNum)] ?? [];
        pages.slice(0, 3).forEach((url) => void preload(url, true));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [page, urls.length, stSlug, nextNumber]);

  // Whatever was read is kept on the device without asking, so the chapter opens
  // offline next time.
  //
  // Nothing is downloaded behind the reader's back: an automatic import pulls the
  // whole chapter at full quality the moment it opens, which is the opposite of
  // streaming on a phone. Offline copies are made only when the person taps
  // download, and that copy is the full-quality one.

  const download = useCallback(async () => {
    if (!source || !work || mtSlug || azSlug || rqSlug || mrSlug || asUrl || saving) return;
    setSaving(true);
    try {
      await importChapter(
        work,
        { id: chapterId as string, number: Number(number) || undefined, title: title || `فصل ${number}`, pages: source.files.length, lang: 'en' },
        source.files.length,
      );
      setSaved(true);
    } catch {
      setSaved(false);
    } finally {
      setSaving(false);
    }
  }, [source, work, chapterId, number, title, saving, mtSlug, azSlug, rqSlug, mrSlug, asUrl]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg" data-testid="stream-reader">
      <div
        className={`flex items-center justify-between gap-2 border-b border-line/70 bg-surface/95 px-3 py-2 transition-all duration-300 ${chromeClass}`}
        data-testid="reader-topbar"
      >
        <Link to={`/manga/${workId}`} className="rounded-lg p-2 text-ink" data-testid="stream-back">
          <ArrowLeft size={18} />
        </Link>
        <div className="min-w-0 text-center">
          <p className="line-clamp-1 text-[12px] text-ink">
            {number ? `${t('work.chapterNumber')} ${number}` : title}
          </p>
          <p className="text-[11px] text-muted" data-testid="stream-page">
            {source ? `${t('reader.page')} ${Math.min(page + 1, source.files.length)} / ${source.files.length}` : t('work.loadingChapterPage')}
          </p>
        </div>
        <button
          type="button"
          data-testid="chapter-comments-toggle"
          onClick={() => setShowComments((open) => !open)}
          className="rounded-lg border border-line px-2 py-1.5 text-[11px] text-ink"
        >
          تعليقات
        </button>
        <button
          type="button"
          data-testid="report-chapter"
          title={t('reader.reportBroken')}
          onClick={() => {
            if (!work) return;
            void reportChapter({
              workId: work.id,
              workTitle: work.title,
              chapterId: chapterId ?? '',
              chapterLabel: number ? `${t('work.chapterNumber')} ${number}` : title,
              source: azSlug ? 'azora' : mtSlug ? 'mangatime' : asSlug ? '3asq' : 'mangadex',
            }).then(() => setReported(true)).catch(() => undefined);
          }}
          className="rounded-lg border border-line px-2 py-1.5 text-[11px] text-ink"
        >
          <Flag size={13} className={reported ? 'text-primaryLight' : undefined} />
        </button>
        <button
          type="button"
          onClick={() => void download()}
          disabled={!source || saving || saved}
          data-testid="stream-download"
          className="flex items-center gap-1 rounded-lg border border-line px-2 py-1.5 text-[11px] text-ink disabled:opacity-50"
        >
          <Download size={13} />
          {saved ? t('work.downloaded') : saving ? t('work.downloading') : t('work.downloadChapter')}
        </button>
      </div>

      <div
        className={`sticky top-0 z-20 -mx-3 flex items-center gap-2 border-y border-line bg-app/95 px-3 py-2 backdrop-blur transition-all duration-300 ${chromeClass}`}
        data-testid="chapter-nav"
      >
        {prevTarget ? (
          <Link
            to={prevTarget}
            data-testid="chapter-nav-prev"
            className="flex-1 rounded-xl border border-line px-3 py-2 text-center text-[12px] text-ink"
          >
            {t('reader.prevChapter')}
            {prevNumber ? ` ${prevNumber}` : ''}
          </Link>
        ) : (
          <span
            data-testid="chapter-nav-prev-disabled"
            title={t('reader.noPrevChapter')}
            className="flex-1 rounded-xl border border-line/40 px-3 py-2 text-center text-[12px] text-muted opacity-60"
          >
            {t('reader.prevChapter')}
          </span>
        )}
        {nextTarget ? (
          <Link
            to={nextTarget}
            data-testid="chapter-nav-next"
            className="flex-1 rounded-xl bg-primary px-3 py-2 text-center text-[12px] text-white"
          >
            {t('reader.nextChapter')}
            {nextNumber ? ` ${nextNumber}` : ''}
          </Link>
        ) : (
          <span
            data-testid="chapter-nav-next-disabled"
            title={t('reader.noNextChapter')}
            className="flex-1 rounded-xl border border-line/40 px-3 py-2 text-center text-[12px] text-muted opacity-60"
          >
            {t('reader.nextChapter')}
          </span>
        )}
      </div>

      <div
        ref={boxRef}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest('a,button')) return;
          setChromeHidden((hidden) => !hidden);
        }}
        className="flex-1 overflow-y-auto"
        onTouchStart={(event) => {
          touchStart.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          if (start === null) return;
          const delta = (event.changedTouches[0]?.clientX ?? start) - start;
          const atEnd = page >= urls.length - 1;
          if (delta < -70 && atEnd && nextChapter) navigate(nextChapter.href);
          if (delta > 70 && page === 0 && prevChapter) navigate(prevChapter.href);
        }}
        onScroll={(event) => {
          const box = event.currentTarget;
          const images = box.querySelectorAll('img');
          let current = 0;
          images.forEach((img, index) => {
            if (img.offsetTop <= box.scrollTop + box.clientHeight / 2) current = index;
          });
          if (current !== page) setPage(current);
        }}
      >
        {error ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center" data-testid="stream-error">
            <p className="text-sm text-danger">
              {isTextChapter ? t('work.textChapterTitle') : t('work.chapterFailed')}
            </p>
            <p className="text-[11px] leading-5 text-muted">
              {isTextChapter ? t('work.textChapterBody') : t('work.errNetwork')}
            </p>
            {isTextChapter ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link to={`/manga/${workId}`} className="rounded-xl bg-primary px-4 py-2 text-sm text-white">
                  {t('work.backToWork')}
                </Link>
                {/* A chapter with no real pages stays closed: the source page is
                    not offered as a substitute for reading it here. */}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                data-testid="stream-retry"
                className="rounded-xl bg-primary px-4 py-2 text-sm text-white"
              >
                {t('work.retry')}
              </button>
            )}
          </div>
        ) : !source ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted" data-testid="stream-loading">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
            {t('work.loadingChapterPage')}
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col">
            {slow ? (
              <div className="m-3 rounded-xl2 border border-line bg-surface p-4 text-center" data-testid="stream-slow">
                <p className="text-[12px] text-ink">{t('reader.slowTitle')}</p>
                <button
                  type="button"
                  onClick={() => {
                    setSlow(false);
                    setAttempt((n) => n + 1);
                  }}
                  className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-[12px] text-white"
                  data-testid="stream-slow-retry"
                >
                  {t('work.retry')}
                </button>
              </div>
            ) : null}
            {urls.map((url, index) => (
              <div
                key={`${url}-${reloadTick}`}
                className={skipped[index] ? 'hidden' : 'relative w-full bg-card'}
                style={
                  ratios[index]
                    ? { aspectRatio: String(ratios[index]) }
                    : { minHeight: 320 }
                }
                data-testid={`stream-frame-${index}`}
              >
                {failed[index] ? (
                  <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 p-6 text-center" data-testid={`stream-page-error-${index}`}>
                    <p className="text-[12px] text-danger">{t('reader.pageFailed')}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setFailed((prev) => ({ ...prev, [index]: false }));
                        setReloadTick((n) => n + 1);
                      }}
                      className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink"
                    >
                      {t('work.retry')}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="absolute inset-0 flex items-center justify-center" data-testid={`stream-page-loading-${index}`}>
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
                    </div>
                    <img
                      src={retried[index] ?? url}
                      alt={`${t('reader.page')} ${index + 1}`}
                      loading={index < 2 ? 'eager' : 'lazy'}
                      fetchPriority={index < 2 ? 'high' : 'auto'}
                      decoding="async"
                      data-testid={`stream-page-${index}`}
                      className="relative w-full bg-card"
                      onLoad={(event) => {
                        // The frame takes the picture's own shape, so the page does
                        // not jump while the rest of the chapter arrives.
                        const img = event.currentTarget;
                        if (img.naturalWidth && img.naturalHeight) {
                          const ratio = img.naturalWidth / img.naturalHeight;
                          setRatios((prev) => (prev[index] ? prev : { ...prev, [index]: ratio }));
                        }
                        // A banner from the source is not a page of the chapter.
                        if (img.naturalHeight && img.naturalHeight < 400 && urls.length > 3) {
                          setSkipped((prev) => ({ ...prev, [index]: true }));
                        }
                        firstSeen.current = true;
                        setSlow(false);
                        const now = performance.now();
                        if (timing.current.first == null) {
                          timing.current.first = Math.round(now - timing.current.start);
                        }
                        if (index === urls.length - 1) {
                          timing.current.last = Math.round(now - timing.current.start);
                        }
                        const record = {
                          pages: timing.current.pages,
                          first: timing.current.first,
                          last: timing.current.last,
                        };
                        (window as unknown as { __kiraTiming?: ChapterTiming }).__kiraTiming = record;
                      }}
                      onError={() => {
                        // A source that limits bursts drops some of the pictures it
                        // was happy to serve a moment ago. One delayed retry of the
                        // same address recovers most of them; the proxy is the last
                        // resort, and only the page that still fails is marked broken.
                        const tries = attempts[index] ?? 0;
                        if (tries < 1 && urls[index]) {
                          setAttempts((prev) => ({ ...prev, [index]: tries + 1 }));
                          const retryUrl = retried[index] ?? url;
                          window.setTimeout(() => {
                            setRetried((prev) => ({ ...prev, [index]: `${retryUrl}${retryUrl.includes('?') ? '&' : '?'}retry=${Date.now()}` }));
                          }, 900);
                          return;
                        }
                        const fallback = tries < 2 && urls[index] ? pageUrlFallback(urls[index]) : null;
                        if (fallback) {
                          setAttempts((prev) => ({ ...prev, [index]: tries + 1 }));
                          setRetried((prev) => ({ ...prev, [index]: fallback }));
                          return;
                        }
                        // Last resort: the server fetches the picture for us. A
                        // source that refuses the browser still answers a server
                        // that asks with the chapter page as the referrer.
                        if (tries < 3 && urls[index]) {
                          setAttempts((prev) => ({ ...prev, [index]: tries + 1 }));
                          setRetried((prev) => ({ ...prev, [index]: imageThroughServer(urls[index], sourcePage ?? undefined) }));
                          return;
                        }
                        setFailed((prev) => ({ ...prev, [index]: true }));
                      }}
                    />
                  </>
                )}
              </div>
            ))}
            <div className="mt-4 space-y-3 rounded-2xl border border-line/70 bg-surface p-4" data-testid="chapter-end">
              <p className="text-center text-sm text-ink">{t('reader.endTitle')}</p>
              <p className="text-center text-[11px] text-muted" data-testid="chapter-end-current">
                {number ? `${t('work.chapterNumber')} ${number}` : title}
              </p>
              <div className="flex items-stretch gap-2">
                {prevChapter ? (
                  <Link
                    to={prevChapter.href}
                    data-testid="chapter-prev"
                    className="flex-1 rounded-xl border border-line px-3 py-2 text-center text-[12px] text-ink"
                  >
                    {t('reader.prevChapter')}
                  </Link>
                ) : (
                  <span
                    data-testid="chapter-prev-disabled"
                    className="flex-1 rounded-xl border border-line/40 px-3 py-2 text-center text-[12px] text-muted opacity-60"
                  >
                    {t('reader.prevChapter')}
                  </span>
                )}
                {nextChapter ? (
                  <Link
                    to={nextChapter.href}
                    data-testid="chapter-next"
                    className="flex-1 rounded-xl bg-primary px-3 py-2 text-center text-[12px] text-white"
                  >
                    {t('reader.nextChapter')}
                  </Link>
                ) : (
                  <span
                    data-testid="chapter-next-disabled"
                    className="flex-1 rounded-xl border border-line/40 px-3 py-2 text-center text-[12px] text-muted opacity-60"
                  >
                    {t('reader.noNextChapter')}
                  </span>
                )}
              </div>
              {nextChapter?.label ? (
                <p className="text-center text-[11px] text-muted" data-testid="chapter-next-label">
                  {t('reader.nextUp')}: {nextChapter.label}
                </p>
              ) : null}
              <Link
                to={`/manga/${workId}`}
                data-testid="chapter-back-to-list"
                className="block rounded-xl border border-line px-3 py-2 text-center text-[12px] text-ink"
              >
                {t('reader.backToChapterList')}
              </Link>
            </div>
          </div>
        )}
      </div>
      {showComments ? (
        <div className="absolute inset-x-0 bottom-0 z-30 max-h-[60%] overflow-y-auto border-t border-line bg-bg/98 p-3">
          <CommentsSection workId={workId ?? ''} chapterId={chapterId ?? null} />
        </div>
      ) : null}

    </div>
  );
}
