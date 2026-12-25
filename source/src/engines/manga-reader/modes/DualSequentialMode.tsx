import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { PageImage } from '../PageImage';
import { PanelCrop } from '../PanelCrop';
import { useI18n } from '../../../app/i18n';
import type { Page, PanelRect } from '../../../types';

export interface ReaderCell {
  pageIndex: number;
  panel?: PanelRect;
}

/**
 * Two independent panes. Each pane owns its image source, current image, loading
 * state, zoom and error handling; only the sequence is shared (§4).
 */
export function DualSequentialMode({
  pages,
  cells,
  a,
  b,
  rightFirst,
  active,
}: {
  pages: Page[];
  cells: ReaderCell[];
  a: number;
  b: number;
  rightFirst: boolean;
  active: 'A' | 'B';
}) {
  const paneA = <Pane key="A" label="A" cell={cells[a]} pages={pages} isActive={active === 'A'} />;
  const paneB = <Pane key="B" label="B" cell={cells[b]} pages={pages} isActive={active === 'B'} />;

  return (
    <div className="flex h-full w-full gap-1 p-1" dir="ltr" data-testid="mode-dual">
      {rightFirst ? [paneB, paneA] : [paneA, paneB]}
    </div>
  );
}

function Pane({
  label,
  cell,
  pages,
  isActive,
}: {
  label: string;
  cell?: ReaderCell;
  pages: Page[];
  isActive: boolean;
}) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);
  const page = cell ? pages[cell.pageIndex] : undefined;

  return (
    <div
      className={`relative flex h-full w-1/2 flex-col overflow-hidden rounded-lg border ${
        isActive ? 'border-primary/60' : 'border-line/60'
      } bg-bg`}
      data-testid={`dual-pane-${label}`}
    >
      <div className="flex items-center justify-between gap-1 border-b border-line/60 px-2 py-1">
        <span className="text-[10px] uppercase tracking-wide text-muted">
          {label === 'A' ? t('reader.dualLeft') : t('reader.dualRight')}
        </span>
        <span className="text-[10px] text-muted" data-testid={`dual-${label}-page`}>
          {cell ? `${t('reader.page')} ${cell.pageIndex + 1}${cell.panel ? ` · ${t('reader.panels')}` : ''}` : '—'}
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        {page ? (
          cell?.panel ? (
            <PanelCrop page={page} panel={cell.panel} className="h-full w-full" zoom={zoom} />
          ) : (
            <PageImage page={page} fit="contain" className="h-full w-full" eager />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-[11px] text-muted">{t('reader.endOfChapter')}</div>
        )}
      </div>
      <div className="flex items-center justify-center gap-1 border-t border-line/60 py-1">
        <button
          type="button"
          aria-label={t('reader.zoomOut')}
          onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
          className="rounded p-1 text-muted hover:text-ink"
        >
          <Minus size={13} />
        </button>
        <span className="text-[10px] text-muted">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          aria-label={t('reader.zoomIn')}
          onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
          className="rounded p-1 text-muted hover:text-ink"
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}
