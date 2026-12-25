import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, FileImage, FileText, FileVideo, FolderOpen, ImagePlus, Loader2, Upload } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useAppSettings } from '../../app/providers/AppProviders';
import { useWorks } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Card, SectionCard } from '../../components/ui/Card';
import { Field, Input, Select } from '../../components/ui/Field';
import { Badge } from '../../components/ui/Badge';
import { useToast } from '../../components/ui/Toast';
import { db, newId } from '../../database/db';
import { importDocumentFile } from '../../services/import/documentImport';
import {
  analyzeImages,
  existingChecksumsForWork,
  importChapter,
  importDocument,
  importWorks,
  parseWorksCsv,
  parseWorksJson,
  type Analysis,
  type WorkSeed,
} from '../../services/import/importService';
import type { WorkType } from '../../types';

type Mode = 'images' | 'folder' | 'json' | 'csv' | 'pdf' | 'epub' | 'text' | 'video';

const accept: Record<Mode, string> = {
  images: 'image/png,image/jpeg,image/webp,image/gif,image/avif',
  folder: 'image/png,image/jpeg,image/webp,image/gif,image/avif',
  json: 'application/json,.json',
  csv: 'text/csv,.csv',
  pdf: 'application/pdf,.pdf',
  epub: 'application/epub+zip,.epub',
  video: 'video/mp4,video/webm,.mp4,.webm,.m4v,.mov',
  text: 'text/plain,.txt,text/markdown,.md,text/html,.html,.htm',
};

export function ImportCenter() {
  const { t } = useI18n();
  const { push } = useToast();
  const { readerSettings } = useAppSettings();
  const works = useWorks() ?? [];
  const [params] = useSearchParams();
  const presetWork = params.get('work');

  const [mode, setMode] = useState<Mode>('images');
  const [files, setFiles] = useState<File[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [seeds, setSeeds] = useState<WorkSeed[] | null>(null);
  const [target, setTarget] = useState<'existing' | 'new'>(presetWork ? 'existing' : 'new');
  const [workId, setWorkId] = useState(presetWork ?? '');
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<WorkType>('manga');
  const [newAuthor, setNewAuthor] = useState('');
  const [chapterTitle, setChapterTitle] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ workId: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const imageModes = mode === 'images' || mode === 'folder';
  const docMode = mode === 'pdf' || mode === 'epub' || mode === 'text' || mode === 'video';
  const dataMode = mode === 'json' || mode === 'csv';

  const stats = useMemo(() => {
    if (!analysis) return null;
    return {
      valid: analysis.valid.length,
      duplicates: analysis.duplicates.length,
      corrupt: analysis.corrupt.length,
      rejected: analysis.rejected.length,
      missing: analysis.missingNumbers.length,
    };
  }, [analysis]);

  function reset() {
    setFiles([]);
    setAnalysis(null);
    setSeeds(null);
    setResult(null);
    setError(null);
    setProgress(null);
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    const picked = Array.from(list);
    setFiles(picked);
    setResult(null);
    setError(null);

    if (imageModes) {
      setAnalyzing(true);
      setAnalysis(null);
      try {
        const existing = await existingChecksumsForWork(target === 'existing' && workId ? workId : undefined);
        const res = await analyzeImages(picked, { existingChecksums: existing });
        setAnalysis(res);
      } catch (err) {
        setError(String(err));
      } finally {
        setAnalyzing(false);
      }
    } else if (dataMode) {
      try {
        const text = await picked[0].text();
        const parsed = mode === 'json' ? parseWorksJson(text) : parseWorksCsv(text);
        setSeeds(parsed);
        if (!parsed.length) setError(t('import.needFiles'));
      } catch (err) {
        setError(String(err));
      }
    }
  }

  async function commit() {
    setError(null);
    try {
      if (imageModes) {
        if (!analysis || !analysis.valid.length) {
          setError(t('import.needFiles'));
          return;
        }
        let targetId = workId;
        if (target === 'new') {
          if (!newTitle.trim()) {
            setError(t('common.required'));
            return;
          }
          targetId = newId('work');
          const now = Date.now();
          await db.works.put({
            id: targetId,
            type: newType,
            title: newTitle.trim(),
            authorName: newAuthor.trim() || undefined,
            status: 'ongoing',
            categoryIds: [],
            libraryStatus: 'reading',
            createdAt: now,
            updatedAt: now,
          });
        }
        if (!targetId) {
          setError(t('import.needTarget'));
          return;
        }
        setProgress({ done: 0, total: analysis.valid.length });
        const res = await importChapter({
          workId: targetId,
          chapterTitle: chapterTitle.trim() || `الفصل ${new Date().toLocaleDateString('ar-EG')}`,
          analysis,
          autoDetectPanels: readerSettings.autoDetectPanels,
          onProgress: (done, total) => setProgress({ done, total }),
        });
        setProgress(null);
        setResult({ workId: targetId, text: t('import.imported', { n: res.imported }) });
        push(t('toast.imported'), 'success');
      } else if (dataMode && seeds) {
        const count = await importWorks(seeds);
        setResult({ workId: '', text: `${count}` });
        push(t('toast.imported'), 'success');
      } else if (docMode && files[0]) {
        const res = await importDocumentFile(files[0], {
          workId: target === 'existing' && workId ? workId : undefined,
          // A text/EPUB/PDF file decides its own type: novel, or book for PDF.
          type: newType === 'anime' ? 'anime' : undefined,
          title: target === 'new' ? newTitle.trim() || undefined : undefined,
        });
        setResult({
          workId: res.work.id,
          text: `${t('import.importedDoc')} · ${res.chapters.length} ${t('import.chapters')} · ${t(`import.kind.${res.kind}`)}`,
        });
        push(t('toast.imported'), 'success');
      }
    } catch (err) {
      setError(String(err));
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t('import.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('import.subtitle')}</p>
      </header>

      <Card className="p-4">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'images', label: t('import.images'), icon: ImagePlus },
              { id: 'folder', label: t('import.folder'), icon: FolderOpen },
              { id: 'json', label: t('import.json'), icon: FileText },
              { id: 'csv', label: t('import.csv'), icon: FileText },
              { id: 'pdf', label: t('import.pdf'), icon: FileImage },
              { id: 'epub', label: t('import.epub'), icon: FileImage },
              { id: 'video', label: t('import.video'), icon: FileVideo },
              { id: 'text', label: t('import.text'), icon: FileText },
            ] as { id: Mode; label: string; icon: typeof ImagePlus }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                reset();
              }}
              className={
                mode === item.id
                  ? 'flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-3 py-1.5 text-[12px] text-primaryLight'
                  : 'flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-[12px] text-muted hover:text-ink'
              }
              data-testid={`import-mode-${item.id}`}
            >
              <item.icon size={13} />
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {imageModes ? (
            <>
              <Button
                variant="primary"
                icon={<Upload size={15} />}
                onClick={() => (mode === 'folder' ? folderRef.current?.click() : fileRef.current?.click())}
              >
                {t('import.choose')}
              </Button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept={accept.images}
                className="hidden"
                data-testid="import-file-input"
                onChange={(e) => {
                  void onFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={folderRef}
                type="file"
                multiple
                {...({ webkitdirectory: 'true', directory: '' } as Record<string, string>)}
                className="hidden"
                data-testid="import-folder-input"
                onChange={(e) => {
                  void onFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </>
          ) : (
            <>
              <Button variant="primary" icon={<Upload size={15} />} onClick={() => fileRef.current?.click()}>
                {t('import.choose')}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept={accept[mode]}
                className="hidden"
                data-testid="import-file-input"
                onChange={(e) => {
                  void onFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </>
          )}
          {files.length ? (
            <Badge tone="primary">
              {files.length} {t('common.items')}
            </Badge>
          ) : null}
          {analyzing ? (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <Loader2 size={13} className="animate-spin" />
              {t('import.validating')}
            </span>
          ) : null}
        </div>
        {docMode ? <p className="mt-3 text-[11px] leading-5 text-warn">{t('import.phase4')}</p> : null}
      </Card>

      {stats ? (
        <SectionCard title={t('import.preview')} description={t('import.order')}>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={t('import.valid')} value={stats.valid} tone="ok" />
            <Stat label={t('import.duplicates')} value={stats.duplicates} tone="warn" />
            <Stat label={t('import.corrupt')} value={stats.corrupt} tone="danger" />
            <Stat label={t('import.missing')} value={stats.missing} tone={stats.missing ? 'warn' : 'neutral'} />
          </div>
          {stats.missing ? (
            <p className="mb-2 flex items-center gap-1.5 text-[11px] text-warn">
              <AlertTriangle size={13} />
              {t('import.warningMissing')}: {analysis?.missingNumbers.slice(0, 15).join(', ')}
            </p>
          ) : null}
          {stats.duplicates ? (
            <p className="mb-2 text-[11px] text-muted">{t('import.warningDuplicates')}</p>
          ) : null}
          {stats.corrupt || stats.rejected ? (
            <p className="mb-2 text-[11px] text-danger">{t('import.warningCorrupt')}</p>
          ) : null}
          <ol className="max-h-56 space-y-1 overflow-y-auto thin-scroll pe-1" data-testid="import-preview-list">
            {analysis?.candidates.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-bg/30 px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate text-muted" dir="ltr">
                  {c.order + 1}. {c.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {c.width ? (
                    <span className="text-muted/70" dir="ltr">
                      {c.width}×{c.height}
                    </span>
                  ) : null}
                  <Badge
                    tone={c.status === 'ok' ? 'ok' : c.status === 'duplicate' ? 'warn' : 'danger'}
                  >
                    {c.status === 'ok' ? t('import.valid') : c.status === 'duplicate' ? t('import.duplicates') : t('import.corrupt')}
                  </Badge>
                </span>
              </li>
            ))}
          </ol>
        </SectionCard>
      ) : null}

      {seeds ? (
        <SectionCard title={t('import.preview')}>
          <p className="mb-2 text-xs text-muted">
            {t('search.results')}: {seeds.length}
          </p>
          <ul className="max-h-48 space-y-1 overflow-y-auto thin-scroll">
            {seeds.slice(0, 40).map((s, i) => (
              <li key={`${s.title}-${i}`} className="rounded-lg border border-line/70 px-2.5 py-1.5 text-[11px] text-muted">
                {s.title} {s.author ? `· ${s.author}` : ''}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      {imageModes && analysis ? (
        <SectionCard title={t('import.target')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('import.target')}>
              <Select
                value={target}
                onChange={(e) => setTarget(e.target.value as 'existing' | 'new')}
                data-testid="import-target"
              >
                <option value="new">{t('import.newWork')}</option>
                <option value="existing">{t('import.existingWork')}</option>
              </Select>
            </Field>
            {target === 'existing' ? (
              <Field label={t('import.existingWork')}>
                <Select value={workId} onChange={(e) => setWorkId(e.target.value)} data-testid="import-work-select">
                  <option value="">—</option>
                  {works.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.title}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <>
                <Field label={t('work.details')}>
                  <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} data-testid="import-new-title" />
                </Field>
                <Field label={t('search.type')}>
                  <Select value={newType} onChange={(e) => setNewType(e.target.value as WorkType)}>
                    <option value="manga">Manga / Manhwa</option>
                    <option value="novel">Novel</option>
                    <option value="book">Book</option>
                  </Select>
                </Field>
                <Field label={t('work.author')}>
                  <Input value={newAuthor} onChange={(e) => setNewAuthor(e.target.value)} />
                </Field>
              </>
            )}
            <Field label={t('import.chapterTitle')}>
              <Input value={chapterTitle} onChange={(e) => setChapterTitle(e.target.value)} data-testid="import-chapter-title" />
            </Field>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Button variant="primary" onClick={commit} loading={!!progress} data-testid="import-confirm">
              {t('import.confirm')}
            </Button>
            {progress ? (
              <span className="text-xs text-muted">{t('import.progress', { done: progress.done, total: progress.total })}</span>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {dataMode && seeds ? (
        <div className="flex gap-2">
          <Button variant="primary" onClick={commit} data-testid="import-confirm">
            {t('import.confirm')}
          </Button>
        </div>
      ) : null}

      {docMode && files[0] ? (
        <div className="flex gap-2">
          <Button variant="primary" onClick={commit} data-testid="import-confirm">
            {t('import.confirm')}
          </Button>
        </div>
      ) : null}

      {error ? <p className="text-xs text-danger">{error}</p> : null}

      {result ? (
        <Card className="flex flex-wrap items-center gap-3 p-4" data-testid="import-result">
          <CheckCircle2 size={18} className="text-ok" />
          <span className="text-sm text-ink">{result.text}</span>
          {result.workId ? (
            <Link to={`/manga/${result.workId}`} className="text-xs text-primaryLight hover:underline">
              {t('common.viewAll')}
            </Link>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: 'ok' | 'warn' | 'danger' | 'neutral' }) {
  const colors = {
    ok: 'text-ok',
    warn: 'text-warn',
    danger: 'text-danger',
    neutral: 'text-ink',
  } as const;
  return (
    <div className="rounded-xl border border-line bg-bg/40 px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={`text-sm font-semibold ${colors[tone]}`}>{value}</div>
    </div>
  );
}
