import fs from 'node:fs';
import zlib from 'node:zlib';

const CRC = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([t, data])) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const c = Buffer.alloc(4); c.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, t, data, c]);
}
function writePng(path, w, h, painter) {
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = painter(x, y);
    const i = (y * w + x) * 3;
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
  }
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  fs.writeFileSync(path, Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}

const W = 900, H = 1350, m = 40, gap = 26;
function fourPanelsFor(pageNo) {
  return (x, y) => {
    const base = fourPanels(x, y);
    return [Math.max(0, base[0] - pageNo * 6), Math.max(0, base[1] - pageNo * 3), base[2]];
  };
}
function fourPanels(x, y) {
  const pw = (W - m * 2 - gap) / 2;
  const ph = (H - m * 2 - gap) / 2;
  const rects = [
    [m, m, pw, ph],
    [m + pw + gap, m, pw, ph],
    [m, m + ph + gap, pw, ph],
    [m + pw + gap, m + ph + gap, pw, ph],
  ];
  for (const [rx, ry, rw, rh] of rects) {
    if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) {
      const t = ((x * 7 + y * 13) % 60) + 70;
      return [t, t, t + 12];
    }
  }
  return [255, 255, 255];
}
for (let p = 1; p <= 8; p++) writePng(`tests/fixtures/page-${String(p).padStart(3, '0')}.png`, W, H, fourPanelsFor(p));
writePng('tests/fixtures/page-001-copy.png', W, H, fourPanelsFor(1));
// a second, visually different set so a later import is not all duplicates
for (let p = 1; p <= 4; p++) {
  writePng(`tests/fixtures/alt-${String(p).padStart(3, '0')}.png`, W, H, (x, y) => {
    const [r, g, b] = fourPanelsFor(p + 20)(x, y);
    return [Math.min(255, r + 30), g, Math.max(0, b - 20)];
  });
}
fs.writeFileSync('tests/fixtures/page-005.jpg', Buffer.from('not really a jpeg'));
console.log('fixtures ready');
