import { invalid } from '../../core/errors.ts';

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';
export const MAX_IMAGE_BYTES = 700_000;

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/**
 * Decide the type from the content and refuse anything that carries metadata such as location or
 * device details. The browser draws a clean copy first. This check does not trust that it did.
 */
export function inspectImage(b: Uint8Array): ImageType {
  if (b.length > MAX_IMAGE_BYTES) throw invalid('image_too_large');
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n') return png(b);
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webp(b);
  throw invalid('image_type');
}

function jpeg(b: Uint8Array): ImageType {
  let at = 2;
  let scans = 0;
  while (at < b.length) {
    const next = b.indexOf(0xff, at);
    if (next < 0) break;
    const marker = b[next + 1] ?? 0;
    // Outside a scan every byte belongs to a segment. Inside one, escaped bytes and restarts are data.
    if (scans === 0 && next !== at) throw invalid('image_damaged');
    if (marker === 0xff) {
      at = next + 1;
      continue;
    }
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      at = next + 2;
      continue;
    }
    if (marker === 0xd9) {
      // Anything after the end marker is hidden content.
      if (next + 2 !== b.length || scans === 0) throw invalid('image_metadata');
      return 'image/jpeg';
    }
    const size = ((b[next + 2] ?? 0) << 8) | (b[next + 3] ?? 0);
    if (size < 2 || next + 2 + size > b.length) throw invalid('image_damaged');
    const profile = marker === 0xe2 && ascii(b, next + 4, 11) === 'ICC_PROFILE';
    const plain = (marker === 0xe0 && ascii(b, next + 4, 4) === 'JFIF') || (marker === 0xee && ascii(b, next + 4, 5) === 'Adobe');
    if ((marker >= 0xe0 && marker <= 0xef && !profile && !plain) || marker === 0xfe) throw invalid('image_metadata');
    if (marker === 0xda) scans++;
    at = next + 2 + size;
  }
  throw invalid('image_damaged');
}

const PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'pHYs', 'sBIT', 'bKGD', 'cICP']);
function png(b: Uint8Array): ImageType {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 8; at + 12 <= b.length; ) {
    const size = view.getUint32(at);
    const kind = ascii(b, at + 4, 4);
    if (!PNG_CHUNKS.has(kind)) throw invalid('image_metadata');
    at += 12 + size;
    if (at > b.length) break;
    if (kind === 'IEND') {
      if (at !== b.length) throw invalid('image_metadata');
      return 'image/png';
    }
  }
  throw invalid('image_damaged');
}

const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP']);
function webp(b: Uint8Array): ImageType {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (view.getUint32(4, true) + 8 !== b.length) throw invalid('image_damaged');
  let picture = false;
  let at = 12;
  while (at + 8 <= b.length) {
    const kind = ascii(b, at, 4);
    if (!WEBP_CHUNKS.has(kind)) throw invalid('image_metadata');
    if (kind === 'VP8 ' || kind === 'VP8L') picture = true;
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  if (at !== b.length || !picture) throw invalid('image_damaged');
  return 'image/webp';
}
