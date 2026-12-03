/**
 * A PNG's width and height, read from its header's fixed offsets: the eight
 * signature bytes, then the first chunk, which in every PNG is `IHDR`, its
 * length at 8, its type at 12, the width at 16 and the height at 20, each a
 * big-endian 32-bit integer. `pngSize` reads and checks nothing past the header.
 *
 * `flatColour` reads the pixels, to tell a picture of a page from a picture of
 * nothing: a screenshot of a page that never loaded is one colour from corner
 * to corner. It decodes what a browser's screenshot is, eight bits a sample,
 * not interlaced, and says null of anything else, so a PNG it cannot read is
 * never called blank.
 *
 * Pure: no I/O. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** How many leading bytes of a file `pngSize` needs. */
export const HEADER_BYTES = 24;

/** Whether `bytes` opens with a PNG's signature. */
export const isPng = bytes => bytes.length >= SIGNATURE.length && SIGNATURE.equals(bytes.subarray(0, SIGNATURE.length));

/**
 * `{width, height}` of the PNG whose first bytes are `bytes`, or null when they
 * are not a PNG's signature followed by its header chunk.
 */
export function pngSize(bytes) {
  if (!isPng(bytes) || bytes.length < HEADER_BYTES) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The end of the header chunk's data: the bit depth is at 24, the colour type at 25, the interlace method at 28. */
const HEADER_END = 29;

/** Samples a pixel by colour type: grey, RGB, a palette index, grey with alpha, RGB with alpha. */
const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The Paeth predictor of the PNG specification: whichever of left, up and upper left is nearest to their sum less the third. */
function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const byLeft = Math.abs(estimate - left);
  const byUp = Math.abs(estimate - up);
  const byUpLeft = Math.abs(estimate - upLeft);
  if (byLeft <= byUp && byLeft <= byUpLeft) return left;
  return byUp <= byUpLeft ? up : upLeft;
}

/** The whole of a PNG's image data, its `IDAT` chunks joined and inflated, or null when they cannot be. */
function imageData(bytes) {
  const parts = [];
  let at = SIGNATURE.length;
  while (at + 8 <= bytes.length) {
    const end = at + 8 + bytes.readUInt32BE(at);
    if (end > bytes.length) return null;
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') parts.push(bytes.subarray(at + 8, end));
    if (type === 'IEND') break;
    at = end + 4;
  }
  if (parts.length === 0) return null;
  try {
    return zlib.inflateSync(Buffer.concat(parts));
  } catch {
    return null;
  }
}

/**
 * Whether every pixel of the PNG `bytes` holds is the same: true or false, or
 * null when this reader cannot say. It reads eight-bit samples that are not
 * interlaced, undoes each row's filter and stops at the first pixel that
 * differs from the first one; a PNG of another depth, an interlaced one, and
 * one whose image data is missing, cut short or does not inflate are null.
 */
export function flatColour(bytes) {
  const size = pngSize(bytes);
  if (size === null || bytes.length < HEADER_END) return null;
  const samples = SAMPLES[bytes[25]];
  if (bytes[24] !== 8 || samples === undefined || bytes[28] !== 0 || size.width === 0 || size.height === 0) return null;
  const data = imageData(bytes);
  const stride = size.width * samples;
  if (data === null || data.length < size.height * (stride + 1)) return null;

  let above = Buffer.alloc(stride);
  let row = Buffer.alloc(stride);
  let first = null;
  for (let y = 0; y < size.height; y += 1) {
    const start = y * (stride + 1);
    const filter = data[start];
    if (filter > 4) return null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= samples ? row[x - samples] : 0;
      const up = above[x];
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) predicted = paeth(left, up, x >= samples ? above[x - samples] : 0);
      row[x] = (data[start + 1 + x] + predicted) & 0xff;
    }
    first ??= Buffer.from(row.subarray(0, samples));
    for (let x = 0; x < stride; x += 1) {
      if (row[x] !== first[x % samples]) return false;
    }
    [above, row] = [row, above];
  }
  return true;
}
