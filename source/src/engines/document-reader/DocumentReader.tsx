import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as pdfjs from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Bookmark, ChevronLeft, ChevronRight, List, Minus, Plus, StickyNote, Trash2 } from 'lucide-react';
import { db, newId } from '../../database/db';
import { useI18n } from '../../app/i18n';
import { useAppSettings } from '../../app/providers/AppProviders';
import { useChapters, useWork } from '../../hooks/useLibrary';
import { useMediaUrl } from '../../services/storage/media';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Field';
import { cn } from '../../utils/cn';

type DocTheme = 'night' | 'day' | 'sepia';
type DocDir = 'auto' | 'rtl' | 'ltr';

interface DocSettings {
  fontSize: number;
  lineHeight: number;
  /** max reading width in px; 0 = full width */
  width: number;
  padding: number;
  theme: DocTheme;
  direction: DocDir;
}

const DEFAULT_SETTINGS: DocSettings = {
  fontSize: 19,
  lineHeight: 1.9,
  width: 680,
  padding: 20,
  theme: 'night',
  direction: 'auto',
};

const SETTINGS_KEY = 'document.reader';
const scrollKey = (chapterId: string) => `document.scroll.${chapterId}`;
const pdfPageKey = (chapterId: string) => `document.pdfpage.${chapterId}`;

const themeClass: Record<DocTheme, string> = {
  night: 'bg-bg text-ink',
  day: 'bg-[#FBFAF7] text-[#16161C]',
  sepia: 'bg-[#F2E8D5] text-[#2B2318]',
};

/** Which direction a chapter should read in, unless the reader forced one. */
export function detectDirection(text: string): 'rtl' | 'ltr' {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic >= latin ? 'rtl' : 'ltr';
}

export default function DocumentReader() {
  const { workId, chapterId } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const work = useWork(workId);
  const chapters = useChapters(workId) ?? [];

  const [settings, setSettings] = useState<DocSettings>(DEFAULT_SETTINGS);
  const [panel, setPanel] = useState<'none' | 'settings' | 'chapters' | 'notes'>('none');
  const [noteText, setNoteText] = useState('');
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfZoom, setPdfZoom] = useState(120);
  const pdfCanvas = useRef<HTMLCanvasElement | null>(null);
  const [pdfPages, setPdfPages] = useState(0);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const restoredFor = useRef<string>('');

  const chapterPos = chapters.findIndex((c) => c.id === chapterId);
  const chapter = chapterPos >= 0 ? chapters[chapterPos] : undefined;
  const prev = chapterPos > 0 ? chapters[chapterPos - 1] : undefined;
  const next = chapterPos >= 0 && chapterPos < chapters.length - 1 ? chapters[chapterPos + 1] : undefined;

  const page = useLiveQuery(async () => {
    if (!chapterId) return undefined;
    const rows = await db.pages.where('chapterId').equals(chapterId).toArray();
    return rows.sort((a, b) => a.index - b.index)[0];
  }, [chapterId]);
  const mediaUrl = useMediaUrl(page?.mediaId);


  const sourceName = page?.sourceName.toLowerCase() ?? '';
  const isPdf = sourceName.endsWith('.pdf');
  const isVideo = /\.(mp4|webm|m4v|mov)$/.test(sourceName);
  const html = useLiveQuery(async () => {
    if (!page || isPdf || isVideo) return '';
    const media = await db.media_files.get(page.mediaId);
    return media ? await media.blob.text() : '';
  }, [page?.id, isPdf, isVideo]);

  // The browser's own PDF viewer does not work inside a frame on Android and
  // shows a single page on iOS, which is why a PDF "opened" and then did
  // nothing. The pages are drawn here instead, with the same reader controls.
  useEffect(() => {
    if (!isPdf || !mediaUrl) return;
    let cancelled = false;
    let task: { destroy: () => void } | null = null;
    setPdfBusy(true);
    setPdfError(null);
    (async () => {
      try {
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
        const doc = await pdfjs.getDocument({ url: mediaUrl }).promise;
        if (cancelled) return;
        setPdfPages(doc.numPages);
        const target = Math.min(Math.max(1, pdfPage), doc.numPages);
        const pdfPageObject = await doc.getPage(target);
        if (cancelled) return;
        const viewport = pdfPageObject.getViewport({ scale: pdfZoom / 100 });
        const canvas = pdfCanvas.current;
        if (!canvas) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const context = canvas.getContext('2d');
        if (!context) return;
        context.scale(ratio, ratio);
        await pdfPageObject.render({ canvasContext: context, viewport }).promise;
        task = doc;
      } catch (err) {
        if (!cancelled) setPdfError(String(err));
      } finally {
        if (!cancelled) setPdfBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      task?.destroy();
    };
  }, [isPdf, mediaUrl, pdfPage, pdfZoom]);

  const bookmarks = useLiveQuery(async () => (workId ? db.bookmarks.where('workId').equals(workId).toArray() : []), [workId]);
  const notes = useLiveQuery(async () => (workId ? db.notes.where('workId').equals(workId).toArray() : []), [workId]);

  useEffect(() => {
    let alive = true;
    db.app_settings.get(SETTINGS_KEY).then((row) => {
      if (alive && row?.value) setSettings({ ...DEFAULT_SETTINGS, ...(row.value as Partial<DocSettings>) });
    });
    return () => {
      alive = false;
    };
  }, []);

  const saveSettings = useCallback((patch: Partial<DocSettings>) => {
    setSettings((current) => {
      const merged = { ...current, ...patch };
      void db.app_settings.put({ key: SETTINGS_KEY, value: merged });
      return merged;
    });
  }, []);

  const savePosition = useCallback(
    async (ratio: number) => {
      if (!workId || !chapterId || !chapter) return;
      await db.reading_progress.put({ workId, chapterId, pageIndex: chapter.index, updatedAt: Date.now() });
      await db.app_settings.put({ key: scrollKey(chapterId), value: { ratio } });
    },
    [workId, chapterId, chapter],
  );

  // Restore the saved spot once per chapter, then keep saving as the reader scrolls.
  useEffect(() => {
    if (!chapterId || isPdf || !html) return;
    if (restoredFor.current === chapterId) return;
    restoredFor.current = chapterId;
    db.app_settings.get(scrollKey(chapterId)).then((row) => {
      const ratio = (row?.value as { ratio?: number } | undefined)?.ratio ?? 0;
      const node = scrollRef.current;
      if (!node || !ratio) return;
      node.scrollTop = ratio * Math.max(0, node.scrollHeight - node.clientHeight);
    });
  }, [chapterId, isPdf, html]);

  useEffect(() => {
    if (!chapterId) return;
    void savePosition(0);
    db.app_settings.get(pdfPageKey(chapterId)).then((row) => {
      const saved = (row?.value as number) ?? 1;
      setPdfPage(saved > 0 ? saved : 1);
    });
  }, [chapterId, savePosition]);

  // A PDF has no scroll position, so its page number is the saved position.
  useEffect(() => {
    if (!isPdf || !chapterId) return;
    void db.reading_progress.put({ workId: workId ?? '', chapterId, pageIndex: pdfPage, updatedAt: Date.now() });
    void db.app_settings.put({ key: pdfPageKey(chapterId), value: pdfPage });
  }, [isPdf, chapterId, pdfPage, workId]);

  const onScroll = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const max = node.scrollHeight - node.clientHeight;
    void savePosition(max > 0 ? Math.min(1, node.scrollTop / max) : 0);
  }, [savePosition]);

  const direction = useMemo(() => {
    if (settings.direction !== 'auto') return settings.direction;
    const sample = (chapter?.title ?? '') + (html?.replace(/<[^>]+>/g, ' ').slice(0, 400) ?? '');
    return detectDirection(sample);
  }, [settings.direction, chapter?.title, html]);

  async function addBookmark() {
    if (!workId || !chapterId || !chapter) return;
    const node = scrollRef.current;
    const ratio = node && node.scrollHeight > node.clientHeight ? node.scrollTop / (node.scrollHeight - node.clientHeight) : 0;
    await db.bookmarks.put({
      id: newId('bm'),
      workId,
      chapterId,
      // For a PDF the bookmark is the page number; for text it is the scroll position per mille.
      pageIndex: isPdf ? pdfPage : Math.round(ratio * 1000),
      note: chapter.title,
      createdAt: Date.now(),
    });
  }

  async function addNote() {
    if (!workId || !noteText.trim()) return;
    await db.notes.put({ id: newId('note'), workId, chapterId, text: noteText.trim(), createdAt: Date.now() });
    setNoteText('');
  }

  if (!work) {
    return (
      <div className="p-6 text-sm text-muted">
        <Link to="/library" className="text-primaryLight">
          {t('common.back')}
        </Link>
      </div>
    );
  }

  return (
    <div className={cn('fixed inset-0 z-50 flex flex-col', themeClass[settings.theme])} data-testid="doc-reader">
      <header className="flex items-center gap-2 border-b border-line/60 px-3 py-2">
        <Button variant="ghost" size="sm" icon={<ArrowLeft size={16} />} onClick={() => navigate(`/manga/${work.id}`)} aria-label={t('common.back')} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold" data-testid="doc-chapter-title">
            {chapter?.title ?? work.title}
          </div>
          <div className="truncate text-[11px] opacity-70">{work.title}</div>
        </div>
        <Badge tone="neutral">{direction.toUpperCase()}</Badge>
        <Button variant="ghost" size="sm" icon={<List size={16} />} onClick={() => setPanel(panel === 'chapters' ? 'none' : 'chapters')} aria-label={t('doc.chapters')} data-testid="doc-chapters" />
        <Button variant="ghost" size="sm" icon={<Bookmark size={16} />} onClick={() => void addBookmark()} aria-label={t('doc.bookmark')} data-testid="doc-bookmark" />
        <Button variant="ghost" size="sm" icon={<StickyNote size={16} />} onClick={() => setPanel(panel === 'notes' ? 'none' : 'notes')} aria-label={t('doc.notes')} data-testid="doc-notes" />
        <Button variant="ghost" size="sm" icon={<Plus size={16} />} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')} aria-label={t('doc.settings')} data-testid="doc-settings" />
      </header>

      {panel === 'settings' ? (
        <div className="border-b border-line/60 px-3 py-2 text-[12px]" data-testid="doc-settings-panel">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1">
              {t('doc.fontSize')}
              <Button size="sm" variant="ghost" icon={<Minus size={13} />} onClick={() => saveSettings({ fontSize: Math.max(14, settings.fontSize - 1) })} data-testid="doc-font-dec" />
              <span className="w-6 text-center">{settings.fontSize}</span>
              <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => saveSettings({ fontSize: Math.min(30, settings.fontSize + 1) })} data-testid="doc-font-inc" />
            </span>
            <label className="flex items-center gap-1">
              {t('doc.lineHeight')}
              <input type="range" min={1.4} max={2.4} step={0.1} value={settings.lineHeight} onChange={(e) => saveSettings({ lineHeight: Number(e.target.value) })} />
            </label>
            <label className="flex items-center gap-1">
              {t('doc.width')}
              <input type="range" min={420} max={1000} step={20} value={settings.width} onChange={(e) => saveSettings({ width: Number(e.target.value) })} />
            </label>
            <label className="flex items-center gap-1">
              {t('doc.margins')}
              <input type="range" min={8} max={48} step={4} value={settings.padding} onChange={(e) => saveSettings({ padding: Number(e.target.value) })} />
            </label>
            <div className="flex gap-1">
              {(['night', 'day', 'sepia'] as DocTheme[]).map((value) => (
                <Button key={value} size="sm" variant={settings.theme === value ? 'primary' : 'secondary'} onClick={() => saveSettings({ theme: value })} data-testid={`doc-theme-${value}`}>
                  {t(`doc.theme.${value}`)}
                </Button>
              ))}
            </div>
            <div className="flex gap-1">
              {(['auto', 'rtl', 'ltr'] as DocDir[]).map((value) => (
                <Button key={value} size="sm" variant={settings.direction === value ? 'primary' : 'secondary'} onClick={() => saveSettings({ direction: value })} data-testid={`doc-dir-${value}`}>
                  {value === 'auto' ? t('doc.dir.auto') : value.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {panel === 'chapters' ? (
        <div className="max-h-64 overflow-y-auto border-b border-line/60 px-3 py-2" data-testid="doc-chapter-list">
          {chapters.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => navigate(`/read/doc/${work.id}/${row.id}`)}
              className={cn('block w-full truncate rounded px-2 py-1 text-start text-[12px] hover:bg-white/5', row.id === chapterId ? 'text-primaryLight' : 'opacity-80')}
            >
              {row.index + 1}. {row.title}
            </button>
          ))}
        </div>
      ) : null}

      {panel === 'notes' ? (
        <div className="border-b border-line/60 px-3 py-2" data-testid="doc-notes-panel">
          <div className="flex gap-2">
            <Input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder={t('doc.notePlaceholder')} className="h-9" data-testid="doc-note-input" />
            <Button size="sm" variant="primary" onClick={() => void addNote()} data-testid="doc-note-save">
              {t('common.save')}
            </Button>
          </div>
          <ul className="mt-2 space-y-1 text-[12px]">
            {(notes ?? []).map((row) => (
              <li key={row.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{row.text}</span>
                <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => void db.notes.delete(row.id)} aria-label={t('common.delete')} />
              </li>
            ))}
            {(bookmarks ?? []).map((row) => (
              <li key={row.id} className="flex items-center gap-2 opacity-80">
                <Bookmark size={12} />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-start hover:text-primaryLight"
                  onClick={() => {
                    if (row.chapterId !== chapterId) navigate(`/read/doc/${workId}/${row.chapterId}`);
                    if (isPdf) setPdfPage(row.pageIndex);
                  }}
                >
                  {chapters.find((c) => c.id === row.chapterId)?.title ?? row.chapterId} ·{' '}
                  {isPdf ? `${t('doc.page')} ${row.pageIndex}` : `${Math.round(row.pageIndex / 10)}%`}
                </button>
                <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => void db.bookmarks.delete(row.id)} aria-label={t('common.delete')} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {isPdf || isVideo ? (
        <div className="flex flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-line/60 px-3 py-2 text-[12px]">
            <Button size="sm" variant="secondary" onClick={() => setPdfPage((p) => Math.max(1, p - 1))} data-testid="pdf-prev">
              {t('doc.prevPage')}
            </Button>
            <span className="flex items-center gap-1">
              {t('doc.page')}
              <Input value={String(pdfPage)} onChange={(e) => setPdfPage(Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1))} className="h-8 w-16 text-center" />
            </span>
            <Button size="sm" variant="secondary" onClick={() => setPdfPage((p) => p + 1)} data-testid="pdf-next">
              {t('doc.nextPage')}
            </Button>
            <Button size="sm" variant="ghost" icon={<Minus size={13} />} onClick={() => setPdfZoom((z) => Math.max(50, z - 20))} />
            <span>{pdfZoom}%</span>
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => setPdfZoom((z) => Math.min(300, z + 20))} />
            <span className="opacity-70">{t('doc.pdfNote')}</span>
          </div>
          {isVideo && mediaUrl ? (
            <div className="flex-1 overflow-auto bg-black p-2" data-testid="video-frame">
              <video src={mediaUrl} controls playsInline className="mx-auto max-h-full w-full" data-testid="video-player" />
            </div>
          ) : pdfError ? (
            <div className="p-6 text-sm opacity-70" data-testid="pdf-error">
              {t('doc.pdfFailed')}
            </div>
          ) : mediaUrl ? (
            <div className="flex-1 overflow-auto bg-black/90 p-2" data-testid="pdf-frame">
              <canvas ref={pdfCanvas} className="mx-auto block" data-testid="pdf-canvas" />
              {pdfBusy ? <div className="p-2 text-center text-[11px] text-white/60">{t('doc.loading')}</div> : null}
              {pdfPages ? (
                <div className="p-2 text-center text-[11px] text-white/60" data-testid="pdf-count">
                  {pdfPage} / {pdfPages}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="p-6 text-sm opacity-70">{t('doc.loading')}</div>
          )}
        </div>
      ) : (
        <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto" data-testid="doc-scroll">
          <article
            dir={direction}
            className="mx-auto"
            style={{
              maxWidth: settings.width,
              padding: settings.padding,
              fontSize: settings.fontSize,
              lineHeight: settings.lineHeight,
            }}
            data-testid="doc-content"
            // The HTML is produced by our own sanitiser (scripts, styles, remote assets removed).
            dangerouslySetInnerHTML={{ __html: html ?? '' }}
          />
        </div>
      )}

      <footer className="flex items-center justify-between gap-2 border-t border-line/60 px-3 py-2">
        <Button size="sm" variant="secondary" icon={<ChevronRight size={14} />} disabled={!prev} onClick={() => prev && navigate(`/read/doc/${work.id}/${prev.id}`)} data-testid="doc-prev">
          {t('doc.prevChapter')}
        </Button>
        <span className="text-[11px] opacity-70">
          {chapterPos + 1} / {chapters.length}
        </span>
        <Button size="sm" variant="secondary" icon={<ChevronLeft size={14} />} disabled={!next} onClick={() => next && navigate(`/read/doc/${work.id}/${next.id}`)} data-testid="doc-next">
          {t('doc.nextChapter')}
        </Button>
      </footer>
    </div>
  );
}
