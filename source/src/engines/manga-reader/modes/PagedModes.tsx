import { PageImage } from '../PageImage';
import type { Page, ReaderMode } from '../../../types';

const fitFor = (mode: ReaderMode): 'contain' | 'width' | 'height' | 'original' => {
  if (mode === 'fit-width') return 'width';
  if (mode === 'fit-height') return 'height';
  if (mode === 'original') return 'original';
  return 'contain';
};

/** Single / double / fit-width / fit-height / original share one paged surface. */
export function PagedModes({
  pages,
  index,
  mode,
  scale,
}: {
  pages: Page[];
  index: number;
  mode: ReaderMode;
  scale: number;
}) {
  const fit = fitFor(mode);

  if (mode === 'double') {
    const left = pages[index];
    const right = pages[index + 1];
    return (
      <div className="flex h-full w-full items-center justify-center gap-1 px-1" data-testid="mode-double">
        <div className="flex h-full w-1/2 items-center justify-center">
          {left ? <PageImage page={left} fit="contain" className="h-full w-full" eager /> : null}
        </div>
        <div className="flex h-full w-1/2 items-center justify-center">
          {right ? <PageImage page={right} fit="contain" className="h-full w-full" eager /> : null}
        </div>
      </div>
    );
  }

  const page = pages[index];
  if (!page) return null;
  const style =
    fit === 'width' || fit === 'original'
      ? { width: `${Math.round(scale * 100)}%`, maxWidth: fit === 'original' ? 'none' : undefined }
      : undefined;

  return (
    <div className="flex h-full w-full items-center justify-center px-1" data-testid={`mode-${mode}`}>
      <div style={style} className="flex h-full items-center justify-center">
        <PageImage page={page} fit={fit} className={fit === 'width' ? 'w-full' : 'h-full max-h-full'} eager />
      </div>
    </div>
  );
}
