import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { db } from '../../database/db';
import type { Page, PanelRect } from '../../types';

/**
 * Shows one detected panel, cropped from the original page image.
 * The source image is never altered: the crop is only a view of it (§4).
 * Sizing is measured, so the crop is exact at any container size.
 */
export function PanelCrop({
  page,
  panel,
  className,
  zoom = 1,
}: {
  page: Page;
  panel: PanelRect;
  className?: string;
  zoom?: number;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let alive = true;
    let created: string | null = null;
    db.media_files.get(page.mediaId).then((media) => {
      if (!alive || !media) return;
      created = URL.createObjectURL(media.blob);
      setUrl(created);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [page.mediaId]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ w: rect.width, h: rect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = box.w && box.h ? Math.min(box.w / panel.w, box.h / panel.h) * zoom : 0;
  const imgW = page.width * scale;
  const imgH = page.height * scale;
  const left = -panel.x * scale + (box.w - panel.w * scale) / 2;
  const top = -panel.y * scale + (box.h - panel.h * scale) / 2;

  return (
    <div ref={ref} className={className} style={{ position: 'relative', overflow: 'hidden' }}>
      {url && scale ? (
        <img
          src={url}
          alt=""
          draggable={false}
          style={{ position: 'absolute', width: imgW, height: imgH, left, top, maxWidth: 'none' }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Loader2 size={16} className="animate-spin text-muted" />
        </div>
      )}
    </div>
  );
}
