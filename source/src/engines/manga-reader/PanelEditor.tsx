import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, ScanLine, Trash2, X, Check } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useI18n } from '../../app/i18n';
import { db, newId } from '../../database/db';
import { detectPanels, useMediaUrl } from '../../services/storage/media';
import type { Page, PanelRect } from '../../types';

type DragMode =
  | { kind: 'move'; id: string; startX: number; startY: number; orig: PanelRect }
  | { kind: 'resize'; id: string; corner: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; orig: PanelRect }
  | null;

/**
 * Manual panel correction (§4). Automatic detection is never trusted blindly:
 * a person can move, resize, add or drop a rectangle, or go back to the full image.
 */
export function PanelEditor({
  page,
  open,
  onClose,
  onSaved,
}: {
  page: Page;
  open: boolean;
  onClose: () => void;
  onSaved: (panels: PanelRect[] | undefined) => void;
}) {
  const { t } = useI18n();
  const url = useMediaUrl(page.mediaId);
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [panels, setPanels] = useState<PanelRect[]>(page.panels ?? []);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragMode>(null);
  const [busy, setBusy] = useState(false);
  const [rect, setRect] = useState({ left: 0, top: 0, width: 0, height: 0 });

  useEffect(() => {
    setPanels(page.panels ?? []);
    setSelected(null);
  }, [page.id, page.panels, open]);

  const measure = useCallback(() => {
    const img = imgRef.current;
    const parent = boxRef.current;
    if (!img || !parent) return;
    const r = img.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    setRect({ left: r.left - p.left, top: r.top - p.top, width: r.width, height: r.height });
  }, []);

  useEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, url, measure]);

  const toSource = (clientX: number, clientY: number) => {
    const parent = boxRef.current?.getBoundingClientRect();
    if (!parent || !rect.width || !rect.height) return { x: 0, y: 0 };
    const x = ((clientX - parent.left - rect.left) / rect.width) * page.width;
    const y = ((clientY - parent.top - rect.top) / rect.height) * page.height;
    return { x: Math.max(0, Math.min(page.width, x)), y: Math.max(0, Math.min(page.height, y)) };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toSource(e.clientX, e.clientY);
    setPanels((prev) =>
      prev.map((panel) => {
        if (panel.id !== drag.id) return panel;
        if (drag.kind === 'move') {
          const dx = p.x - drag.startX;
          const dy = p.y - drag.startY;
          const x = Math.max(0, Math.min(page.width - panel.w, drag.orig.x + dx));
          const y = Math.max(0, Math.min(page.height - panel.h, drag.orig.y + dy));
          return { ...panel, x, y };
        }
        const o = drag.orig;
        let { x, y, w, h } = o;
        if (drag.corner === 'se') {
          w = Math.max(40, p.x - o.x);
          h = Math.max(40, p.y - o.y);
        } else if (drag.corner === 'nw') {
          x = Math.min(o.x + o.w - 40, p.x);
          y = Math.min(o.y + o.h - 40, p.y);
          w = o.x + o.w - x;
          h = o.y + o.h - y;
        } else if (drag.corner === 'ne') {
          y = Math.min(o.y + o.h - 40, p.y);
          w = Math.max(40, p.x - o.x);
          h = o.y + o.h - y;
        } else {
          x = Math.min(o.x + o.w - 40, p.x);
          w = o.x + o.w - x;
          h = Math.max(40, p.y - o.y);
        }
        return { ...panel, x, y, w, h };
      }),
    );
  };

  const addPanel = () => {
    const panel: PanelRect = {
      id: newId('panel'),
      x: Math.round(page.width * 0.1),
      y: Math.round(page.height * 0.1),
      w: Math.round(page.width * 0.4),
      h: Math.round(page.height * 0.3),
      order: panels.length,
      manual: true,
    };
    setPanels((prev) => [...prev, panel]);
    setSelected(panel.id);
  };

  const autoDetect = async () => {
    setBusy(true);
    try {
      const media = await db.media_files.get(page.mediaId);
      if (media) {
        const result = await detectPanels(media.blob);
        setPanels(result.panels);
      }
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const ordered = panels.map((p, i) => ({ ...p, order: i, manual: true }));
    await db.pages.update(page.id, { panels: ordered.length ? ordered : undefined, panelsManual: true });
    onSaved(ordered.length ? ordered : undefined);
    onClose();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-bg/98">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-ink">{t('reader.editPanels')}</div>
          <div className="truncate text-[11px] text-muted">{t('reader.panelHint')}</div>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={addPanel}>
            {t('common.add')}
          </Button>
          <Button size="sm" variant="secondary" icon={<ScanLine size={13} />} onClick={autoDetect} loading={busy}>
            {t('reader.detectPanels')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 size={13} />}
            onClick={() => {
              setPanels([]);
              setSelected(null);
            }}
          >
            {t('reader.keepFull')}
          </Button>
        </div>
      </div>

      <div
        ref={boxRef}
        className="relative flex flex-1 items-center justify-center overflow-hidden p-2"
        onPointerMove={onPointerMove}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {url ? (
          <div className="relative inline-block">
            <img
              ref={imgRef}
              src={url}
              alt=""
              onLoad={measure}
              className="max-h-[calc(100vh-150px)] w-auto select-none object-contain"
              draggable={false}
            />
            <div className="pointer-events-none absolute" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
              {panels.map((panel, i) => {
                const left = (panel.x / page.width) * rect.width;
                const top = (panel.y / page.height) * rect.height;
                const w = (panel.w / page.width) * rect.width;
                const h = (panel.h / page.height) * rect.height;
                return (
                  <div
                    key={panel.id}
                    className={`pointer-events-auto absolute cursor-move border-2 ${
                      selected === panel.id ? 'border-primaryLight bg-primary/10' : 'border-white/60 bg-white/5'
                    }`}
                    style={{ left, top, width: w, height: h }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelected(panel.id);
                      const p = toSource(e.clientX, e.clientY);
                      setDrag({ kind: 'move', id: panel.id, startX: p.x, startY: p.y, orig: panel });
                    }}
                  >
                    <span className="absolute -top-5 start-0 rounded bg-bg/90 px-1 text-[10px] text-muted">{i + 1}</span>
                    {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                      <span
                        key={corner}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelected(panel.id);
                          const p = toSource(e.clientX, e.clientY);
                          setDrag({ kind: 'resize', id: panel.id, corner, startX: p.x, startY: p.y, orig: panel });
                        }}
                        className="absolute h-3 w-3 rounded-full border border-bg bg-primaryLight"
                        style={{
                          left: corner.includes('w') ? -6 : undefined,
                          right: corner.includes('e') ? -6 : undefined,
                          top: corner.includes('n') ? -6 : undefined,
                          bottom: corner.includes('s') ? -6 : undefined,
                          cursor: `${corner}-resize`,
                        }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
        <div className="flex items-center gap-2 text-[11px] text-muted">
          {panels.length ? t('reader.panelCount', { n: panels.length }) : t('reader.noPanels')}
          {selected ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-lg border border-danger/40 px-2 py-1 text-danger"
              onClick={() => {
                setPanels((prev) => prev.filter((p) => p.id !== selected));
                setSelected(null);
              }}
            >
              <X size={12} />
              {t('common.delete')}
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<Check size={14} />} onClick={save} data-testid="panel-save">
            {t('common.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
