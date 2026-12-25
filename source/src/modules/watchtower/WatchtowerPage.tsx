import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, Bell, Play, Plus, RefreshCw, Search, Square, Trash2 } from 'lucide-react';
import { db } from '../../database/db';
import { useI18n, useFormat } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { Card, SectionCard } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input, Select } from '../../components/ui/Field';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import type { CheckInterval, RemoteWork } from '../../services/watchtower/types';
import {
  publishDetectedUpdate,
  addWorkFromSource,
  checkAllNow,
  ensureSources,
  markUpdateStatus,
  removeTrackedWork,
  searchSource,
  setTrackedInterval,
  setTrackedStatus,
} from '../../services/watchtower';

type Tab = 'overview' | 'works' | 'updates' | 'sources' | 'logs';

const INTERVALS: CheckInterval[] = [15, 30, 60, 360, 1440, 0];

export function WatchtowerPage() {
  const { t } = useI18n();
  const fmt = useFormat();
  const { push } = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [activeSource, setActiveSource] = useState<string>('');
  const [results, setResults] = useState<RemoteWork[] | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    void ensureSources();
  }, []);

  const sources = useLiveQuery(async () => db.sources.toArray(), []) ?? [];
  const tracked = useLiveQuery(async () => db.tracked_works.toArray(), []) ?? [];
  const updates = useLiveQuery(async () => db.detected_updates.orderBy('detectedAt').reverse().toArray(), []) ?? [];
  const logs = useLiveQuery(async () => db.monitoring_logs.orderBy('createdAt').reverse().limit(60).toArray(), []) ?? [];

  const newUpdates = updates.filter((u) => u.status === 'new');
  const active = tracked.filter((w) => w.status === 'active');
  const lastCheck = tracked.reduce((max, w) => Math.max(max, w.lastCheckedAt ?? 0), 0);

  async function runCheck() {
    setBusy(true);
    try {
      const outcome = await checkAllNow();
      const added = outcome.reduce((sum, r) => sum + r.added, 0);
      const failed = outcome.filter((r) => r.error).length;
      push(`${t('wt.checkNow')}: ${outcome.length} · +${added}${failed ? ` · ${failed} ✕` : ''}`, failed ? 'error' : 'success');
    } finally {
      setBusy(false);
    }
  }

  async function runSearch(sourceId: string) {
    if (!query.trim()) return;
    setSearching(true);
    setResults(null);
    try {
      setResults(await searchSource(sourceId, query.trim()));
    } catch {
      push(t('wt.noAdapter'), 'error');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-ink">{t('wt.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('wt.subtitle')}</p>
        </div>
        <Button variant="primary" icon={<RefreshCw size={15} />} onClick={runCheck} loading={busy} data-testid="wt-check-now">
          {busy ? t('wt.checking') : t('wt.checkNow')}
        </Button>
      </header>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: t('wt.tab.overview') },
          { id: 'works', label: t('wt.tab.works'), count: tracked.length },
          { id: 'updates', label: t('wt.tab.updates'), count: newUpdates.length },
          { id: 'sources', label: t('wt.tab.sources'), count: sources.length },
          { id: 'logs', label: t('wt.tab.logs') },
        ]}
      />

      {tab === 'overview' ? (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <Stat label={t('wt.stat.tracked')} value={`${active.length}/${tracked.length}`} />
            <Stat label={t('wt.stat.new')} value={String(newUpdates.length)} tone={newUpdates.length ? 'warn' : undefined} />
            <Stat label={t('wt.stat.lastRun')} value={lastCheck ? fmt.date(lastCheck) : t('wt.never')} />
          </div>
          <SectionCard title={t('wt.tab.updates')} action={<Bell size={15} className="text-primaryLight" />}>
            {newUpdates.length ? (
              <ul className="divide-y divide-line/70">
                {newUpdates.slice(0, 6).map((update) => (
                  <li key={update.id} className="flex items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] text-ink">
                        {tracked.find((w) => w.id === update.trackedWorkId)?.title ?? '—'}
                      </div>
                      <div className="text-[11px] text-muted">
                        {update.label} · {fmt.date(update.detectedAt)}
                      </div>
                    </div>
                    {update.url ? (
                      <a href={update.url} target="_blank" rel="noreferrer noopener" className="text-[11px] text-primaryLight hover:underline">
                        {t('wt.openSource')}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-xs text-muted">{t('wt.empty.updates')}</p>
            )}
          </SectionCard>
          <p className="px-1 text-[11px] leading-5 text-muted/80">{t('wt.offlineNote')}</p>
        </div>
      ) : null}

      {tab === 'works' ? (
        tracked.length ? (
          <Card className="divide-y divide-line/70">
            {tracked.map((work) => (
              <div key={work.id} className="flex flex-wrap items-center gap-2 p-3" data-testid="wt-tracked-row">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] text-ink">{work.title}</span>
                    <Badge tone={work.status === 'active' ? 'ok' : 'neutral'}>
                      {work.status === 'active' ? t('wt.enabled') : t('wt.disabled')}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    {sources.find((s) => s.id === work.sourceId)?.name ?? work.sourceId} · {t('wt.lastCheck')}:{' '}
                    {work.lastCheckedAt ? fmt.date(work.lastCheckedAt) : t('wt.never')}
                  </div>
                  {work.lastError ? (
                    <div className="mt-0.5 text-[11px] text-danger">
                      {t('wt.error')}: {work.lastError}
                    </div>
                  ) : null}
                </div>
                <Select
                  className="h-9 w-auto text-[11px]"
                  value={String(work.interval)}
                  onChange={(e) => void setTrackedInterval(work.id, Number(e.target.value) as CheckInterval)}
                  aria-label={t('wt.interval')}
                >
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
                <Button
                  size="sm"
                  variant="secondary"
                  icon={work.status === 'active' ? <Square size={13} /> : <Play size={13} />}
                  onClick={() => void setTrackedStatus(work.id, work.status === 'active' ? 'paused' : 'active')}
                >
                  {work.status === 'active' ? t('wt.pause') : t('wt.resume')}
                </Button>
                <Button size="sm" variant="danger" icon={<Trash2 size={13} />} onClick={() => void removeTrackedWork(work.id)}>
                  {t('wt.remove')}
                </Button>
              </div>
            ))}
          </Card>
        ) : (
          <EmptyState icon={<Activity size={22} />} title={t('wt.empty.works')} />
        )
      ) : null}

      {tab === 'updates' ? (
        updates.length ? (
          <Card className="divide-y divide-line/70">
            {updates.slice(0, 100).map((update) => (
              <div key={update.id} className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] text-ink">
                    {tracked.find((w) => w.id === update.trackedWorkId)?.title ?? '—'} · {update.label}
                  </div>
                  <div className="text-[11px] text-muted">
                    {fmt.date(update.detectedAt)} · {sources.find((s) => s.id === update.sourceId)?.name ?? update.sourceId}
                  </div>
                </div>
                <Badge tone={update.status === 'new' ? 'warn' : update.status === 'ignored' ? 'neutral' : 'ok'}>{update.status}</Badge>
                {update.url ? (
                  <a href={update.url} target="_blank" rel="noreferrer noopener" className="text-[11px] text-primaryLight hover:underline">
                    {t('wt.openSource')}
                  </a>
                ) : null}
                {update.status !== 'imported' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const result = await publishDetectedUpdate(update.id);
                      if (result.error === 'no-library-work') push(t('wt.noLibraryWork'), 'error');
                      else if (result.error) push(t('wt.publishFailed'), 'error');
                      else push(t('wt.publishedToLibrary'), 'success');
                    }}
                    data-testid="wt-publish-update"
                  >
                    {t('wt.publishToLibrary')}
                  </Button>
                ) : (
                  <Badge tone="ok">{t('wt.inLibrary')}</Badge>
                )}
                <Button size="sm" variant="ghost" onClick={() => void markUpdateStatus(update.id, 'seen')}>
                  {t('wt.markSeen')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void markUpdateStatus(update.id, 'ignored')}>
                  {t('wt.ignore')}
                </Button>
              </div>
            ))}
          </Card>
        ) : (
          <EmptyState icon={<Bell size={22} />} title={t('wt.empty.updates')} />
        )
      ) : null}

      {tab === 'sources' ? (
        <div className="space-y-3">
          {sources.map((source) => (
            <Card key={source.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13px] font-semibold text-ink">{source.name}</h3>
                    <Badge tone={source.enabled ? 'ok' : 'neutral'}>
                      {source.enabled ? t('wt.enabled') : t('wt.disabled')}
                    </Badge>
                  </div>
                  <p className="mt-1 max-w-xl text-[11px] leading-5 text-muted">
                    {t('wt.licence')}: {source.licenceNote}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await db.sources.update(source.id, { enabled: !source.enabled, updatedAt: Date.now() });
                  }}
                >
                  {source.enabled ? t('wt.pause') : t('wt.resume')}
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Input
                  value={activeSource === source.id ? query : ''}
                  onChange={(e) => {
                    setActiveSource(source.id);
                    setQuery(e.target.value);
                    setResults(null);
                  }}
                  placeholder={t('wt.searchInSource')}
                  className="h-9 max-w-xs"
                  data-testid={`wt-search-${source.adapterId}`}
                />
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Search size={13} />}
                  loading={searching && activeSource === source.id}
                  onClick={() => {
                    setActiveSource(source.id);
                    void runSearch(source.id);
                  }}
                >
                  {t('common.search')}
                </Button>
              </div>
              {activeSource === source.id && results ? (
                <ul className="mt-3 space-y-1">
                  {results.length ? (
                    results.map((remote) => (
                      <li key={remote.externalId} className="flex flex-wrap items-center gap-2 rounded-lg border border-line/70 px-2.5 py-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] text-ink">{remote.title}</div>
                          <div className="text-[10px] text-muted" dir="ltr">
                            {remote.externalId} {remote.year ? `· ${remote.year}` : ''}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Plus size={12} />}
                          onClick={async () => {
                            await addWorkFromSource(remote, source.id);
                            push(t('wt.added'), 'success');
                          }}
                        >
                          {t('wt.addToLibrary')}
                        </Button>
                      </li>
                    ))
                  ) : (
                    <li className="py-2 text-center text-[11px] text-muted">{t('common.noResults')}</li>
                  )}
                </ul>
              ) : null}
            </Card>
          ))}
          {sources.length === 0 ? <EmptyState icon={<Activity size={22} />} title={t('wt.noAdapter')} /> : null}
        </div>
      ) : null}

      {tab === 'logs' ? (
        logs.length ? (
          <Card className="divide-y divide-line/70">
            {logs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2 p-2.5 text-[11px]">
                <Badge tone={entry.level === 'error' ? 'danger' : entry.level === 'warn' ? 'warn' : 'neutral'}>{entry.level}</Badge>
                <div className="min-w-0 flex-1">
                  <div className="text-ink">{entry.message}</div>
                  <div className="text-muted">
                    {fmt.date(entry.createdAt)} {entry.detail ? `· ${entry.detail}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </Card>
        ) : (
          <EmptyState icon={<Activity size={22} />} title={t('wt.empty.logs')} />
        )
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return (
    <div className="rounded-xl border border-line bg-bg/40 px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={`mt-0.5 text-sm font-semibold ${tone === 'warn' ? 'text-warn' : 'text-ink'}`}>{value}</div>
    </div>
  );
}
