import { Star } from 'lucide-react';
import { cn } from '../../utils/cn';

export function Rating({
  value,
  onChange,
  size = 16,
  className,
  label,
}: {
  value?: number;
  onChange?: (v: number) => void;
  size?: number;
  className?: string;
  label?: string;
}) {
  const interactive = !!onChange;
  return (
    <div
      className={cn('inline-flex items-center gap-1', className)}
      role={interactive ? 'radiogroup' : undefined}
      aria-label={label}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const active = (value ?? 0) >= n;
        return interactive ? (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            onClick={() => onChange?.(value === n ? 0 : n)}
            className="rounded p-0.5 transition-transform hover:scale-110"
          >
            <Star size={size} className={active ? 'fill-primaryLight text-primaryLight' : 'text-line'} />
          </button>
        ) : (
          <Star key={n} size={size} className={active ? 'fill-primaryLight text-primaryLight' : 'text-line'} />
        );
      })}
    </div>
  );
}
