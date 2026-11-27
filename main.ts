// The World in One Image — Thursday 26 November 2026.
//
// Entry for the make.fun bounty "Sum up 26 November's world news in one
// image". This program draws a one-page newspaper poster of the day's news
// entirely by itself: its own raster canvas, its own stroke typeface, its
// own PNG encoder. Node 22, standard library only, no network, no assets,
// fully deterministic — every run writes the same bytes to
// /output/entry.png (or $MAKEFUN_OUTPUT_DIR/entry.png when run locally).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Raster canvas, drawn at 2x and box-downsampled for anti-aliasing.
// All drawing coordinates are in final-image pixels; SS is the supersample.
// ---------------------------------------------------------------------------

const W = 1024;
const H = 1024;
const SS = 2;
const RW = W * SS;
const RH = H * SS;

type RGB = [number, number, number];

const px = new Uint8Array(RW * RH * 3);

function blend(i: number, c: RGB, a: number): void {
  if (a <= 0) return;
  if (a >= 1) {
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
  } else {
    px[i] = Math.round(px[i] + (c[0] - px[i]) * a);
    px[i + 1] = Math.round(px[i + 1] + (c[1] - px[i + 1]) * a);
    px[i + 2] = Math.round(px[i + 2] + (c[2] - px[i + 2]) * a);
  }
}

function fillAll(c: RGB): void {
  for (let i = 0; i < px.length; i += 3) {
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2];
  }
}

// Axis-aligned rectangle; edges get exact fractional coverage.
function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = x * SS, y0 = y * SS, x1 = (x + w) * SS, y1 = (y + h) * SS;
  const ix0 = Math.max(0, Math.floor(x0)), iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(RW - 1, Math.ceil(x1) - 1), iy1 = Math.min(RH - 1, Math.ceil(y1) - 1);
  for (let j = iy0; j <= iy1; j++) {
    const cy = Math.min(y1, j + 1) - Math.max(y0, j);
    if (cy <= 0) continue;
    for (let i = ix0; i <= ix1; i++) {
      const cx = Math.min(x1, i + 1) - Math.max(x0, i);
      if (cx <= 0) continue;
      blend((j * RW + i) * 3, c, cx * cy);
    }
  }
}

// Thick line segment with round caps, distance-based coverage.
function seg(x1: number, y1: number, x2: number, y2: number, wdt: number, c: RGB): void {
  const ax = x1 * SS, ay = y1 * SS, bx = x2 * SS, by = y2 * SS;
  const r = (wdt * SS) / 2;
  const ix0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
  const iy0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
  const ix1 = Math.min(RW - 1, Math.ceil(Math.max(ax, bx) + r + 1));
  const iy1 = Math.min(RH - 1, Math.ceil(Math.max(ay, by) + r + 1));
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  for (let j = iy0; j <= iy1; j++) {
    const cy = j + 0.5;
    for (let i = ix0; i <= ix1; i++) {
      const cx = i + 0.5;
      let t = len2 === 0 ? 0 : ((cx - ax) * dx + (cy - ay) * dy) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * dx - cx, ey = ay + t * dy - cy;
      const d = Math.sqrt(ex * ex + ey * ey);
      const a = r + 0.5 - d;
      if (a > 0) blend((j * RW + i) * 3, c, a > 1 ? 1 : a);
    }
  }
}

function polyline(pts: number[][], wdt: number, c: RGB): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wdt, c);
  }
}

// Filled circle (soft edge).
function disc(cx: number, cy: number, r: number, c: RGB): void {
  const ccx = cx * SS, ccy = cy * SS, rr = r * SS;
  const ix0 = Math.max(0, Math.floor(ccx - rr - 1)), iy0 = Math.max(0, Math.floor(ccy - rr - 1));
  const ix1 = Math.min(RW - 1, Math.ceil(ccx + rr + 1)), iy1 = Math.min(RH - 1, Math.ceil(ccy + rr + 1));
  for (let j = iy0; j <= iy1; j++) {
    for (let i = ix0; i <= ix1; i++) {
      const ex = i + 0.5 - ccx, ey = j + 0.5 - ccy;
      const a = rr + 0.5 - Math.sqrt(ex * ex + ey * ey);
      if (a > 0) blend((j * RW + i) * 3, c, a > 1 ? 1 : a);
    }
  }
}

// Filled polygon, even-odd at pixel centres (supersampling softens edges).
function fillPoly(pts: number[][], c: RGB): void {
  const sp = pts.map((p) => [p[0] * SS, p[1] * SS]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of sp) {
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
  }
  const ix0 = Math.max(0, Math.floor(minX)), iy0 = Math.max(0, Math.floor(minY));
  const ix1 = Math.min(RW - 1, Math.ceil(maxX) - 1), iy1 = Math.min(RH - 1, Math.ceil(maxY) - 1);
  const n = sp.length;
  for (let j = iy0; j <= iy1; j++) {
    const cy = j + 0.5;
    for (let i = ix0; i <= ix1; i++) {
      const cx = i + 0.5;
      let inside = false;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const xa = sp[a][0], ya = sp[a][1], xb = sp[b][0], yb = sp[b][1];
        if ((ya > cy) !== (yb > cy) && cx < ((xb - xa) * (cy - ya)) / (yb - ya) + xa) {
          inside = !inside;
        }
      }
      if (inside) blend((j * RW + i) * 3, c, 1);
    }
  }
}

// Box downsample 2x -> final RGB buffer.
function downsample(): Uint8Array {
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * RW + (x * SS + dx)) * 3;
          r += px[i]; g += px[i + 1]; b += px[i + 2];
        }
      }
      const n = SS * SS;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// PNG encoder: hand-rolled CRC32, zlib deflate from the standard library.
// ---------------------------------------------------------------------------

const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    Buffer.from(rgb.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Stroke typeface, designed for this poster on a 14-unit cap grid
// (y = 0 cap top, y = 14 baseline, descenders to y = 17.5, x-height at y = 5).
// Each glyph: a width in units and strokes of "x,y" points joined by spaces,
// strokes separated by ";". Round glyphs are generated as ellipse polylines.
// ---------------------------------------------------------------------------

type Glyph = { w: number; s: string };

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  const pts: string[] = [];
  const N = 20;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * Math.PI * 2;
    pts.push((cx + rx * Math.cos(t)).toFixed(2) + ',' + (cy + ry * Math.sin(t)).toFixed(2));
  }
  return pts.join(' ');
}

const GLYPHS: Record<string, Glyph> = {
  'A': { w: 10, s: '0,14 5,0 10,14;2.6,9.2 7.4,9.2' },
  'B': { w: 9.5, s: '1.2,0 1.2,14;1.2,0 5.8,0 8,1.8 8,4.6 5.8,6.8 1.2,6.8;1.2,6.8 6.4,6.8 8.8,9 8.8,11.6 6.4,14 1.2,14' },
  'C': { w: 9.5, s: '9.2,3.2 6.4,0.6 3.4,0.6 1.2,3.2 1.2,10.8 3.4,13.4 6.4,13.4 9.2,10.8' },
  'D': { w: 10, s: '1.2,0 1.2,14;1.2,0 5.6,0 8.6,3 8.6,11 5.6,14 1.2,14' },
  'E': { w: 9, s: '8.8,0 1.2,0 1.2,14 8.8,14;1.2,7 6.8,7' },
  'F': { w: 8.5, s: '8.8,0 1.2,0 1.2,14;1.2,7 6.4,7' },
  'G': { w: 10, s: '9.4,4.2 6.8,0.8 3.6,0.6 1.2,3.4 1.2,10.6 3.6,13.4 6.8,13.4 9.4,11 9.4,8.2 5.6,8.2' },
  'H': { w: 10, s: '1.2,0 1.2,14;8.8,0 8.8,14;1.2,7 8.8,7' },
  'I': { w: 4, s: '2,0 2,14;0.2,0 3.8,0;0.2,14 3.8,14' },
  'J': { w: 8, s: '7.6,0 7.6,10.8 5.8,13.4 3,13.4 1.2,11' },
  'K': { w: 9.5, s: '1.2,0 1.2,14;8.8,0 1.8,7.4;3.2,5.9 8.8,14' },
  'L': { w: 8.5, s: '1.2,0 1.2,14 8.8,14' },
  'M': { w: 12.5, s: '0.6,14 0.6,0 6.2,8.4 11.9,0 11.9,14' },
  'N': { w: 10, s: '1.2,14 1.2,0 8.8,14 8.8,0' },
  'O': { w: 10.5, s: ellipse(5.25, 7, 4.4, 6.9) },
  'P': { w: 9.5, s: '1.2,14 1.2,0 6.2,0 8.8,2.2 8.8,5.6 6.2,8 1.2,8' },
  'Q': { w: 10.5, s: ellipse(5.25, 7, 4.4, 6.9) + ';6.2,10.2 10.2,14.4' },
  'R': { w: 9.5, s: '1.2,14 1.2,0 6.2,0 8.8,2.2 8.8,5.6 6.2,8 1.2,8;5.2,8 9.2,14' },
  'S': { w: 9, s: '8.8,2.6 6.2,0.6 3.2,0.9 1.4,3.4 3,6.4 6.8,7.4 8.6,9.9 7.2,12.9 3.6,13.7 1.2,11.6' },
  'T': { w: 9.5, s: '0.4,0 9.1,0;4.75,0 4.75,14' },
  'U': { w: 10, s: '1.2,0 1.2,10.4 3.2,13.4 6.8,13.4 8.8,10.4 8.8,0' },
  'V': { w: 10, s: '0.4,0 5,14 9.6,0' },
  'W': { w: 13.5, s: '0.2,0 2.2,14 6.7,4.8 11.2,14 13.3,0' },
  'X': { w: 9.5, s: '1,0 8.5,14;8.5,0 1,14' },
  'Y': { w: 10, s: '0.4,0 5,6.6 9.6,0;5,6.6 5,14' },
  'Z': { w: 9.5, s: '1,0 8.8,0 1,14 8.8,14' },
  'a': { w: 9.5, s: '8.6,5 8.6,14;8.6,7.2 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.6 3.2,13.8 6.2,13.8 8.6,11.6' },
  'b': { w: 9.5, s: '1.2,0 1.2,14;1.2,7.4 3.2,5.2 6,5.2 8.4,7.6 8.4,11.6 6,13.8 3.2,13.8 1.2,11.6' },
  'c': { w: 8.5, s: '8.4,6.6 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.6 3.2,13.8 6.2,13.8 8.4,12.4' },
  'd': { w: 9.5, s: '8.6,0 8.6,14;8.6,7.2 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.6 3.2,13.8 6.2,13.8 8.6,11.6' },
  'e': { w: 9, s: '1.2,9.6 8.6,9.6 8.4,7.2 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.8 3.2,13.8 6.4,13.8 8.6,12.2' },
  'f': { w: 6, s: '3.4,14 3.4,3.2 4.6,0.9 7.4,0.6;1.2,5.4 6.4,5.4' },
  'g': { w: 9.5, s: '8.6,5 8.6,13.2 6.8,16.6 3.4,17 1.4,15.2;8.6,7.2 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.4 3.2,13.6 6.2,13.6 8.6,11.4' },
  'h': { w: 9.5, s: '1.2,0 1.2,14;1.2,8.2 3.2,5.4 6,5.2 8.4,7.4 8.4,14' },
  'i': { w: 4, s: '2,5 2,14' },
  'j': { w: 5, s: '3.4,5 3.4,14.4 2.2,16.8 0.4,16.4' },
  'k': { w: 9, s: '1.2,0 1.2,14;8.2,5 2,10.2;3.4,8.6 8.6,14' },
  'l': { w: 4, s: '2,0 2,14' },
  'm': { w: 13.5, s: '1,14 1,5;1,8.2 3.2,5.4 5.8,5.4 7,7.6 7,14;7,8.2 9.2,5.4 11.8,5.4 13,7.6 13,14' },
  'n': { w: 9.5, s: '1.2,14 1.2,5;1.2,8.2 3.2,5.4 6,5.2 8.4,7.4 8.4,14' },
  'o': { w: 9.5, s: ellipse(4.75, 9.6, 3.9, 4.5) },
  'p': { w: 9.5, s: '1.2,17.4 1.2,5;1.2,7.2 3.2,5.2 6,5.2 8.4,7.6 8.4,11.2 6,13.4 3.2,13.4 1.2,11.4' },
  'q': { w: 9.5, s: '8.6,5 8.6,17.4;8.6,7.2 6.2,5.2 3.2,5.2 1.2,7.6 1.2,11.4 3.2,13.6 6.2,13.6 8.6,11.4' },
  'r': { w: 7, s: '1.2,14 1.2,5;1.2,8.6 3.2,5.5 6.4,5.3 8.2,6.6' },
  's': { w: 8.5, s: '8.3,6.6 6,5.2 3.2,5.4 1.5,7.2 3.1,9.4 6.4,10.1 8.2,11.9 6.4,13.8 3.1,13.9 1.3,12.4' },
  't': { w: 6.5, s: '3.4,1.6 3.4,11.8 5.2,13.8 8,13.6;1.2,5.4 7.6,5.4' },
  'u': { w: 9.5, s: '1.2,5 1.2,11.4 3.2,13.8 6,13.8 8.4,11 8.4,5;8.4,11 8.4,14' },
  'v': { w: 9.5, s: '0.6,5 4.75,14 8.9,5' },
  'w': { w: 12.5, s: '0.4,5 2.4,14 6.2,6.8 10.1,14 12.1,5' },
  'x': { w: 9.5, s: '1,5 8.5,14;8.5,5 1,14' },
  'y': { w: 9.5, s: '0.6,5 4.8,12.6 8.9,5;4.8,12.6 3.2,16.6 1,17.2' },
  'z': { w: 8.5, s: '1.4,5 8.2,5 1.4,14 8.2,14' },
  '0': { w: 9.5, s: ellipse(4.75, 7, 4, 6.9) },
  '1': { w: 9, s: '2.6,3.4 6.2,0 6.2,14;2.4,14 9,14' },
  '2': { w: 9.5, s: '1.4,3.2 3,0.8 6.4,0.6 8.7,2.6 8.4,5.6 1,14 9.2,14' },
  '3': { w: 9.5, s: '1.8,2.2 4,0.6 7,0.9 8.6,3.4 6.6,6.7 3.6,7;3.6,7 7,7.2 8.8,9.9 7.2,13.2 3.8,13.7 1.6,11.6' },
  '4': { w: 10, s: '6.8,14 6.8,0 1.2,9.6 9.6,9.6' },
  '5': { w: 9.5, s: '8.6,0.6 2.6,0.6 2.1,6.2 4.6,4.9 7.6,5.6 8.9,8.6 7.6,12.4 4.2,13.9 1.6,12' },
  '6': { w: 9.5, s: '8.2,2.2 5.6,0.8 3.1,2.6 1.6,6.2 1.6,11 3.6,13.7 6.6,13.7 8.8,11.4 8.4,8.2 6,6.4 3.2,6.9 1.7,9.2' },
  '7': { w: 9.5, s: '1.4,0.6 9.2,0.6 4.2,14' },
  '8': { w: 9.5, s: ellipse(4.75, 3.9, 3.3, 3.8) + ';' + ellipse(4.75, 10.4, 3.9, 3.9) },
  '9': { w: 9.5, s: '1.4,11.8 3.9,13.2 6.9,11.4 8.4,7.8 8.4,3 6.4,0.3 3.4,0.3 1.2,2.6 1.6,5.8 4,7.6 6.8,7.1 8.3,4.8' },
  ' ': { w: 5, s: '' },
  '.': { w: 4, s: '2,13.1 2,13.9' },
  ',': { w: 4, s: '2.4,12.8 1.7,15.6' },
  ':': { w: 4, s: '2,5.4 2,6.2;2,12.6 2,13.4' },
  ';': { w: 4, s: '2,5.4 2,6.2;2.4,12.4 1.7,15.2' },
  "'": { w: 3.5, s: '2.2,0.4 1.6,3.4' },
  '-': { w: 7, s: '1,8 6,8' },
  '%': { w: 13, s: ellipse(3, 3.4, 2.3, 2.9) + ';11.6,0.6 1.4,13.4;' + ellipse(10, 10.6, 2.3, 2.9) },
  '+': { w: 9, s: '4.5,3.6 4.5,11.6;0.8,7.6 8.2,7.6' },
  '/': { w: 6, s: '5.2,0 0.8,14' },
  '(': { w: 6, s: '5,0.8 3,3.6 2.2,7 3,10.8 5,13.4' },
  ')': { w: 6, s: '1.4,0.8 3.4,3.6 4.2,7 3.4,10.8 1.4,13.4' },
  '!': { w: 4, s: '2,0.4 2,9.6;2,12.8 2,13.6' },
  '?': { w: 8.5, s: '1.4,3 3,0.7 6,0.7 7.6,3 6.4,5.8 4.2,7.4 4.2,10;4.2,12.8 4.2,13.6' },
  '·': { w: 4, s: '2,7.2 2,8' },
};

// Dots for i and j are drawn as discs by the renderer (flagged here).
const DOT_CHARS = new Set(['i', 'j']);

// Normalise characters the font does not carry to ones it does.
function norm(ch: string): string {
  switch (ch) {
    case '’': case '‘': return "'";
    case '“': case '”': return "'";
    case '–': case '—': case '−': return '-';
    case '•': return '·';
    default: return ch;
  }
}

function glyphOf(ch: string): Glyph {
  const g = GLYPHS[norm(ch)];
  return g !== undefined ? g : GLYPHS[' '];
}

// Width of a string at a given cap size (px), with letter tracking in units.
function textWidth(s: string, size: number, track = 0.7): number {
  const k = size / 14;
  let w = 0;
  for (const ch of s) w += glyphOf(ch).w + track;
  return (w - track) * k;
}

// Draw a string with its baseline at (x, baseY). align: 'l' | 'c' | 'r'.
// size is the cap height in final-image px; weight the stroke width in px.
function text(
  s: string, x: number, baseY: number, size: number,
  c: RGB, weight: number, align: 'l' | 'c' | 'r' = 'l', track = 0.7,
): void {
  const k = size / 14;
  const w = textWidth(s, size, track);
  let cx = align === 'c' ? x - w / 2 : align === 'r' ? x - w : x;
  for (const ch of s) {
    const raw = norm(ch);
    const g = glyphOf(ch);
    if (DOT_CHARS.has(raw)) {
      disc(cx + 2 * k, baseY - 12.6 * k, weight * 0.62, c);
    }
    if (g.s !== '') {
      for (const stroke of g.s.split(';')) {
        const pts = stroke.split(' ').map((p) => {
          const [gx, gy] = p.split(',').map(Number);
          return [cx + gx * k, baseY - 14 * k + gy * k];
        });
        if (pts.length === 1) {
          disc(pts[0][0], pts[0][1], weight / 2, c);
        } else {
          polyline(pts, weight, c);
        }
      }
    }
    cx += (g.w + track) * k;
  }
}

// Greedy word wrap: returns lines that each fit maxW at the given size.
function wrap(s: string, size: number, maxW: number, track = 0.7): string[] {
  const words = s.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const trial = cur === '' ? word : cur + ' ' + word;
    if (textWidth(trial, size, track) <= maxW || cur === '') {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// Palette: warm paper, ink navy-black, one red, muted section colours.
// ---------------------------------------------------------------------------

const PAPER: RGB = [246, 241, 230];
const INK: RGB = [24, 26, 32];
const FAINT: RGB = [96, 94, 88];
const NAVY: RGB = [16, 36, 58];
const NAVY_TX: RGB = [240, 238, 228];
const NAVY_SUB: RGB = [178, 196, 214];
const RED: RGB = [178, 32, 40];
const AMBER: RGB = [232, 148, 44];
const TEAL: RGB = [16, 110, 104];
const BLUE: RGB = [38, 84, 158];
const GREEN: RGB = [52, 110, 52];
const PURPLE: RGB = [104, 62, 140];

// ---------------------------------------------------------------------------
// Small drawn pictures.
// ---------------------------------------------------------------------------

// Lead illustration: rising tariff bars with a dashed climb arrow and a
// big percent sign — the day's trade story at a glance.
function drawTariffChart(x: number, y: number, w: number, h: number): void {
  const base = y + h - 26;
  seg(x, base, x + w, base, 3, NAVY_SUB);
  const bars: Array<[number, RGB]> = [
    [0.30, NAVY_SUB],
    [0.48, AMBER],
    [0.68, AMBER],
    [0.92, RED],
  ];
  const bw = w * 0.16;
  const gap = (w - bars.length * bw) / (bars.length + 1);
  bars.forEach(([f, c], i) => {
    const bx = x + gap + i * (bw + gap);
    rect(bx, base - f * (h - 60), bw, f * (h - 60), c);
  });
  // dashed arrow climbing over the bars
  const ax0 = x + 6, ay0 = base - h * 0.34, ax1 = x + w - 26, ay1 = y + 16;
  const steps = 9;
  for (let i = 0; i < steps; i++) {
    const t0 = i / steps, t1 = (i + 0.55) / steps;
    seg(ax0 + (ax1 - ax0) * t0, ay0 + (ay1 - ay0) * t0,
        ax0 + (ax1 - ax0) * t1, ay0 + (ay1 - ay0) * t1, 4.5, NAVY_TX);
  }
  const hx = ax1 + 24, hy = ay1 - 2;
  fillPoly([[hx, hy], [hx - 20, hy + 1], [hx - 6, hy + 15]], NAVY_TX);
  text('20-40%', x + w / 2, y + h - 4, 25, NAVY_TX, 3.4, 'c');
}

// A simple tanker on waves, for the Hormuz card.
function drawShip(x: number, y: number, s: number, c: RGB): void {
  fillPoly([
    [x, y + 0.52 * s], [x + s, y + 0.52 * s], [x + 0.88 * s, y + 0.78 * s], [x + 0.12 * s, y + 0.78 * s],
  ], c);
  rect(x + 0.14 * s, y + 0.34 * s, 0.5 * s, 0.18 * s, c);
  rect(x + 0.68 * s, y + 0.16 * s, 0.12 * s, 0.36 * s, c);
  for (let i = 0; i < 3; i++) {
    const wx = x + i * 0.36 * s;
    const wy = y + 0.92 * s;
    polyline([[wx, wy], [wx + 0.1 * s, wy - 0.07 * s], [wx + 0.2 * s, wy], [wx + 0.3 * s, wy - 0.07 * s]], 2.2, c);
  }
}

// A four-point star in a ring, for the NATO card.
function drawStar(x: number, y: number, s: number, c: RGB): void {
  const cx = x + s / 2, cy = y + s / 2;
  const ring = ellipse(cx, cy, s * 0.48, s * 0.48).split(' ').map((p) => p.split(',').map(Number));
  polyline(ring, 2.4, c);
  fillPoly([
    [cx, cy - s * 0.36], [cx + s * 0.09, cy - s * 0.09], [cx + s * 0.36, cy],
    [cx + s * 0.09, cy + s * 0.09], [cx, cy + s * 0.36], [cx - s * 0.09, cy + s * 0.09],
    [cx - s * 0.36, cy], [cx - s * 0.09, cy - s * 0.09],
  ], c);
}

// A flame, for the Cairo tanker-fire card.
function drawFlame(x: number, y: number, s: number, c: RGB): void {
  fillPoly([
    [x + 0.5 * s, y], [x + 0.66 * s, y + 0.3 * s], [x + 0.86 * s, y + 0.55 * s],
    [x + 0.8 * s, y + 0.86 * s], [x + 0.62 * s, y + s], [x + 0.38 * s, y + s],
    [x + 0.2 * s, y + 0.86 * s], [x + 0.14 * s, y + 0.55 * s], [x + 0.34 * s, y + 0.3 * s],
  ], c);
  fillPoly([
    [x + 0.5 * s, y + 0.52 * s], [x + 0.64 * s, y + 0.74 * s], [x + 0.6 * s, y + 0.97 * s],
    [x + 0.4 * s, y + 0.97 * s], [x + 0.36 * s, y + 0.74 * s],
  ], PAPER);
}

// A parade balloon on a string, for the Macy's card.
function drawBalloon(x: number, y: number, s: number, c: RGB): void {
  const ring = ellipse(x + s / 2, y + s * 0.34, s * 0.4, s * 0.32).split(' ').map((p) => p.split(',').map(Number));
  polyline(ring, 2.6, c);
  disc(x + s * 0.36, y + s * 0.24, s * 0.05, c);
  fillPoly([[x + s * 0.44, y + s * 0.66], [x + s * 0.56, y + s * 0.66], [x + s * 0.5, y + s * 0.76]], c);
  polyline([[x + s * 0.5, y + s * 0.76], [x + s * 0.42, y + s * 0.88], [x + s * 0.52, y + s]], 2, c);
}

// ---------------------------------------------------------------------------
// Poster layout.
// ---------------------------------------------------------------------------

const MX = 30;          // page margin
const PW = W - 2 * MX;  // page width inside margins

function hline(x: number, y: number, w: number, wdt: number, c: RGB): void {
  seg(x, y, x + w, y, wdt, c);
}

type Card = {
  kick: string; place: string; color: RGB;
  head: string; body: string;
  icon: (x: number, y: number, s: number, c: RGB) => void;
};

function drawCard(x: number, y: number, w: number, card: Card): void {
  rect(x, y, w, 5, card.color);
  card.icon(x + 2, y + 10, 30, card.color);
  text(card.kick, x + 44, y + 28, 13.5, card.color, 2.4);
  text(card.place, x + w - 2, y + 28, 13.5, FAINT, 2.2, 'r');
  const headLines = wrap(card.head, 22.5, w - 6);
  headLines.forEach((ln, i) => {
    text(ln, x + 2, y + 64 + i * 27, 22.5, INK, 3.2);
  });
  const bodyY = y + 64 + headLines.length * 27 + 20;
  wrap(card.body, 14.5, w - 6).forEach((ln, i) => {
    text(ln, x + 2, bodyY + i * 19, 14.5, FAINT, 2.1);
  });
}

function drawPoster(): void {
  fillAll(PAPER);

  // Frame.
  rect(14, 14, W - 28, 3, INK);
  rect(14, H - 17, W - 28, 3, INK);
  seg(14, 14, 14, H - 14, 3, INK);
  seg(W - 14, 14, W - 14, H - 14, 3, INK);

  // Masthead.
  const title = "THURSDAY'S WORLD NEWS · IN ONE IMAGE";
  const tw = textWidth(title, 17, 1.6);
  hline(MX, 40, (PW - tw) / 2 - 14, 2, INK);
  hline(MX + (PW + tw) / 2 + 14, 40, (PW - tw) / 2 - 14, 2, INK);
  text(title, W / 2, 46, 17, INK, 2.5, 'c', 1.6);
  text('26 NOVEMBER 2026', W / 2, 128, 68, INK, 9.5, 'c', 0.4);
  hline(MX, 146, PW, 2.5, INK);
  hline(MX, 152, PW, 5, INK);

  // Lead panel: Trump's proposed tariffs on 14 trading partners.
  const LY = 166, LH = 256;
  rect(MX, LY, PW, LH, NAVY);
  drawTariffChart(MX + 26, LY + 30, 200, LH - 56);
  const TX = MX + 248;
  const TW = MX + PW - TX - 22;
  rect(TX, LY + 26, 122, 28, RED);
  text('TOP STORY', TX + 61, LY + 46, 15.5, NAVY_TX, 2.6, 'c');
  text('UNITED STATES · TRADE WAR', TX + 138, LY + 46, 15.5, NAVY_SUB, 2.4);
  wrap('Trump proposes new tariffs on 14 trading partners', 40, TW).forEach((ln, i) => {
    text(ln, TX, LY + 94 + i * 47, 40, NAVY_TX, 5.4);
  });
  wrap("After an eight-month Section 301 probe: 20-40% for China, Japan, the EU, India and ten more. China pays 20%, or 40% if the truce ends 10 January. Not yet in force; China says it may retaliate.", 17.5, TW)
    .forEach((ln, i) => {
      text(ln, TX, LY + 184 + i * 22.5, 17.5, NAVY_SUB, 2.4);
    });

  // Story cards, two by two.
  const CW = (PW - 24) / 2;
  const cards: Card[] = [
    {
      kick: 'SHIPPING · STRAIT OF HORMUZ', place: 'KHASAB', color: TEAL,
      head: 'Two more tankers hit mines near Khasab',
      body: "Iran's Guards say two tankers struck mines and caught fire; one held 2M barrels of crude.",
      icon: drawShip,
    },
    {
      kick: 'WAR · UKRAINE', place: 'MAR-A-LAGO', color: BLUE,
      head: 'Trump and Rutte warn Russia over Ukraine',
      body: 'Trump and Rutte urged Moscow not to widen the war; overnight, ballistic missiles hit Kyiv, wounding 7.',
      icon: drawStar,
    },
    {
      kick: 'DISASTER · EGYPT', place: 'CAIRO', color: RED,
      head: 'Fuel tanker blast kills 31 on Cairo ring road',
      body: 'An overturned fuel tanker exploded on the Ring Road, killing 31 people and injuring 21 others.',
      icon: drawFlame,
    },
    {
      kick: 'UNITED STATES · STORM', place: 'NEW YORK', color: PURPLE,
      head: "Macy's Thanksgiving parade postponed - a first",
      body: "The 100th parade moves to Saturday as a nor'easter cancels 360+ flights and cuts power to 600,000.",
      icon: drawBalloon,
    },
  ];
  drawCard(MX, 436, CW, cards[0]);
  drawCard(MX + CW + 24, 436, CW, cards[1]);
  drawCard(MX, 604, CW, cards[2]);
  drawCard(MX + CW + 24, 604, CW, cards[3]);

  // Also today.
  const AY = 792;
  text('ALSO TODAY', MX + 2, AY, 21, RED, 3.4);
  hline(MX + 164, AY - 7, PW - 164, 2, INK);
  const also: Array<[string, RGB, string]> = [
    ['GAZA', RED, 'Airstrike on Al-Shati camp kills Hamas official, his wife and two children; 7 more killed'],
    ['SUMMIT', BLUE, 'Trump, Xi and Putin meet face to face for 80 minutes - first trilateral summit'],
    ['BANGLADESH', GREEN, '140+ garment factories shut as workers reject the new minimum wage as too low'],
    ['GREECE', TEAL, 'General strike over pay and services disrupts ferries, metro and flights'],
    ['SPACE', PURPLE, 'FCC clears SpaceX to deploy up to 1 million satellites for a space data network'],
    ['BRITAIN', BLUE, 'Government releases its files on Peter Mandelson, the Epstein-linked ambassador'],
    ['SPAIN', AMBER, 'Diesel tanker with some 7,000 tonnes capsizes off Ibiza; one person dead'],
    ['MYANMAR', FAINT, 'Junta rejects parts of the ICJ genocide ruling; US Army blasts old explosives in Iowa'],
  ];
  also.forEach(([tag, c, line], i) => {
    const y = AY + 28 + i * 19;
    text(tag, MX + 2, y, 14.5, c, 2.6);
    text('- ' + line, MX + 150, y, 14.5, INK, 2.1);
  });

  // Markets strip and sources.
  hline(MX, 962, PW, 2, INK);
  text('US GDP Q3 +4.3% - fastest in 3 years · Dow 50,183 +0.33% · S&P 500 -0.21% · Nasdaq -0.62% · Nvidia -3.9%', W / 2, 981, 15, INK, 2.4, 'c');
  text('Reported on Thursday 26 November 2026 · Sources: World Brief Now · The World News · Multimedia News · wire reports', W / 2, 1000, 11.5, FAINT, 1.9, 'c');
}

// ---------------------------------------------------------------------------

function main(): void {
  drawPoster();
  const png = encodePNG(downsample());
  const dir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'entry.png'), png);
}

main();
