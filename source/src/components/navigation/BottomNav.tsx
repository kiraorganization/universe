import { NavLink } from 'react-router-dom';
import { useI18n } from '../../app/i18n';
import { cn } from '../../utils/cn';
import { bottomNav } from './navItems';

export function BottomNav() {
  const { t } = useI18n();
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur-md lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label={t('nav.sections')}
    >
      <div className="mx-auto flex max-w-lg items-stretch justify-between px-1">
        {bottomNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-1 flex-col items-center gap-1 py-2 text-[10px] transition-colors',
                  isActive ? 'text-primaryLight' : 'text-muted',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className={cn('rounded-lg p-1.5', isActive && 'bg-primary/15')}>
                    <Icon size={18} />
                  </span>
                  <span>{t(item.labelKey)}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
