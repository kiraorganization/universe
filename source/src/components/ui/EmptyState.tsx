import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl2 border border-dashed border-line bg-card/40 px-6 py-12 text-center',
        className,
      )}
    >
      {icon ? <div className="mb-3 text-primaryLight/80">{icon}</div> : null}
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {body ? <p className="mt-1.5 max-w-sm text-xs leading-6 text-muted">{body}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
