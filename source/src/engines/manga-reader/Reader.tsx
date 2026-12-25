import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  LayoutGrid,
  List,
  ScanLine,
  Settings2,
} from 'lucide-react';
import { db } from '../../database/db';
import { useI18n } from '../../app/i18n';
import { useAppSettings } from '../../app/providers/AppProviders';
import { useChapters, useWork } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Field';
import { PanelEditor } from './PanelEditor';
import { VerticalMode } from './modes/VerticalMode';
import { PagedModes } from './modes/PagedModes';
import { ZoomPanMode } from './modes/ZoomPanMode';
import { DualSequentialMode, type ReaderCell } from './modes/DualSequentialMode';
import { dualNext, dualPrev, dualCanNext, dualCanPrev, type DualState } from './dualSequence';
import { READER_MODES, type Page, type PanelRect, type ReaderMode } from '../../types';
import { cn } from '../../utils/cn';

const bgClass = (bg: string) =>
  bg === 'paper' ? 'bg-[#E9E6DE]' : bg === 'dark' ? 'bg-surface' : 'bg-black';

function dualFromIndex(total: number, index: number): DualState {
  return {
    a: Math.min(index, Math.max(0, total - 1)),
    b: Math.min(index + 1, Math.max(0, total - 1)),
    active: 'A',
    next: Math.min(total, index + 2),
    total,
  };
}

export default function Reader() {
  const progressRef = useRef<{ workId: string; chapterId: string; pageIndex: number; mode?: ReaderMode } | null>(null);
  const { workId, chapterId } = useParams();
  const navigate = useNavigate();
  const { t, dir } = useI18n();
  const { readerSettings, updateReaderSettings } = useAppSettings();
  const work = useWork(workId);
  const chapters = useChapters(workId) ?? [];

  const pages = useLiveQuery(async () => {
    if (!chapterId) return [];
    const rows = await db.pages.where('chapterId').equals(chapterId).toArray();
    return rows.sort((a, b) => a.index - b.index);
  }, [chapterId]);

  // A reload can land before the last debounced save finishes, so flush the
  // position when the page is hidden or about to unload.
  useEffect(() => {
    if (!workId) return;
    const flush = () => {
      const row = progressRef.current;
      if (row) void db.reading_progress.put({ ...row, updatedAt: Date.now() });
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [workId]);

  const chapter = chapters.find((c) => c.id === chapterId);
  const chapterPos = chapters.findIndex((c) => c.id === chapterId);
  const prevChapter = chapterPos > 0 ? chapters[chapterPos - 1] : undefined;
  const nextChapter = chapterPos >= 0 && chapterPos < chapters.length - 1 ? chapters[chapterPos + 1] : undefined;

  const [mode, setMode] = useState<ReaderMode>(readerSettings.mode);
  const [index, setIndex] = useState(0);
  const [dual, setDual] = useState<DualState>({ a: 0, b: 0, active: 'A', next: 0, total: 0 });
  const [restored, setRestored] = useState(false);
  const [barVisible, setBarVisible] = useState(!readerSettings.hideToolbar);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chapterListOpen, setChapterListOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState('');
  const [panelOverrides, setPanelOverrides] = useState<Record<string, PanelRect[] | undefined>>({});

  const pageList: Page[] = useMemo(
    () => (pages ?? []).map((p) => (p.id in panelOverrides ? { ...p, panels: panelOverrides[p.id] } : p)),
    [pages, panelOverrides],
  );

  useEffect(() => {
    if (restored || !chapter || pages === undefined) return;
    setRestored(true);
    let alive = true;
    (async () => {
      const progress = workId ? await db.reading_progress.get(workId) : undefined;
      if (!alive) return;
      const sameChapter = progress?.chapterId === chapter.id;
      const startIndex = sameChapter ? Math.min(progress!.pageIndex, Math.max(0, pages.length - 1)) : 0;
      const startMode = sameChapter && progress?.mode ? progress.mode : readerSettings.mode;
      setMode(startMode);
      setIndex(startIndex);
      setBarVisible(!readerSettings.hideToolbar);
      if (workId) {
        const row = await db.works.get(workId);
        if (row && (row.libraryStatus === 'plan_to_read' || row.libraryStatus === 'none')) {
          await db.works.update(workId, { libraryStatus: 'reading' });
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [restored, chapter, pages, workId, readerSettings.mode, readerSettings.hideToolbar]);

  const cells: ReaderCell[] = useMemo(() => {
    if (mode !== 'dual-sequential' || !readerSettings.dualUsePanels) {
      return pageList.map((_, i) => ({ pageIndex: i }));
    }
    const out: ReaderCell[] = [];
    pageList.forEach((page, i) => {
      if (page.panels && page.panels.length >= 2) {
        page.panels
          .slice()
          .sort((a, b) => a.order - b.order)
          .forEach((panel) => out.push({ pageIndex: i, panel }));
      } else {
        out.push({ pageIndex: i });
      }
    });
    return out;
  }, [pageList, mode, readerSettings.dualUsePanels]);

  useEffect(() => {
    if (mode === 'dual-sequential') setDual(dualFromIndex(cells.length, index));
  }, [mode, readerSettings.dualUsePanels, cells.length]);

  const currentPage = mode === 'dual-sequential' ? Math.max(dual.a, dual.b) : index;
  const totalPages = pageList.length;

  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(totalPages - 1, next));
      setIndex(clamped);
      if (mode === 'dual-sequential') setDual(dualFromIndex(cells.length, clamped));
      if (mode === 'vertical') {
        document
          .querySelector<HTMLElement>(`[data-testid="mode-vertical"] [data-index="${clamped}"]`)
          ?.scrollIntoView({ block: 'start' });
      }
    },
    [mode, cells.length, totalPages],
  );

  const step = useCallback(
    (direction: 1 | -1) => {
      if (mode === 'dual-sequential') {
        setDual((state) => (direction === 1 ? dualNext(state) : dualPrev(state)));
        return;
      }
      const stride = mode === 'double' ? 2 : 1;
      goTo(index + direction * stride);
    },
    [mode, index, goTo],
  );

  const atEnd = mode === 'dual-sequential' ? !dualCanNext(dual) : index >= totalPages - 1;
  const atStart = mode === 'dual-sequential' ? !dualCanPrev(dual) : index <= 0;

  useEffect(() => {
    if (!restored || !workId || !chapterId || !totalPages) return;
    const id = window.setTimeout(() => {
      void db.reading_progress.put({
        workId,
        chapterId,
        pageIndex: Math.min(currentPage, totalPages - 1),
        mode,
        updatedAt: Date.now(),
      });
    }, 350);
    return () => window.clearTimeout(id);
  }, [currentPage, mode, workId, chapterId, restored, totalPages]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'ArrowRight') step(dir === 'rtl' ? -1 : 1);
      else if (e.key === 'ArrowLeft') step(dir === 'rtl' ? 1 : -1);
      else if (e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') {
        if (mode !== 'vertical') {
          e.preventDefault();
          step(1);
        }
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        if (mode !== 'vertical') {
          e.preventDefault();
          step(-1);
        }
      } else if (e.key === 'h') setBarVisible((v) => !v);
      else if (e.key === 'Escape') navigate(`/manga/${workId}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, dir, mode, navigate, workId]);

  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [pull, setPull] = useState(0);

  const onPointerDown = (e: React.PointerEvent) => {
    pointer.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = pointer.current;
    pointer.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 60 && mode !== 'vertical' && mode !== 'zoom-pan') {
      const forward = dir === 'rtl' ? dx > 0 : dx < 0;
      step(forward ? 1 : -1);
    }
  };

  const changeMode = (next: ReaderMode) => {
    setMode(next);
    updateReaderSettings({ mode: next });
  };

  const currentPageObj = pageList[Math.min(currentPage, Math.max(0, totalPages - 1))];

  if (!chapter || pages === undefined) {
    return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">{t('common.loading')}</div>;
  }

  if (!totalPages) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-bg text-center">
        <p className="text-sm text-muted">{t('work.noChapters')}</p>
        <Button variant="secondary" onClick={() => navigate(`/manga/${workId}`)}>
          {t('common.back')}
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('fixed inset-0 flex flex-col', bgClass(readerSettings.background))} data-testid="reader" dir={dir}>
      {!barVisible ? (
        <div
          className="absolute inset-x-0 top-0 z-40 h-6"
          onPointerDown={(e) => {
            const startY = e.clientY;
            const move = (ev: PointerEvent) => {
              const dy = ev.clientY - startY;
              setPull(Math.max(0, dy));
              if (dy > 36) setBarVisible(true);
            };
            const up = () => {
              setPull(0);
              window.removeEventListener('pointermove', move);
              window.removeEventListener('pointerup', up);
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
          }}
          aria-hidden="true"
        />
      ) : null}

      <header
        className={cn(
          'z-30 flex items-center gap-2 border-b border-line/70 bg-bg/90 px-2 py-1.5 backdrop-blur transition-transform duration-200',
          barVisible ? 'translate-y-0' : '-translate-y-full',
        )}
        data-testid="reader-bar"
      >
        <button
          type="button"
          aria-label={t('common.back')}
          onClick={() => navigate(`/manga/${workId}`)}
          className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink"
        >
          <ArrowLeft size={18} className="rtl:rotate-180" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-ink">{work?.title}</div>
          <div className="truncate text-[11px] text-muted">
            {chapter.title} · {t('reader.page')} {Math.min(currentPage + 1, totalPages)} {t('reader.of')} {totalPages}
          </div>
        </div>

        <Select
          value={mode}
          onChange={(e) => changeMode(e.target.value as ReaderMode)}
          className="h-8 w-auto min-w-[130px] text-[11px]"
          aria-label={t('reader.mode.single')}
          data-testid="reader-mode-select"
        >
          {READER_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`reader.mode.${m}`)}
            </option>
          ))}
        </Select>

        <button
          type="button"
          aria-label={t('reader.editPanels')}
          onClick={() => setEditorOpen(true)}
          className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink"
          data-testid="reader-panels"
        >
          <ScanLine size={17} />
        </button>
        <button
          type="button"
          aria-label={t('reader.chapters')}
          onClick={() => setChapterListOpen((v) => !v)}
          className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink"
        >
          <List size={17} />
        </button>
        <button
          type="button"
          aria-label={t('reader.settings')}
          onClick={() => setSheetOpen((v) => !v)}
          className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink"
          data-testid="reader-settings"
        >
          <Settings2 size={17} />
        </button>
        <button
          type="button"
          aria-label={t('reader.hideToolbar')}
          onClick={() => setBarVisible(false)}
          className="rounded-lg p-2 text-muted hover:bg-card hover:text-ink"
          data-testid="reader-hide-bar"
        >
          <EyeOff size={17} />
        </button>
      </header>

      {!barVisible ? (
        <button
          type="button"
          onClick={() => setBarVisible(true)}
          aria-label={t('reader.showToolbar')}
          className="absolute end-3 top-3 z-20 rounded-full border border-line bg-bg/70 p-2 text-muted backdrop-blur"
          data-testid="reader-show-bar"
        >
          <Eye size={16} />
        </button>
      ) : null}

      <div
        className="relative min-h-0 flex-1"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        style={{ transform: pull ? `translateY(${Math.min(pull, 40)}px)` : undefined }}
      >
        {mode === 'vertical' ? (
          <VerticalMode pages={pageList} gap={readerSettings.gap} initialIndex={index} onActiveIndex={setIndex} />
        ) : mode === 'dual-sequential' ? (
          <DualSequentialMode
            pages={pageList}
            cells={cells}
            a={dual.a}
            b={dual.b}
            rightFirst={readerSettings.dualRightFirst}
            active={dual.active}
          />
        ) : mode === 'zoom-pan' ? (
          currentPageObj ? <ZoomPanMode page={currentPageObj} initialZoom={readerSettings.zoomLevel} /> : null
        ) : (
          <PagedModes pages={pageList} index={index} mode={mode} scale={readerSettings.fitScale} />
        )}

        {mode !== 'vertical' && mode !== 'zoom-pan' ? (
          <>
            <button
              type="button"
              aria-label={t('common.previous')}
              onClick={() => step(-1)}
              className="absolute inset-y-0 start-0 w-[12%] opacity-0 hover:opacity-100 focus-visible:opacity-100"
            >
              <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-bg/70 text-muted">
                <ChevronRight size={20} className="rtl:block ltr:hidden" />
                <ChevronLeft size={20} className="rtl:hidden ltr:block" />
              </span>
            </button>
            <button
              type="button"
              aria-label={t('common.next')}
              onClick={() => step(1)}
              className="absolute inset-y-0 end-0 w-[12%] opacity-0 hover:opacity-100 focus-visible:opacity-100"
            >
              <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-bg/70 text-muted">
                <ChevronLeft size={20} className="rtl:block ltr:hidden" />
                <ChevronRight size={20} className="rtl:hidden ltr:block" />
              </span>
            </button>
          </>
        ) : null}

        {atEnd ? (
          <div className="absolute inset-x-0 bottom-4 flex justify-center">
            <div className="flex items-center gap-2 rounded-xl border border-line bg-bg/90 px-3 py-2 text-[11px] text-muted backdrop-blur">
              <span>{t('reader.endOfChapter')}</span>
              {nextChapter ? (
                <Button size="sm" variant="primary" onClick={() => navigate(`/manga/${workId}/read/${nextChapter.id}`)}>
                  {t('reader.nextChapter')}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => navigate(`/manga/${workId}`)}>
                {t('common.back')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <footer
        className={cn(
          'z-30 flex items-center justify-between gap-2 border-t border-line/70 bg-bg/90 px-2 py-1.5 backdrop-blur transition-transform duration-200',
          barVisible ? 'translate-y-0' : 'translate-y-full',
        )}
        data-testid="reader-footer"
      >
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={!prevChapter}
            onClick={() => prevChapter && navigate(`/manga/${workId}/read/${prevChapter.id}`)}
          >
            {t('reader.prevChapter')}
          </Button>
          <Button size="sm" variant="ghost" disabled={atStart} onClick={() => step(-1)} data-testid="reader-prev">
            {t('common.previous')}
          </Button>
        </div>

        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(jumpValue);
            if (Number.isFinite(n) && n > 0) goTo(n - 1);
            setJumpValue('');
          }}
        >
          <input
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value)}
            inputMode="numeric"
            placeholder={t('reader.jumpTo')}
            aria-label={t('reader.jumpTo')}
            className="h-8 w-24 rounded-lg border border-line bg-bg px-2 text-center text-[11px] text-ink"
          />
          <Button size="sm" variant="secondary" type="submit">
            {t('reader.go')}
          </Button>
        </form>

        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" disabled={atEnd} onClick={() => step(1)} data-testid="reader-next">
            {t('common.next')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!nextChapter}
            onClick={() => nextChapter && navigate(`/manga/${workId}/read/${nextChapter.id}`)}
          >
            {t('reader.nextChapter')}
          </Button>
        </div>
      </footer>

      {chapterListOpen ? (
        <div className="absolute inset-y-0 end-0 z-40 w-72 overflow-y-auto border-s border-line bg-surface p-3 thin-scroll">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[13px] font-semibold text-ink">{t('reader.chapters')}</h2>
            <button type="button" onClick={() => setChapterListOpen(false)} className="text-muted hover:text-ink">
              <ChevronRight size={16} className="rtl:rotate-180" />
            </button>
          </div>
          <ul className="space-y-1">
            {chapters.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/manga/${workId}/read/${c.id}`}
                  className={cn(
                    'block rounded-lg px-2 py-1.5 text-[12px]',
                    c.id === chapterId ? 'bg-primary/15 text-primaryLight' : 'text-muted hover:bg-card hover:text-ink',
                  )}
                >
                  {c.title}
                  <span className="ms-2 text-[10px] text-muted/70">{c.pageCount}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {sheetOpen ? (
        <div className="absolute bottom-12 end-2 z-40 w-72 space-y-3 rounded-xl border border-line bg-surface p-3 shadow-soft">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold text-ink">{t('reader.settings')}</h2>
            <button type="button" onClick={() => setSheetOpen(false)} className="text-muted hover:text-ink">
              <LayoutGrid size={15} />
            </button>
          </div>
          <label className="block space-y-1 text-[11px] text-muted">
            <span>{t('reader.mode.single')}</span>
            <Select value={mode} onChange={(e) => changeMode(e.target.value as ReaderMode)} className="h-9 text-xs">
              {READER_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`reader.mode.${m}`)}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1 text-[11px] text-muted">
            <span>{t('settings.gap')}</span>
            <input
              type="range"
              min={0}
              max={32}
              value={readerSettings.gap}
              onChange={(e) => updateReaderSettings({ gap: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span>{t('reader.usePanels')}</span>
            <input
              type="checkbox"
              checked={readerSettings.dualUsePanels}
              onChange={(e) => updateReaderSettings({ dualUsePanels: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span>{t('reader.rightFirst')}</span>
            <input
              type="checkbox"
              checked={readerSettings.dualRightFirst}
              onChange={(e) => updateReaderSettings({ dualRightFirst: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span>{t('reader.hideToolbar')}</span>
            <input
              type="checkbox"
              checked={readerSettings.hideToolbar}
              onChange={(e) => {
                updateReaderSettings({ hideToolbar: e.target.checked });
                if (e.target.checked) setBarVisible(false);
              }}
            />
          </label>
        </div>
      ) : null}

      {currentPageObj ? (
        <PanelEditor
          page={currentPageObj}
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          onSaved={(panels) => setPanelOverrides((prev) => ({ ...prev, [currentPageObj.id]: panels }))}
        />
      ) : null}
    </div>
  );
}
