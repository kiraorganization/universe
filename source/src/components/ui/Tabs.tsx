import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { id: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)} role="tablist">
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => onChange(tab.id)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] transition-colors',
              active
                ? 'border-primary/40 bg-primary/15 text-primaryLight'
                : 'border-line bg-card/60 text-muted hover:text-ink',
            )}
          >
            {tab.label}
            {typeof tab.count === 'number' ? (
              <span className={cn('rounded-full px-1.5 text-[10px]', active ? 'bg-primary/25' : 'bg-bg/60')}>{tab.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
