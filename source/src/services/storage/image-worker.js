/* KIRA Universe image worker.
 * Runs off the main thread: decoding, thumbnails and panel detection.
 * Panel detection is deliberately conservative: when the page does not clearly
 * separate into panels it returns an empty list and the reader shows the full image.
 */

const BG_TOL = 22;
const ROW_GUTTER_RATIO = 0.965;
const MIN_GUTTER_RUN = 0.006;
const MIN_PANEL_AREA = 0.045;
const MAX_PANELS = 8;

let BG = 255;

function luminance(data, i) {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
}

/**
 * The page background is not always the dominant colour: dense art can cover most of
 * a page while the gutters stay paper-white. So we return candidates and let the
 * caller try each one, instead of trusting a single histogram mode.
 */
function backgroundCandidates(gray) {
  const hist = new Array(32).fill(0);
  for (let i = 0; i < gray.length; i++) hist[Math.min(31, gray[i] >> 3)]++;
  const out = [];
  let mode = 0;
  for (let i = 1; i < 32; i++) if (hist[i] > hist[mode]) mode = i;
  out.push(Math.min(255, mode * 8 + 4));
  let bright = -1;
  let brightCount = 0;
  for (let i = 31; i >= 16; i--) {
    if (hist[i] > brightCount) {
      brightCount = hist[i];
      bright = i;
    }
  }
  if (bright >= 0 && brightCount > gray.length * 0.01) {
    const value = Math.min(255, bright * 8 + 4);
    if (!out.includes(value)) out.push(value);
  }
  let dark = -1;
  let darkCount = 0;
  for (let i = 0; i <= 3; i++) {
    if (hist[i] > darkCount) {
      darkCount = hist[i];
      dark = i;
    }
  }
  if (dark >= 0 && darkCount > gray.length * 0.01) {
    const value = Math.min(255, dark * 8 + 4);
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function profile(gray, w, h, x0, x1, y0, y1, axis) {
  const out = [];
  const n = axis === 'row' ? y1 - y0 : x1 - x0;
  const m = axis === 'row' ? x1 - x0 : y1 - y0;
  for (let a = 0; a < n; a++) {
    let near = 0;
    let sum = 0;
    let sumSq = 0;
    for (let b = 0; b < m; b++) {
      const x = axis === 'row' ? x0 + b : x0 + a;
      const y = axis === 'row' ? y0 + a : y0 + b;
      const v = gray[y * w + x];
      sum += v;
      sumSq += v * v;
      if (Math.abs(v - BG) <= BG_TOL) near++;
    }
    const mean = sum / m;
    const sd = Math.sqrt(Math.max(0, sumSq / m - mean * mean));
    out.push({ near: near / m, sd, mean });
  }
  return out;
}

function runs(flags, minLen) {
  const out = [];
  let start = -1;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= minLen) out.push([start, i]);
      start = -1;
    }
  }
  if (start >= 0 && flags.length - start >= minLen) out.push([start, flags.length]);
  return out;
}

function bandsFrom(separators, total, edge) {
  const bands = [];
  let cursor = 0;
  for (const [s, e] of separators) {
    if (s > cursor + edge) bands.push([cursor, s]);
    cursor = e;
  }
  if (total - cursor > edge) bands.push([cursor, total]);
  return bands;
}

function splitWithBackground(gray, w, h, background) {
  BG = background;
  const edgeX = Math.max(2, Math.round(w * 0.008));
  const edgeY = Math.max(2, Math.round(h * 0.008));

  const rows = profile(gray, w, h, 0, w, 0, h, 'row');
  const rowFlags = rows.map((r) => r.near >= ROW_GUTTER_RATIO || (r.sd < 3.5 && Math.abs(r.mean - BG) < 26));
  const rowSep = runs(rowFlags, Math.max(2, Math.round(h * MIN_GUTTER_RUN)));

  let coverSum = 0;
  let coverCount = 0;
  for (const [s, e] of rowSep) {
    const mid = Math.floor((s + e) / 2);
    coverSum += rows[mid].near;
    coverCount++;
  }

  const bands = bandsFrom(rowSep, h, edgeY);
  if (!bands.length) return { panels: [], reason: 'no-bands' };

  const rects = [];
  for (const [by0, by1] of bands) {
    if (by1 - by0 < h * 0.05) continue;
    const cols = profile(gray, w, h, 0, w, by0, by1, 'col');
    const colFlags = cols.map((c) => c.near >= ROW_GUTTER_RATIO || (c.sd < 3.5 && Math.abs(c.mean - BG) < 26));
    const colSep = runs(colFlags, Math.max(2, Math.round(w * MIN_GUTTER_RUN)));
    for (const [s, e] of colSep) {
      const mid = Math.floor((s + e) / 2);
      coverSum += cols[mid].near;
      coverCount++;
    }
    const bandsX = bandsFrom(colSep, w, edgeX);
    for (const [bx0, bx1] of bandsX) {
      if (bx1 - bx0 < w * 0.04) continue;
      rects.push({ x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 });
    }
  }

  if (rects.length < 2) return { panels: [], reason: 'single-region' };

  const pageArea = w * h;
  const kept = [];
  for (const r of rects) {
    const area = (r.w * r.h) / pageArea;
    const thin = r.w < w * 0.08 || r.h < h * 0.06;
    if (area < MIN_PANEL_AREA || thin) {
      const host = kept[kept.length - 1] || kept[0];
      if (host) {
        const x0 = Math.min(host.x, r.x);
        const y0 = Math.min(host.y, r.y);
        const x1 = Math.max(host.x + host.w, r.x + r.w);
        const y1 = Math.max(host.y + host.h, r.y + r.h);
        host.x = x0;
        host.y = y0;
        host.w = x1 - x0;
        host.h = y1 - y0;
      }
      continue;
    }
    kept.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  }

  if (kept.length < 2 || kept.length > MAX_PANELS) {
    return { panels: [], reason: kept.length < 2 ? 'merged-away' : 'too-many' };
  }
  const biggest = Math.max.apply(
    null,
    kept.map((r) => (r.w * r.h) / pageArea),
  );
  if (biggest > 0.9) return { panels: [], reason: 'no-real-split' };

  const coverage = coverCount ? coverSum / coverCount : 1;
  if (coverage < 0.88) return { panels: [], reason: 'low-confidence' };

  const sorted = kept
    .slice()
    .sort((a, b) => (Math.abs(a.y - b.y) > h * 0.03 ? a.y - b.y : b.x - a.x));
  return {
    panels: sorted.map((r, i) => ({ x: r.x, y: r.y, w: r.w, h: r.h, order: i })),
    reason: 'ok',
    confidence: coverage,
  };
}

/** Tries each plausible page background and keeps the most convincing split. */
function detectPanels(gray, w, h) {
  let best = { panels: [], reason: 'no-background', confidence: 0 };
  for (const candidate of backgroundCandidates(gray)) {
    const result = splitWithBackground(gray, w, h, candidate);
    if (result.panels.length > best.panels.length) best = result;
    else if (result.panels.length === best.panels.length && result.panels.length && result.confidence > best.confidence) best = result;
  }
  return best;
}

async function downscale(bitmap, maxDim) {
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  return { canvas, ctx, w, h, scale };
}

async function handle(msg) {
  if (msg.type === 'inspect') {
    const bmp = await createImageBitmap(msg.blob);
    const res = { type: 'inspect', ok: true, width: bmp.width, height: bmp.height };
    bmp.close();
    return res;
  }
  if (msg.type === 'thumb') {
    const bmp = await createImageBitmap(msg.blob);
    const { canvas } = await downscale(bmp, msg.maxDim || 480);
    bmp.close();
    const out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
    return { type: 'thumb', blob: out };
  }
  if (msg.type === 'panels') {
    const bmp = await createImageBitmap(msg.blob);
    const full = { width: bmp.width, height: bmp.height };
    const d = await downscale(bmp, 760);
    const data = d.ctx.getImageData(0, 0, d.w, d.h).data;
    const gray = new Uint8Array(d.w * d.h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = luminance(data, p);
    const result = detectPanels(gray, d.w, d.h);
    bmp.close();
    const panels = result.panels.map((p) => ({
      x: Math.round(p.x / d.scale),
      y: Math.round(p.y / d.scale),
      w: Math.round(p.w / d.scale),
      h: Math.round(p.h / d.scale),
      order: p.order,
    }));
    return {
      type: 'panels',
      panels,
      reason: result.reason,
      confidence: result.confidence || 0,
      width: full.width,
      height: full.height,
    };
  }
  throw new Error('unknown message ' + msg.type);
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const id = msg.id;
  try {
    const result = await handle(msg);
    const transfer = result.blob ? [result.blob] : [];
    self.postMessage(Object.assign({ id, ok: true }, result), transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
