import { Link } from 'react-router-dom';
import { Construction, Clock } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';

const sectionTitle = { anime: 'nav.anime', novels: 'nav.novels', books: 'nav.books' } as const;

export function ComingSoon({ section }: { section: keyof typeof sectionTitle }) {
  const { t } = useI18n();
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">{t(sectionTitle[section])}</h1>
      </header>
      <Card className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primaryLight">
          <Construction size={22} />
        </div>
        <h2 className="text-sm font-semibold text-ink">{t('coming.title')}</h2>
        <p className="max-w-md text-xs leading-6 text-muted">{t('coming.body')}</p>
        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          <Clock size={13} />
          {section === 'anime' ? 'Phase 5' : 'Phase 4'}
        </div>
        <Link to="/" className="mt-3">
          <Button variant="secondary">{t('coming.backHome')}</Button>
        </Link>
      </Card>
    </div>
  );
}
