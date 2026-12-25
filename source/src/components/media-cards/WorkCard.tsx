import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import type { Work } from '../../types';
import { CoverImage } from '../ui/CoverImage';
import { Badge } from '../ui/Badge';
import { useI18n } from '../../app/i18n';
import { cn } from '../../utils/cn';
import { workLanguage } from '../../services/discovery/language';

export function WorkCard({
  work,
  progress,
  favorite,
  className,
}: {
  work: Work;
  /** pageIndex is always known; chapterIndex only when the caller actually looked it up */
  progress?: { chapterIndex?: number; pageIndex: number } | null;
  favorite?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <Link
      to={work.type === 'anime' ? `/anime/${work.id}` : `/manga/${work.id}`}
      className={cn('group block rounded-xl2 focus-visible:outline-none', className)}
      aria-label={work.title}
    >
      <div className="relative overflow-hidden rounded-xl2 border border-line transition-colors group-hover:border-primaryLight/50">
        <CoverImage mediaId={work.coverMediaId} src={work.coverUrl} title={work.title} className="aspect-[2/3] w-full" />
        {favorite ? (
          <span className="absolute end-2 top-2 rounded-full bg-bg/80 p-1.5 text-primaryLight">
            <Heart size={13} className="fill-primaryLight" />
          </span>
        ) : null}
        {progress ? (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-bg/95 to-transparent px-2 pb-2 pt-6">
            <div className="text-[10px] text-muted">
              {typeof progress.chapterIndex === 'number' ? `${t('work.chapterNumber')} ${progress.chapterIndex + 1} · ` : ''}
              {t('reader.page')} {progress.pageIndex + 1}
            </div>
          </div>
        ) : null}
      </div>
      <div className="mt-2 space-y-1">
        <h3 className="line-clamp-1 text-[13px] font-medium text-ink group-hover:text-primaryLight">{work.title}</h3>
        {work.titleEn && work.titleEn !== work.title ? (
          <p className="line-clamp-1 text-[11px] text-muted" dir="ltr">
            {work.titleEn}
          </p>
        ) : null}
        <div className="flex items-center gap-1.5">
          <Badge tone="neutral">{t(`work.status.${work.status}`)}</Badge>
          <Badge tone={workLanguage(work) === 'ar' ? 'ok' : 'neutral'}>
            {workLanguage(work) === 'ar' ? 'عربي' : 'EN'}
          </Badge>
          {work.isDemo ? <Badge tone="warn">demo</Badge> : null}
          {work.authorName ? <span className="line-clamp-1 text-[11px] text-muted">{work.authorName}</span> : null}
        </div>
      </div>
    </Link>
  );
}
