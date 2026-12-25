import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Field';
import { Badge } from '../../components/ui/Badge';
import { useI18n } from '../../app/i18n';
import { useToast } from '../../components/ui/Toast';
import { addTrackedWork, ensureSources, searchSource } from '../../services/watchtower';
import type { CheckInterval, RemoteWork, SourceRecord } from '../../services/watchtower/types';
import type { Work } from '../../types';

const INTERVALS: CheckInterval[] = [15, 30, 60, 360, 1440, 0];

/** Links a work that is already in the library to a source, so its new chapters are detected. */
export function AddToWatchtowerModal({ work, open, onClose }: { work: Work; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { push } = useToast();
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [query, setQuery] = useState(work.title);
  const [results, setResults] = useState<RemoteWork[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [interval, setInterval] = useState<CheckInterval>(60);

  useEffect(() => {
    if (!open) return;
    setQuery(work.title);
    setResults(null);
    ensureSources().then((rows) => {
      setSources(rows);
      setSourceId((current) => current || rows[0]?.id || '');
    });
  }, [open, work.title]);

  async function runSearch() {
    if (!sourceId || !query.trim()) return;
    setBusy(true);
    try {
      setResults(await searchSource(sourceId, query.trim()));
    } finally {
      setBusy(false);
    }
  }

  async function link(remote: RemoteWork) {
    await addTrackedWork({
      workId: work.id,
      title: work.title,
      type: remote.type,
      sourceId,
      sourceRef: remote.externalId,
      url: remote.url,
      interval,
    });
    push(t('wt.added'), 'success');
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('wt.addToWatchtower')}
      size="lg"
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-[11px] text-muted">
            <span>{t('wt.source')}</span>
            <Select value={sourceId} onChange={(e) => setSourceId(e.target.value)} data-testid="wt-source-select">
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1 text-[11px] text-muted">
            <span>{t('wt.interval')}</span>
            <Select value={String(interval)} onChange={(e) => setInterval(Number(e.target.value) as CheckInterval)}>
              {INTERVALS.map((value) => (
                <option key={value} value={value}>
                  {value === 0
                    ? t('wt.manualOnly')
                    : value >= 1440
                      ? t('wt.daily')
                      : value >= 60
                        ? `${value / 60} ${t('wt.hours')}`
                        : `${value} ${t('wt.minutes')}`}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <div className="flex gap-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('wt.searchInSource')} className="h-10" data-testid="wt-search-input" />
          <Button variant="primary" icon={<Search size={14} />} onClick={runSearch} loading={busy} data-testid="wt-search-button">
            {t('common.search')}
          </Button>
        </div>
        {results ? (
          <ul className="max-h-64 space-y-1 overflow-y-auto thin-scroll">
            {results.length ? (
              results.map((remote) => (
                <li key={remote.externalId} className="flex items-center gap-2 rounded-lg border border-line/70 px-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-ink">{remote.title}</div>
                    <div className="text-[10px] text-muted" dir="ltr">
                      {remote.externalId} {remote.year ? `· ${remote.year}` : ''}
                    </div>
                  </div>
                  <Badge tone="neutral">{remote.type}</Badge>
                  <Button size="sm" variant="secondary" onClick={() => void link(remote)} data-testid="wt-link-result">
                    {t('common.add')}
                  </Button>
                </li>
              ))
            ) : (
              <li className="py-3 text-center text-[11px] text-muted">{t('common.noResults')}</li>
            )}
          </ul>
        ) : null}
        <p className="text-[11px] leading-5 text-muted/80">{t('wt.offlineNote')}</p>
      </div>
    </Modal>
  );
}
