import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { useMediaUrl } from '../../services/storage/media';
import { cn } from '../../utils/cn';

/**
 * Cover rendering rules (§3): never stretch or distort. The artwork is contained
 * in the frame and nothing is drawn on top of it — no blurred copy behind it and
 * no text over it, because both read as a smudge on the artwork itself.
 */
export function CoverImage({
  mediaId,
  src,
  title,
  className,
  rounded = 'rounded-xl2',
}: {
  mediaId?: string | null;
  src?: string | null;
  title: string;
  className?: string;
  rounded?: string;
}) {
  const stored = useMediaUrl(mediaId);
  const url = stored ?? src ?? null;
  const [loaded, setLoaded] = useState(false);

  return (
    <div className={cn('relative overflow-hidden bg-surface', rounded, className)}>
      <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-card to-bg" />
      {!loaded ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-2 text-center">
          <BookOpen size={18} className="text-primaryLight/70" />
          {/* The frame is never empty: the work's own name stands in for artwork
              that has not arrived yet. */}
          <span className="line-clamp-3 text-[11px] font-medium leading-4 text-ink/80">{title}</span>
        </div>
      ) : null}
      {url ? (
        <img
          src={url}
          alt={title}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setLoaded(false)}
          className={cn(
            'relative h-full w-full object-contain transition-opacity duration-300',
            loaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
    </div>
  );
}
