import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useI18n, useFormat } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { lastAuditReport, runLibraryAudit, type AuditReport } from '../../services/audit/libraryAudit';
import { listReports, resolveReport } from '../../services/audit/reports';
import type { ChapterReport } from '../../types';

/** The library's own state, with numbers instead of reassurance. */
export function LibraryHealth() {
  const { t } = useI18n();
  const fmt = useFormat();
  const [report, setReport] = useState<AuditReport | null>(null);
  const [reports, setReports] = useState<ChapterReport[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setReport(await lastAuditReport());
    setReports(await listReports().catch(() => []));
  };

  useEffect(() => {
    void load();
  }, []);

  const run = async () => {
    setBusy(true);
    try {
      setReport(await runLibraryAudit());
      setReports(await listReports().catch(() => []));
    } finally {
      setBusy(false);
    }
  };

  const stats = [
    { key: 'total', label: t('health.total'), value: report?.total },
    { key: 'noCover', label: t('health.noCover'), value: report?.noCover },
    { key: 'noChapters', label: t('health.noChapters'), value: report?.noChapters },
    { key: 'machine', label: t('health.machine'), value: report?.machine },
    { key: 'coverOnly', label: t('health.coverOnly'), value: report?.coverOnly },
    { key: 'fixed', label: t('health.fixed'), value: report?.fixedCovers },
    { key: 'review', label: t('health.needsReview'), value: report?.needsReview.length },
  ];

  return (
    <div className="space-y-5" data-testid="library-health">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Activity size={18} className="text-primaryLight" />
            {t('health.title')}
          </h1>
          <p className="mt-1 text-xs text-muted">{t('health.subtitle')}</p>
        </div>
        <Button variant="primary" icon={<RefreshCw size={15} />} loading={busy} onClick={() => void run()} data-testid="run-audit">
          {t('health.run')}
        </Button>
      </header>

      {report ? (
        <>
          <p className="text-[11px] text-muted" data-testid="audit-time">
            {t('health.lastRun').replace('{when}', new Date(report.at).toLocaleString())} ·{' '}
            {t('health.duration').replace('{ms}', fmt.number(Math.round(report.durationMs / 1000)))}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {stats.map((item) => (
              <Card key={item.key} className="p-3">
                <p className="text-[11px] text-muted">{item.label}</p>
                <p className="mt-1 text-lg font-semibold text-ink" data-testid={`audit-${item.key}`}>
                  {fmt.number(item.value ?? 0)}
                </p>
              </Card>
            ))}
          </div>

          {report.needsReview.length ? (
            <Card className="p-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-medium text-ink">
                <AlertTriangle size={15} className="text-warning" />
                {t('health.reviewTitle')}
              </p>
              <ul className="max-h-64 space-y-1 overflow-y-auto thin-scroll">
                {report.needsReview.slice(0, 60).map((issue) => (
                  <li key={`${issue.workId}-${issue.kind}`} className="flex items-center justify-between gap-2 text-[12px]">
                    <Link to={`/manga/${issue.workId}`} className="truncate text-ink hover:underline">
                      {issue.title}
                    </Link>
                    <span className="shrink-0 text-[10px] text-muted">{t(`health.kind.${issue.kind}`)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      ) : (
        <Card className="p-4">
          <p className="text-sm text-ink">{t('health.never')}</p>
        </Card>
      )}

      <Card className="p-4" data-testid="chapter-reports">
        <p className="mb-2 text-sm font-medium text-ink">{t('health.reportsTitle')}</p>
        {reports.length ? (
          <ul className="space-y-1">
            {reports.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate text-ink">
                  {item.workTitle} · {item.chapterLabel}
                  <span className="ms-2 text-[10px] text-muted">{item.source}</span>
                </span>
                {item.status === 'open' ? (
                  <button
                    type="button"
                    onClick={() => void resolveReport(item.id).then(load)}
                    className="flex shrink-0 items-center gap-1 text-[10px] text-primaryLight"
                  >
                    <CheckCircle2 size={12} /> {t('health.markFixed')}
                  </button>
                ) : (
                  <span className="shrink-0 text-[10px] text-muted">{t('health.fixedStatus')}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-muted">{t('health.noReports')}</p>
        )}
      </Card>
    </div>
  );
}
