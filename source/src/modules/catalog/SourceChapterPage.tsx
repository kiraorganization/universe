import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useI18n } from '../../app/i18n';

/**
 * A chapter that only exists on the source's own reader. The source serves its
 * pages to its own site, so the chapter is opened there deliberately, from a
 * screen that says exactly what will happen instead of a card that leaves the app.
 */
export function SourceChapterPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const work = params.get('work') ?? '';
  const chapter = params.get('n') ?? '';
  const url = params.get('url') ?? '';
  const page = params.get('page') ?? '';

  return (
    <div className="mx-auto max-w-xl space-y-4 py-6" data-testid="source-chapter">
      <Link to="/catalog" className="inline-flex items-center gap-1 text-[12px] text-muted" data-testid="source-back">
        <ArrowLeft size={14} /> {t('common.back')}
      </Link>
      <div className="rounded-xl2 border border-line bg-surface p-4">
        <h1 className="text-[15px] font-semibold text-ink">{work}</h1>
        <p className="mt-1 text-[12px] text-primaryLight">
          {t('latest.chapter')} {chapter}
        </p>
        <p className="mt-3 text-[12px] leading-6 text-muted">{t('sourceChapter.explain')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="source-open-chapter"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-[12px] font-medium text-white"
            >
              <ExternalLink size={14} /> {t('sourceChapter.openChapter')}
            </a>
          ) : null}
          {page ? (
            <a
              href={page}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="source-open-page"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-[12px] text-ink"
            >
              <ExternalLink size={14} /> {t('sourceChapter.openWork')}
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
