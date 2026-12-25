import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The panel detector ships inside the image worker (a self-contained script, so it
 * can be inlined into a single-file build). These tests evaluate that exact source
 * text and drive its pure detection function with synthetic pages.
 */
const source = readFileSync(resolve(__dirname, '../../src/services/storage/image-worker.js'), 'utf8');
const factory = new Function('self', `${source}\nreturn { detectPanels };`) as (self: unknown) => {
  detectPanels: (
    gray: Uint8Array,
    w: number,
    h: number,
  ) => { panels: Array<{ x: number; y: number; w: number; h: number; order: number }>; reason: string };
};
const { detectPanels } = factory({});

function page(w: number, h: number, rects: Array<[number, number, number, number]>, ink = 60) {
  const gray = new Uint8Array(w * h).fill(255);
  for (const [x, y, rw, rh] of rects) {
    for (let yy = y; yy < y + rh; yy++) {
      for (let xx = x; xx < x + rw; xx++) {
        // textured art, not a flat block: alternate tone so it is not mistaken for background
        gray[yy * w + xx] = ink + ((xx * 7 + yy * 13) % 40);
      }
    }
  }
  return gray;
}

describe('panel detection', () => {
  it('finds four panels on a clean 2x2 page, in reading order', () => {
    const w = 600;
    const h = 900;
    const m = 30;
    const gap = 30;
    const pw = (w - m * 2 - gap) / 2;
    const ph = (h - m * 2 - gap) / 2;
    const rects: Array<[number, number, number, number]> = [
      [m, m, pw, ph],
      [m + pw + gap, m, pw, ph],
      [m, m + ph + gap, pw, ph],
      [m + pw + gap, m + ph + gap, pw, ph],
    ];
    const result = detectPanels(page(w, h, rects), w, h);
    expect(result.panels).toHaveLength(4);
    // first panel is the top-right one (manga order), then top-left
    expect(result.panels[0].x).toBeGreaterThan(result.panels[1].x);
    expect(result.panels[0].y).toBeLessThan(result.panels[2].y);
  });

  it('returns no panels for a full-bleed splash page', () => {
    const w = 600;
    const h = 900;
    const result = detectPanels(page(w, h, [[10, 10, w - 20, h - 20]]), w, h);
    expect(result.panels).toHaveLength(0);
  });

  it('returns no panels when the page is blank (nothing to split)', () => {
    const w = 600;
    const h = 900;
    const result = detectPanels(new Uint8Array(w * h).fill(255), w, h);
    expect(result.panels).toHaveLength(0);
  });

  it('never treats a small text strip as its own panel', () => {
    const w = 600;
    const h = 900;
    // one big panel, then a thin narration strip below the gutter
    const rects: Array<[number, number, number, number]> = [
      [30, 30, w - 60, 700],
      [30, 760, w - 60, 24],
    ];
    const result = detectPanels(page(w, h, rects), w, h);
    for (const panel of result.panels) {
      expect(panel.h).toBeGreaterThan(h * 0.06);
    }
  });
});
