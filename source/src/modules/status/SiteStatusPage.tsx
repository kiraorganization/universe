import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ImageOff, Languages, Layers } from 'lucide-react';
import { useI18n, useFormat } from '../../app/i18n';
import { Card, SectionCard } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';

interface Repair {
  id: string;
  title: string;
  problem: string;
  action: string;
}

interface SiteStatus {
  generatedAt: string;
  totals: {
    works: number;
    coversChecked: number;
    coversFixed: number;
    noCover: number;
    noArabicTitles: number;
    duplicates: number;
    removedWrongLanguage?: number;
    languages?: Record<string, number>;
    batchesFailed: number;
    pinnedMissingCovers: number;
  };
  repairs: Repair[];
  watchtower?: {
    runs: number;
    cursor: number;
    checkedTotal: number;
    repairedTotal: number;
    lastRunAt: string;
    lastBatch?: { size: number; coversChecked: number; coversFixed: number; namesFixed: number; unreadable: number };
  };
}

/**
 * What the automatic auditor found on its last run, and what it repaired.
 * Every number here comes from status.json written by the audit job, so the
 * page never shows an estimate.
 */
export function SiteStatusPage() {
  const { t } = useI18n();
  const fmt = useFormat();
  const [status, setStatus] = useState<SiteStatus | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${import.meta.env.BASE_URL}status.json`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data) => alive && setStatus(data as SiteStatus))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, []);

  if (error) {
    return (
      <SectionCard title={t('status.title')}>
        <p className="text-sm text-muted">{t('status.unavailable')}</p>
      </SectionCard>
    );
  }

  if (!status) {
    return (
      <SectionCard title={t('status.title')}>
        <p className="text-sm text-muted">{t('status.loading')}</p>
      </SectionCard>
    );
  }

  const totals = status.totals;
  const rows: Array<{ key: string; value: number; icon: typeof Layers; tone?: string }> = [
    { key: 'status.works', value: totals.works, icon: Layers },
    { key: 'status.coversChecked', value: totals.coversChecked, icon: CheckCircle2 },
    { key: 'status.coversFixed', value: totals.coversFixed, icon: ImageOff },
    { key: 'status.noCover', value: totals.noCover, icon: ImageOff },
    { key: 'status.noArabic', value: totals.noArabicTitles, icon: Languages },
    { key: 'status.duplicates', value: totals.duplicates, icon: AlertTriangle },
  ];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-ink">{t('status.title')}</h1>
          <p className="text-xs text-muted">{t('status.subtitle')}</p>
        </div>
        <Badge tone="neutral">
          {t('status.lastRun')}: {fmt.date(new Date(status.generatedAt).getTime())}
        </Badge>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="status-grid">
        {rows.map(({ key, value, icon: Icon }) => (
          <Card key={key} className="p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <Icon size={13} />
              {t(key)}
            </div>
            <div className="mt-1 text-xl font-semibold text-ink">{fmt.number(value)}</div>
          </Card>
        ))}
      </div>

      <Card className="p-3" data-testid="status-languages">
        <p className="text-[11px] text-muted">{t('status.languages')}</p>
        <div className="mt-1 flex flex-wrap gap-4 text-sm text-ink">
          <span>
            {t('status.langKo')}: <strong>{fmt.number(totals.languages?.ko ?? 0)}</strong>
          </span>
          <span>
            {t('status.langZh')}: <strong>{fmt.number(totals.languages?.zh ?? 0)}</strong>
          </span>
          <span>
            {t('status.removedWrongLanguage')}: <strong>{fmt.number(totals.removedWrongLanguage ?? 0)}</strong>
          </span>
        </div>
      </Card>

      {totals.batchesFailed > 0 ? (
        <Card className="border-warning/40 p-3 text-xs text-warning">
          {t('status.batchesFailed')}: {totals.batchesFailed}
        </Card>
      ) : null}

      {status.watchtower ? (
        <SectionCard title="Watchtower — المدير الذاتي">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="watchtower-summary">
            <div>
              <p className="text-[11px] text-muted">دورات</p>
              <p className="text-sm text-ink">{status.watchtower.runs}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted">أعمال اتفحصت</p>
              <p className="text-sm text-ink">{status.watchtower.checkedTotal}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted">إصلاحات</p>
              <p className="text-sm text-ink">{status.watchtower.repairedTotal}</p>
            </div>
            <div>
              <p className="text-[11px] text-muted">آخر دورة</p>
              <p className="text-sm text-ink">{status.watchtower.lastRunAt?.slice(0, 16).replace('T', ' ')}</p>
            </div>
          </div>
        </SectionCard>
      ) : null}

      <SectionCard title={t('status.repairs')}>
        {status.repairs.length === 0 ? (
          <p className="text-sm text-muted" data-testid="status-no-repairs">
            {t('status.noRepairs')}
          </p>
        ) : (
          <ul className="divide-y divide-line text-sm" data-testid="status-repairs">
            {status.repairs.map((repair) => (
              <li key={`${repair.id}-${repair.action}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-ink">{repair.title}</span>
                <span className="text-xs text-muted">
                  {repair.problem} → {repair.action}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
