/**
 * QR-043: prize image checks (pure). The file chosen by the owner is never used
 * as-is: its header must be a real PNG, JPEG or WebP with sane dimensions, then
 * the main process decodes and RE-ENCODES it (dropping metadata such as GPS
 * EXIF) into the managed asset store, named by the hash of the new bytes.
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 8192;
export const MIN_IMAGE_SIDE = 16;
/** Stored images are scaled down to this width at most (OBS renders 1920×1080). */
export const STORED_MAX_WIDTH = 2560;

export type ImageKind = 'png' | 'jpg' | 'webp';

export interface ImageHeader {
  kind: ImageKind;
  width: number;
  height: number;
}

export class ImageRejected extends Error {
  constructor(readonly reason: 'size' | 'format' | 'dimensions') {
    super(`image rejected: ${reason}`);
  }
}

const u16be = (b: Buffer, o: number) => b.readUInt16BE(o);
const u24le = (b: Buffer, o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);

function png(b: Buffer): ImageHeader | null {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (b.length < 33 || !b.subarray(0, 8).equals(sig)) return null;
  if (b.toString('latin1', 12, 16) !== 'IHDR' || b.readUInt32BE(8) !== 13) return null;
  return { kind: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function jpg(b: Buffer): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return null;
    let marker = b[o + 1]!;
    while (marker === 0xff && o + 2 < b.length) {
      o++;
      marker = b[o + 1]!;
    }
    o += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null; // end / scan before a frame header
    if (o + 2 > b.length) return null;
    const len = u16be(b, o);
    if (len < 2 || o + len > b.length) return null;
    const sof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      if (len < 7) return null;
      return { kind: 'jpg', width: u16be(b, o + 5), height: u16be(b, o + 3) };
    }
    o += len;
  }
  return null;
}

function webp(b: Buffer): ImageHeader | null {
  if (b.length < 30) return null;
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return {
      kind: 'webp',
      width: b.readUInt16LE(26) & 0x3fff,
      height: b.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { kind: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    return { kind: 'webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

/** Validate the bytes of an image file before decoding it. Throws ImageRejected. */
export function inspectImage(bytes: Buffer): ImageHeader {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw new ImageRejected('size');
  const h = png(bytes) ?? jpg(bytes) ?? webp(bytes);
  if (!h) throw new ImageRejected('format');
  if (
    !Number.isInteger(h.width) ||
    !Number.isInteger(h.height) ||
    h.width < MIN_IMAGE_SIDE ||
    h.height < MIN_IMAGE_SIDE ||
    h.width > MAX_IMAGE_SIDE ||
    h.height > MAX_IMAGE_SIDE ||
    h.width * h.height > 40_000_000
  ) {
    throw new ImageRejected('dimensions');
  }
  return h;
}
