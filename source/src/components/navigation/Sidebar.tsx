import { NavLink } from 'react-router-dom';
import { Moon } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { cn } from '../../utils/cn';
import { primaryNav } from './navItems';
import { APP_VERSION } from '../../app/configuration/appConfig';

export function Sidebar() {
  const { t } = useI18n();
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-e border-line bg-surface/70 px-3 py-5 lg:flex">
      <div className="mb-6 flex items-center gap-2.5 px-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/20 text-primaryLight">
          <Moon size={18} />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold tracking-wide text-ink">{t('app.name')}</div>
          <div className="text-[11px] text-muted">{t('app.tagline')}</div>
        </div>
      </div>

      <nav className="flex-1 space-y-0.5" aria-label={t('nav.sections')}>
        {primaryNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition-colors',
                  isActive
                    ? 'bg-primary/15 text-primaryLight'
                    : 'text-muted hover:bg-card/70 hover:text-ink',
                )
              }
            >
              <Icon size={17} />
              <span className="flex-1">{t(item.labelKey)}</span>
              {item.soon ? (
                <span className="rounded-full border border-line px-1.5 text-[10px] text-muted">{t('nav.soon')}</span>
              ) : null}
            </NavLink>
          );
        })}
      </nav>

      <div className="mt-4 border-t border-line px-2 pt-3 text-[11px] text-muted/70">
        {t('settings.version')} {APP_VERSION}
      </div>
    </aside>
  );
}
