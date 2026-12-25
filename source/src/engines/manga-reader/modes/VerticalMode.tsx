import { useEffect, useRef, useState } from 'react';
import { PageImage } from '../PageImage';
import type { Page } from '../../../types';

/**
 * Vertical scroll with a small mount window: only pages near the viewport exist in
 * the DOM, so a 400-page chapter never decodes 400 images at once (§14).
 */
export function VerticalMode({
  pages,
  gap,
  initialIndex,
  onActiveIndex,
}: {
  pages: Page[];
  gap: number;
  initialIndex: number;
  onActiveIndex: (index: number) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(initialIndex);
  const ratios = useRef(new Map<number, number>());
  const didRestore = useRef(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!didRestore.current && initialIndex > 0) {
      didRestore.current = true;
      const target = root.querySelector<HTMLElement>(`[data-index="${initialIndex}"]`);
      target?.scrollIntoView({ block: 'start' });
    }
  }, [initialIndex]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = Number((entry.target as HTMLElement).dataset.index);
          ratios.current.set(idx, entry.intersectionRatio);
        }
        let best = 0;
        let bestRatio = 0;
        ratios.current.forEach((ratio, idx) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            best = idx;
          }
        });
        setActive(best);
        onActiveIndex(best);
      },
      { root, threshold: [0, 0.2, 0.5, 0.8, 1] },
    );
    root.querySelectorAll<HTMLElement>('[data-index]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [pages.length, onActiveIndex]);

  return (
    <div ref={rootRef} className="h-full overflow-y-auto overflow-x-hidden thin-scroll" data-testid="mode-vertical">
      <div className="mx-auto flex max-w-4xl flex-col items-center" style={{ gap }}>
        {pages.map((page, i) => (
          <div
            key={page.id}
            data-index={i}
            className="w-full"
            style={{ aspectRatio: page.width && page.height ? `${page.width} / ${page.height}` : '2 / 3' }}
          >
            {Math.abs(i - active) <= 3 ? (
              <PageImage page={page} fit="width" className="w-full" eager={Math.abs(i - active) <= 1} />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
