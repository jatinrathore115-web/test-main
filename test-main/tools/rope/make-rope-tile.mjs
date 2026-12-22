// Cut the repeatable rope tile out of the original rope image, pixel for pixel (no scaling, no recolouring).
//
//     node tools/rope/make-rope-tile.mjs
//
// Source: art/rope-source.png (2172 x 724, RGBA, kept untouched). The rope itself is the 72 px band at rows
// 324-395; everything above and below is transparent padding and is dropped. The twist repeats every ~61 px, and a
// 5-twist window (306 px) starting at x = 860 joins onto itself with an RMS difference of about 2 % per channel,
// so it tiles without a visible seam. The window sits in the middle of the rope, clear of the rounded ends, where
// the lighting is even. Output: assets/images/rope/rope-tile.png (306 x 72, RGBA).
import { deflateSync, inflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'art', 'rope-source.png');
const OUT = join(ROOT, 'assets', 'images', 'rope', 'rope-tile.png');
const CROP = { x: 860, y: 324, w: 306, h: 72 };

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

const png = readFileSync(SRC);
let off = 8, W = 0, H = 0, depth = 0, ctype = 0, interlace = 0;
const idat = [];
while (off < png.length) {
  const len = png.readUInt32BE(off), type = png.toString('ascii', off + 4, off + 8), data = png.subarray(off + 8, off + 8 + len);
  if (type === 'IHDR') { W = data.readUInt32BE(0); H = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
  if (type === 'IDAT') idat.push(data);
  off += 12 + len;
}
if (depth !== 8 || ctype !== 6 || interlace !== 0) throw new Error(`expected 8-bit RGBA non-interlaced, got depth ${depth} type ${ctype} interlace ${interlace}`);

// Undo the per-row PNG filters.
const raw = inflateSync(Buffer.concat(idat));
const bpp = 4, stride = W * bpp;
const px = Buffer.alloc(H * stride);
for (let y = 0; y < H; y++) {
  const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
  const cur = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
  for (let i = 0; i < stride; i++) {
    const a = i >= bpp ? cur[i - bpp] : 0, b = prev ? prev[i] : 0, c = prev && i >= bpp ? prev[i - bpp] : 0;
    let v = line[i];
    if (f === 1) v += a;
    else if (f === 2) v += b;
    else if (f === 3) v += (a + b) >> 1;
    else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    cur[i] = v & 0xff;
  }
}

// Copy the window out unchanged.
const { x, y, w, h } = CROP;
const out = Buffer.alloc(h * (w * bpp + 1));
for (let r = 0; r < h; r++) {
  out[r * (w * bpp + 1)] = 0; // filter: none
  px.copy(out, r * (w * bpp + 1) + 1, (y + r) * stride + x * bpp, (y + r) * stride + (x + w) * bpp);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.concat([png.subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
console.log(`rope-tile.png: ${w} x ${h} from ${W} x ${H} at (${x}, ${y})`);
