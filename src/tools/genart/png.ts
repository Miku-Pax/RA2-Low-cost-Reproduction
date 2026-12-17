/**
 * Zero-dependency PNG encoder (RGBA, 8-bit, non-interlaced).
 *
 * The art pipeline renders sprites into a plain {@link PixelBuffer} and encodes
 * the result to a PNG on disk with this module. It uses stored (uncompressed)
 * zlib blocks so there is no compression dependency and the output is byte-for
 * byte deterministic given the same pixels: identical runs produce identical
 * files, which the determinism test relies on.
 *
 * This runs offline in Node (via `npm run genart`); it never ships to the
 * browser bundle.
 */

/** A mutable RGBA pixel buffer the genart scripts draw into. */
export class PixelBuffer {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA bytes, 4 per pixel. */
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  /** Set a single pixel (ignored when out of bounds). Alpha defaults to 255. */
  set(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = r & 255;
    this.data[i + 1] = g & 255;
    this.data[i + 2] = b & 255;
    this.data[i + 3] = a & 255;
  }

  /**
   * Alpha-composite a colour over the existing pixel (source-over). Keeps edges
   * soft when sprites overlap and lets callers paint translucent highlights.
   */
  blend(x: number, y: number, r: number, g: number, b: number, a: number): void {
    if (a <= 0) return;
    if (a >= 255) {
      this.set(x, y, r, g, b, 255);
      return;
    }
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    const sa = a / 255;
    const da = this.data[i + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) {
      this.set(x, y, 0, 0, 0, 0);
      return;
    }
    const mix = (sc: number, dc: number): number =>
      Math.round((sc * sa + dc * da * (1 - sa)) / outA);
    this.data[i] = mix(r, this.data[i]);
    this.data[i + 1] = mix(g, this.data[i + 1]);
    this.data[i + 2] = mix(b, this.data[i + 2]);
    this.data[i + 3] = Math.round(outA * 255);
  }

  /** Fill an axis-aligned rectangle with an opaque colour. */
  fillRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.blend(xx, yy, r, g, b, a);
    }
  }
}

// --- CRC32 (PNG chunk checksum) -------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// --- Adler32 (zlib stream checksum) ---------------------------------------
function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

/** Wrap raw bytes in a zlib stream using uncompressed (stored) deflate blocks. */
function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX = 0xffff;
  const chunks: number[] = [];
  // zlib header: CM/CINFO = 0x78, FLG chosen so (CMF*256 + FLG) % 31 == 0.
  chunks.push(0x78, 0x01);
  let offset = 0;
  while (offset < raw.length || raw.length === 0) {
    const len = Math.min(MAX, raw.length - offset);
    const last = offset + len >= raw.length ? 1 : 0;
    chunks.push(last); // BFINAL + BTYPE(00 = stored)
    chunks.push(len & 0xff, (len >>> 8) & 0xff);
    const nlen = ~len & 0xffff;
    chunks.push(nlen & 0xff, (nlen >>> 8) & 0xff);
    for (let i = 0; i < len; i++) chunks.push(raw[offset + i]);
    offset += len;
    if (raw.length === 0) break;
  }
  const checksum = adler32(raw);
  chunks.push((checksum >>> 24) & 0xff, (checksum >>> 16) & 0xff, (checksum >>> 8) & 0xff, checksum & 0xff);
  return Uint8Array.from(chunks);
}

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = Uint8Array.from([...type].map((c) => c.charCodeAt(0)));
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes, 0);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(4 + body.length + 4);
  out.set(u32(data.length), 0);
  out.set(body, 4);
  out.set(u32(crc32(body)), 4 + body.length);
  return out;
}

/** Encode a {@link PixelBuffer} to PNG bytes (RGBA8, filter type 0 per row). */
export function encodePng(buf: PixelBuffer): Uint8Array {
  const { width, height, data } = buf;
  // Raw image = each row prefixed with a 0 filter byte.
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const srcStart = y * width * 4;
    const dstStart = y * (1 + width * 4);
    raw[dstStart] = 0;
    raw.set(data.subarray(srcStart, srcStart + width * 4), dstStart + 1);
  }

  const ihdr = Uint8Array.from([
    ...u32(width),
    ...u32(height),
    8, // bit depth
    6, // colour type: RGBA
    0, // compression
    0, // filter
    0, // interlace
  ]);

  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibStore(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
