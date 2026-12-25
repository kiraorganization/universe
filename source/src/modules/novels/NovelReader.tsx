import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, List, Moon, Sun } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { getSetting, setSetting } from '../../database/db';
import { arabicName, loadAllSections, type SectionWork } from '../../services/library/sections';
import { recordView } from '../../services/api/views';

/**
 * A novel chapter, read as text.
 *
 * The text lives with the site (published as one file per chapter), so a chapter
 * opens without asking any outside server and without waiting on a translation
 * service. The layout is built for long Arabic reading: a big readable line, a
 * measure that stays short enough for the eye to find the next line, and
 * paragraphs with real space between them.
 *
 * Nothing here invents text. A chapter that has no file says so plainly instead
 * of showing a blank page or a chapter number that reads as if it were there.
 */
interface NovelIndex {
  work: string;
  title?: string;
  title_original?: string;
  source?: string;
  source_url?: string;
  chapters: Array<{ n: number; title?: string; paras?: number; chars?: number }>;
}

interface NovelChapter {
  n: number;
  title?: string;
  paras: string[];
}

const base = () => (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
const indexCache = new Map<string, NovelIndex>();
const chapterCache = new Map<string, NovelChapter>();

async function loadIndex(workId: string): Promise<NovelIndex> {
  const hit = indexCache.get(workId);
  if (hit) return hit;
  // Not force-cache: a cached 404 from before the text was published would keep
  // the reader saying the file is missing long after it is there.
  const res = await fetch(`${base()}/novels/${workId}/index.json`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error('no-index');
  const data = (await res.json()) as NovelIndex;
  indexCache.set(workId, data);
  return data;
}

async function loadChapter(workId: string, n: number): Promise<NovelChapter> {
  const key = `${workId}:${n}`;
  const hit = chapterCache.get(key);
  if (hit) return hit;
  const res = await fetch(`${base()}/novels/${workId}/${n}.json`, {
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error('not-loaded');
  const data = (await res.json()) as NovelChapter;
  if (!Array.isArray(data.paras) || !data.paras.length) throw new Error('not-loaded');
  chapterCache.set(key, data);
  return data;
}

const FONT_MIN = 17;
const FONT_MAX = 30;
const FONT_STEP = 2;

export function NovelReader() {
  const { workId, chapterId } = useParams();
  const { t } = useI18n();
  const [index, setIndex] = useState<NovelIndex | null>(null);
  const [chapter, setChapter] = useState<NovelChapter | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'not-loaded' | 'error'>('loading');
  const [work, setWork] = useState<SectionWork | null>(null);
  const [font, setFont] = useState(21);
  const [night, setNight] = useState(true);
  const [listOpen, setListOpen] = useState(false);
  const articleRef = useRef<HTMLElement | null>(null);
  const restored = useRef(false);
  const number = Number(chapterId) || 0;

  // The reader's own settings belong to the person, not to the chapter: the size
  // and the light they chose stay for the next chapter and the next session.
  useEffect(() => {
    getSetting<number>('novel.font', 21)
      .then((value) => typeof value === 'number' && value >= FONT_MIN && value <= FONT_MAX && setFont(value))
      .catch(() => undefined);
    getSetting<boolean>('novel.night', true)
      .then((value) => typeof value === 'boolean' && setNight(value))
      .catch(() => undefined);
  }, []);

  // Which section the work sits in, for the way back and for its Arabic name.
  useEffect(() => {
    if (!workId) return;
    let alive = true;
    loadAllSections()
      .then((rows) => {
        if (!alive) return;
        setWork(rows.find((row) => row.id === workId) ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [workId]);

  useEffect(() => {
    if (!workId || !number) {
      setState('error');
      return;
    }
    let alive = true;
    setState('loading');
    setChapter(null);
    loadIndex(workId)
      .then((data) => {
        if (!alive) return;
        setIndex(data);
        return loadChapter(workId, number);
      })
      .then((data) => {
        if (!alive || !data) return;
        setChapter(data);
        setState('ready');
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setState(err instanceof Error && err.message === 'not-loaded' ? 'not-loaded' : 'error');
      });
    return () => {
      alive = false;
    };
  }, [workId, number]);

  // One view per chapter opened, not per scroll.
  useEffect(() => {
    if (!workId || !number || state !== 'ready') return;
    recordView(workId, String(number)).catch(() => undefined);
  }, [workId, number, state]);

  // Where the person stopped. Kept per chapter so going back to a chapter returns
  // to the same line, and a finished chapter does not reopen at its end.
  const posKey = workId ? `novel:pos:${workId}` : '';
  const savePosition = useCallback(() => {
    if (!posKey || !number || !articleRef.current) return;
    const el = articleRef.current;
    const total = el.scrollHeight - window.innerHeight;
    const ratio = total > 0 ? Math.min(1, Math.max(0, window.scrollY / total)) : 0;
    try {
      localStorage.setItem(posKey, JSON.stringify({ n: number, ratio }));
    } catch {
      /* private mode: the position simply is not remembered */
    }
  }, [posKey, number]);

  useEffect(() => {
    if (state !== 'ready') return;
    restored.current = false;
    const timer = window.setTimeout(() => {
      if (!posKey) return;
      try {
        const saved = JSON.parse(localStorage.getItem(posKey) || 'null') as { n: number; ratio: number } | null;
        if (saved && saved.n === number && saved.ratio > 0.01) {
          const el = articleRef.current;
          const total = el ? el.scrollHeight - window.innerHeight : 0;
          if (total > 0) window.scrollTo({ top: total * saved.ratio, behavior: 'auto' });
        } else {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      } catch {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      restored.current = true;
    }, 120);
    return () => window.clearTimeout(timer);
  }, [state, number, posKey]);

  useEffect(() => {
    let timer = 0;
    const onScroll = () => {
      if (!restored.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(savePosition, 400);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
    };
  }, [savePosition]);

  useEffect(() => {
    const onLeave = () => savePosition();
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, [savePosition]);

  // The text's own script decides its direction: an English book in an Arabic
  // interface reads left to right, and the page says so instead of surprising
  // anyone with English set as if it were Arabic.
  const sample = (chapter?.paras ?? []).slice(0, 3).join(' ');
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length;
  const arabic = (sample.match(/[\u0600-\u06FF]/g) ?? []).length;
  const textDir: 'rtl' | 'ltr' = latin > arabic * 2 ? 'ltr' : 'rtl';

  const chapters = useMemo(() => (index?.chapters ?? []).slice().sort((a, b) => a.n - b.n), [index]);
  const position = chapters.findIndex((row) => row.n === number);
  const prev = position > 0 ? chapters[position - 1] : null;
  const next = position >= 0 && position < chapters.length - 1 ? chapters[position + 1] : null;
  const title = (work && arabicName(work)) || index?.title || work?.title_english || '';

  const changeFont = (delta: number) => {
    const value = Math.min(FONT_MAX, Math.max(FONT_MIN, font + delta));
    setFont(value);
    setSetting('novel.font', value).catch(() => undefined);
  };
  const toggleNight = () => {
    const value = !night;
    setNight(value);
    setSetting('novel.night', value).catch(() => undefined);
  };

  const shell = night ? 'bg-[#0b0b12] text-[#e9e9f0]' : 'bg-[#f5efe2] text-[#241f18]';
  const soft = night ? 'text-[#a1a1aa]' : 'text-[#6b6152]';
  const bar = night ? 'border-[#242433] bg-[#0f0f18]/95' : 'border-[#e2d8c6] bg-[#f8f3e8]/95';
  const chip = night ? 'border-[#2c2c3c] text-[#e9e9f0]' : 'border-[#d8ccb6] text-[#241f18]';

  return (
    <div className={`min-h-screen ${shell}`} data-testid="novel-reader" data-night={night ? '1' : '0'}>
      <header className={`sticky top-0 z-20 border-b ${bar} backdrop-blur`}>
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2">
          <Link
            to={work ? `/sections/${work.section}/${work.id}` : '/novels'}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] ${chip}`}
            data-testid="novel-back"
          >
            <ArrowRight size={13} className="rtl:rotate-180" />
            {t('novel.back')}
          </Link>
          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-[12px] font-semibold" data-testid="novel-work-title">{title}</p>
            <p className={`truncate text-[10px] ${soft}`}>
              {number ? `${t('work.chapterNumber')} ${number}` : ''}
              {chapter?.title ? ` — ${chapter.title.replace(/^الفصل\s*\d+\s*[–-]?\s*/, '')}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => changeFont(-FONT_STEP)}
              className={`h-8 w-8 rounded-lg border text-[11px] ${chip}`}
              aria-label={t('novel.smaller')}
              data-testid="novel-font-down"
            >
              أ-
            </button>
            <button
              type="button"
              onClick={() => changeFont(FONT_STEP)}
              className={`h-8 w-8 rounded-lg border text-[13px] ${chip}`}
              aria-label={t('novel.bigger')}
              data-testid="novel-font-up"
            >
              أ+
            </button>
            <button
              type="button"
              onClick={toggleNight}
              className={`h-8 w-8 rounded-lg border ${chip}`}
              aria-label={night ? t('novel.day') : t('novel.night')}
              data-testid="novel-theme"
            >
              {night ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              type="button"
              onClick={() => setListOpen((open) => !open)}
              className={`h-8 w-8 rounded-lg border ${chip}`}
              aria-label={t('novel.chapters')}
              data-testid="novel-list-toggle"
            >
              <List size={14} />
            </button>
          </div>
        </div>
        {listOpen ? (
          <div className={`border-t ${bar}`} data-testid="novel-chapter-list">
            <div className="mx-auto max-h-64 max-w-3xl overflow-y-auto px-3 py-2">
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {chapters.map((row) => (
                  <Link
                    key={row.n}
                    to={`/novels/${workId}/read/${row.n}`}
                    onClick={() => setListOpen(false)}
                    className={
                      row.n === number
                        ? 'rounded-lg border border-primary px-1 py-1 text-center text-[11px] text-primaryLight'
                        : `rounded-lg border px-1 py-1 text-center text-[11px] ${chip}`
                    }
                  >
                    {row.n}
                  </Link>
                ))}
              </div>
              <p className={`mt-2 text-[10px] ${soft}`}>
                {t('novel.loadedCount').replace('{n}', String(chapters.length))}
              </p>
            </div>
          </div>
        ) : null}
      </header>

      <main ref={articleRef} className="mx-auto max-w-3xl px-4 pb-28 pt-5" dir={textDir}>
        {state === 'loading' ? (
          <p className={`py-10 text-center text-[13px] ${soft}`} data-testid="novel-loading">{t('common.loading')}</p>
        ) : state === 'not-loaded' ? (
          <div className="py-12 text-center" data-testid="novel-not-loaded">
            <p className="text-[15px] font-semibold">{t('novel.notLoadedTitle')}</p>
            <p className={`mt-2 text-[12px] leading-6 ${soft}`}>{t('novel.notLoadedBody')}</p>
            <Link
              to={`/novels/${workId}/read/1`}
              className="mt-4 inline-flex items-center gap-1 rounded-lg border border-primary px-3 py-1.5 text-[12px] text-primaryLight"
            >
              {t('novel.startFirst')}
            </Link>
          </div>
        ) : state === 'error' ? (
          <div className="py-12 text-center" data-testid="novel-error">
            <p className="text-[15px] font-semibold">{t('novel.errorTitle')}</p>
            <p className={`mt-2 text-[12px] leading-6 ${soft}`}>{t('novel.errorBody')}</p>
          </div>
        ) : (
          <article data-testid="novel-text">
            {chapter?.title ? (
              <h1 className="mb-1 text-center text-[17px] font-semibold leading-8">{chapter.title}</h1>
            ) : null}
            {textDir === 'ltr' ? (
              <p className={`mb-5 text-center text-[11px] ${soft}`} data-testid="novel-language-note">
                {t('novel.englishText')}
              </p>
            ) : null}
            <div
              className="font-arabic"
              style={{ fontSize: `${font}px`, lineHeight: 2.05 }}
              data-testid="novel-paragraphs"
            >
              {(chapter?.paras ?? []).map((para, i) => (
                <p key={i} className="mb-5" style={{ textAlign: 'justify' }}>
                  {para}
                </p>
              ))}
            </div>
          </article>
        )}
      </main>

      <footer className={`fixed inset-x-0 bottom-0 z-20 border-t ${bar} backdrop-blur`}>
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-3 py-2">
          {prev ? (
            <Link
              to={`/novels/${workId}/read/${prev.n}`}
              className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-[12px] ${chip}`}
              data-testid="novel-prev"
            >
              <ChevronRight size={14} className="rtl:rotate-180" />
              {t('novel.prev')} {prev.n}
            </Link>
          ) : (
            <span className={`text-[11px] ${soft}`}>{t('novel.firstChapter')}</span>
          )}
          <span className={`text-[11px] ${soft}`} data-testid="novel-position">
            {number} / {chapters.length || '—'}
          </span>
          {next ? (
            <Link
              to={`/novels/${workId}/read/${next.n}`}
              className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-[12px] ${chip}`}
              data-testid="novel-next"
            >
              {t('novel.next')} {next.n}
              <ChevronLeft size={14} className="rtl:rotate-180" />
            </Link>
          ) : (
            <span className={`text-[11px] ${soft}`}>{t('novel.lastLoaded')}</span>
          )}
        </div>
      </footer>
    </div>
  );
}

export default NovelReader;
