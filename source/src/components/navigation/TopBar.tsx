import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Moon, Search, WifiOff } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { useAppSettings } from '../../app/providers/AppProviders';

const titles: Record<string, string> = {
  '/': 'nav.home',
  '/manga': 'nav.manga',
  '/library': 'nav.library',
  '/search': 'nav.search',
  '/settings': 'nav.settings',
  '/import': 'nav.import',
  '/watchtower': 'nav.watchtower',
  '/anime': 'nav.anime',
  '/novels': 'nav.novels',
  '/books': 'nav.books',
};

export function TopBar() {
  const { t } = useI18n();
  const { online } = useAppSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const key = titles[location.pathname] ?? (location.pathname.startsWith('/manga/') ? 'nav.manga' : 'nav.home');

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md lg:hidden">
      <div className="flex h-14 items-center justify-between gap-3 px-4">
        <Link to="/" className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/20 text-primaryLight">
            <Moon size={16} />
          </span>
          <span className="text-[13px] font-semibold text-ink">{t(key)}</span>
        </Link>
        <div className="flex items-center gap-1">
          {!online ? <WifiOff size={16} className="text-warn" aria-label="offline" /> : null}
          <button
            type="button"
            aria-label={t('nav.search')}
            onClick={() => navigate('/search')}
            className="rounded-lg p-2 text-muted transition-colors hover:bg-card hover:text-ink"
          >
            <Search size={18} />
          </button>
        </div>
      </div>
    </header>
  );
}
