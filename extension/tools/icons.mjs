// Draws the Deslop mark (the same shapes as the web page's SVG icon: a dark
// rounded square, a light "D" outline and an orange underline) into PNGs at
// 16, 32, 48 and 128 px. Built-ins only: shapes are rasterised with signed
// distances and 4x4 supersampling, and PNGs are written with node:zlib.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

export const ICON_SIZES = [16, 32, 48, 128];

const INK = [0x1c, 0x1a, 0x17];
const PAPER = [0xf7, 0xf5, 0xf0];
const ORANGE = [0xe8, 0x74, 0x3b];

/** Distance from p to segment ab. */
function segment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Inside a rounded square of side 32 with radius 8 (viewBox units). */
function inRoundedSquare(x, y) {
  const r = 8;
  const cx = Math.min(Math.max(x, r), 32 - r);
  const cy = Math.min(Math.max(y, r), 32 - r);
  return x >= 0 && y >= 0 && x <= 32 && y <= 32 && Math.hypot(x - cx, y - cy) <= r;
}

/** Distance to the "D" outline: M10 9 h5.5 a5.5 5.5 0 0 1 0 11 H10 z. */
function distanceToD(x, y) {
  let d = Math.min(
    segment(x, y, 10, 9, 15.5, 9),
    segment(x, y, 15.5, 20, 10, 20),
    segment(x, y, 10, 20, 10, 9),
  );
  // The right half circle centred at (15.5, 14.5), radius 5.5.
  if (x >= 15.5) d = Math.min(d, Math.abs(Math.hypot(x - 15.5, y - 14.5) - 5.5));
  else d = Math.min(d, Math.hypot(x - 15.5, y - 9), Math.hypot(x - 15.5, y - 20));
  return d;
}

/** Colour at a point in viewBox units, or null outside the square. */
function shade(x, y, size) {
  if (!inRoundedSquare(x, y)) return null;
  // Strokes are drawn a little bolder at small sizes so they survive.
  const boost = size <= 16 ? 1.35 : size <= 32 ? 1.15 : 1;
  if (segment(x, y, 8, 21.5, 24, 21.5) <= 1.5 * boost) return ORANGE;
  if (distanceToD(x, y) <= 1.3 * boost) return PAPER;
  return INK;
}

function rasterise(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const n = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const x = ((px + (sx + 0.5) / n) / size) * 32;
          const y = ((py + (sy + 0.5) / n) / size) * 32;
          const c = shade(x, y, size);
          if (!c) continue;
          r += c[0];
          g += c[1];
          b += c[2];
          a += 1;
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / a);
        rgba[i + 1] = Math.round(g / a);
        rgba[i + 2] = Math.round(b / a);
      }
      rgba[i + 3] = Math.round((a / (n * n)) * 255);
    }
  }
  return rgba;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function png(size) {
  const rgba = rasterise(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Write icons/icon-<size>.png into `dir`. */
export async function writeIcons(dir) {
  await mkdir(join(dir, 'icons'), { recursive: true });
  for (const size of ICON_SIZES) await writeFile(join(dir, 'icons', `icon-${size}.png`), png(size));
}
