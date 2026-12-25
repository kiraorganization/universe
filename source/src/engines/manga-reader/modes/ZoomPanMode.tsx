import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { PageImage } from '../PageImage';
import { useI18n } from '../../../app/i18n';
import type { Page } from '../../../types';

/** Zoom & pan: wheel/buttons to zoom, drag to move, double click to reset. */
export function ZoomPanMode({ page, initialZoom = 1 }: { page: Page; initialZoom?: number }) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(initialZoom);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    setOffset({ x: 0, y: 0 });
  }, [page.id]);

  const clamp = (z: number) => Math.min(5, Math.max(1, Number(z.toFixed(2))));

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      data-testid="mode-zoom-pan"
      onWheel={(e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        setZoom((z) => clamp(z - e.deltaY * 0.0015));
      }}
      onPointerDown={(e) => {
        if (zoom <= 1) return;
        drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        setOffset({ x: d.ox + (e.clientX - d.x), y: d.oy + (e.clientY - d.y) });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onDoubleClick={() => {
        setZoom(1);
        setOffset({ x: 0, y: 0 });
      }}
    >
      <div
        className="flex h-full w-full items-center justify-center"
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
          transition: drag.current ? 'none' : 'transform 120ms',
        }}
      >
        <PageImage page={page} fit="contain" className="h-full w-full" eager />
      </div>

      <div className="absolute bottom-4 end-4 flex items-center gap-1 rounded-xl border border-line bg-bg/85 p-1 backdrop-blur">
        <button
          type="button"
          aria-label={t('reader.zoomOut')}
          onClick={() => setZoom((z) => clamp(z - 0.25))}
          className="rounded-lg p-1.5 text-muted hover:text-ink"
        >
          <Minus size={15} />
        </button>
        <span className="min-w-10 text-center text-[11px] text-muted">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          aria-label={t('reader.zoomIn')}
          onClick={() => setZoom((z) => clamp(z + 0.25))}
          className="rounded-lg p-1.5 text-muted hover:text-ink"
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          aria-label={t('reader.resetZoom')}
          onClick={() => {
            setZoom(1);
            setOffset({ x: 0, y: 0 });
          }}
          className="rounded-lg p-1.5 text-muted hover:text-ink"
        >
          <RotateCcw size={14} />
        </button>
      </div>
    </div>
  );
}
