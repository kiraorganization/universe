import { useEffect, useState } from 'react';
import { cn } from '../../utils/cn';

interface CoverImageProps {
  src: string;
  alt: string;
  className?: string;
  /** Called once the picture is hopeless, so the caller can draw its own fallback. */
  onGiveUp?: () => void;
}

/**
 * A cover that tries again instead of giving up on the first error. Covers are
 * fetched through our proxy, which rate-limits a burst of requests, so a single
 * failure usually means "wait a moment", not "there is no picture".
 */
export function CoverImage({ src, alt, className, onGiveUp }: CoverImageProps) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setLoaded(false);
  }, [src]);

  const url = attempt === 0 ? src : `${src}${src.includes('?') ? '&' : '?'}r=${attempt}`;

  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      data-testid="cover-image"
      data-attempt={attempt}
      onLoad={() => setLoaded(true)}
      onError={() => {
        if (attempt < 2) {
          window.setTimeout(() => setAttempt((n) => n + 1), 400 + attempt * 700);
        } else {
          onGiveUp?.();
        }
      }}
      className={cn('h-full w-full object-cover', !loaded && 'opacity-0', className)}
    />
  );
}
