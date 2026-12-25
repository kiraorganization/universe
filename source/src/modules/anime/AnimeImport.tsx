import { useRef, useState } from 'react';
import { HardDrive, Upload } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useWorks } from '../../hooks/useLibrary';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Select } from '../../components/ui/Field';
import { db, newId } from '../../database/db';
import {
  formatBytes,
  importEpisode,
  isVideoFile,
  matchWorkForFile,
  storageReport,
  titleFromFileName,
} from '../../services/storage/episodes';
import type { Work } from '../../types';

const NEW_WORK = '__new__';

/**
 * Brings the person's own video files into the app. A file is read from their
 * device and written to IndexedDB; nothing is uploaded and nothing is fetched.
 * When the name does not match a work, they choose one or make a new one.
 */
export function AnimeImport() {
  const { t } = useI18n();
  const works = useWorks();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<File[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [added, setAdded] = useState(0);
  const [report, setReport] = useState<{ used: number; quota?: number; episodes: number } | null>(null);

  const animeWorks = (works ?? []).filter((work) => work.type === 'anime');

  const refresh = async () => setReport(await storageReport().catch(() => null));

  const takeFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setAdded(0);
    const unmatched: File[] = [];
    let count = 0;
    for (const file of files) {
      const work = matchWorkForFile(file.name, animeWorks);
      if (!work) {
        unmatched.push(file);
        continue;
      }
      await importEpisode(file, work).catch(() => undefined);
      count += 1;
    }
    setAdded(count);
    setPending(unmatched);
    setBusy(false);
    await refresh();
  };

  const resolvePending = async () => {
    setBusy(true);
    let count = 0;
    for (const file of pending) {
      const picked = choice[file.name] ?? animeWorks[0]?.id ?? NEW_WORK;
      let work: Work | undefined = animeWorks.find((item) => item.id === picked);
      if (!work) {
        // A work of their own, named after the file, so the episode has a home.
        const now = Date.now();
        work = {
          id: newId('work'),
          type: 'anime',
          title: titleFromFileName(file.name) || file.name,
          status: 'ongoing',
          categoryIds: [],
          libraryStatus: 'watching',
          createdAt: now,
          updatedAt: now,
        };
        await db.works.put(work);
      }
      await importEpisode(file, work).catch(() => undefined);
      count += 1;
    }
    setAdded((value) => value + count);
    setPending([]);
    setChoice({});
    setBusy(false);
    await refresh();
  };

  const tight = report?.quota ? report.used / report.quota > 0.8 : false;

  return (
    <Card className="p-4" data-testid="anime-import">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-ink">{t('anime.localLibrary')}</p>
          <p className="mt-1 text-[11px] leading-5 text-muted">{t('anime.localLibraryHint')}</p>
        </div>
        <Button
          variant="primary"
          icon={<Upload size={15} />}
          loading={busy}
          onClick={() => input.current?.click()}
          data-testid="anime-import-button"
        >
          {t('anime.addEpisodes')}
        </Button>
      </div>

      <input
        ref={input}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        data-testid="anime-file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []).filter(isVideoFile);
          event.target.value = '';
          void takeFiles(files);
        }}
      />

      {added ? (
        <p className="mt-2 text-[12px] text-primaryLight" data-testid="anime-import-result">
          {t('anime.importedCount').replace('{n}', String(added))}
        </p>
      ) : null}

      {pending.length ? (
        <div className="mt-3 space-y-2 rounded-lg border border-line/70 p-3" data-testid="anime-unmatched">
          <p className="text-[12px] text-ink">{t('anime.chooseWork')}</p>
          {pending.map((file) => (
            <div key={file.name} className="flex flex-col gap-1">
              <span className="truncate text-[11px] text-muted" dir="ltr">
                {file.name}
              </span>
              <Select
                value={choice[file.name] ?? animeWorks[0]?.id ?? NEW_WORK}
                onChange={(event) => setChoice((current) => ({ ...current, [file.name]: event.target.value }))}
                data-testid="anime-work-picker"
              >
                {animeWorks.map((work) => (
                  <option key={work.id} value={work.id}>
                    {work.title}
                  </option>
                ))}
                <option value={NEW_WORK}>{t('anime.newWorkFromFile')}</option>
              </Select>
            </div>
          ))}
          <Button variant="secondary" onClick={() => void resolvePending()} loading={busy} data-testid="anime-assign">
            {t('anime.assign')}
          </Button>
        </div>
      ) : null}

      <div className="mt-3 flex items-center gap-2 text-[11px] text-muted" data-testid="anime-storage">
        <HardDrive size={13} />
        <span>
          {report
            ? t('anime.storageUsed')
                .replace('{used}', formatBytes(report.used))
                .replace('{n}', String(report.episodes))
                .replace('{quota}', report.quota ? formatBytes(report.quota) : '—')
            : t('anime.storageHint')}
        </span>
      </div>
      {tight ? (
        <p className="mt-1 text-[11px] text-danger" data-testid="anime-storage-warning">
          {t('anime.storageTight')}
        </p>
      ) : null}
    </Card>
  );
}
