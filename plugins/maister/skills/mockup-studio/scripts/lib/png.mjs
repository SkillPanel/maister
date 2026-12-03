/**
 * A PNG's width and height, read from its header's fixed offsets: the eight
 * signature bytes, then the first chunk, which in every PNG is `IHDR`, its
 * length at 8, its type at 12, the width at 16 and the height at 20, each a
 * big-endian 32-bit integer. Nothing past the header is read or checked.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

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
