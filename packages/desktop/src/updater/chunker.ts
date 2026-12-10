import crypto from 'node:crypto';

export interface ContentChunk {
  /** Byte offset within the raw uncompressed file. */
  rawOffset: number;
  /** Length in bytes of this raw chunk. */
  rawSize: number;
  /** Hex-encoded SHA-256 of the raw uncompressed chunk bytes. */
  sha256: string;
}

export interface FastCdcOptions {
  /** Minimum chunk size before looking for cut points (default 16 KiB). */
  minSize?: number;
  /** Target average chunk size (default 64 KiB). */
  avgSize?: number;
  /** Hard maximum chunk size (default 256 KiB). */
  maxSize?: number;
  /** Files at or below this size are emitted as a single whole-file chunk (default 64 KiB). */
  wholeFileThreshold?: number;
}

const DEFAULT_MIN_SIZE = 16 * 1024;
const DEFAULT_AVG_SIZE = 64 * 1024;
const DEFAULT_MAX_SIZE = 256 * 1024;
const DEFAULT_WHOLE_FILE_THRESHOLD = 64 * 1024;

/**
 * Deterministic 256-entry Gear hash table derived from SHA-256 of byte indices.
 * Guarantees identical chunk boundaries across Node/Electron versions and platforms.
 */
const GEAR_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const digest = crypto
      .createHash('sha256')
      .update(`uistudio-fastcdc-v1:${i}`)
      .digest();
    table[i] = digest.readUInt32BE(0);
  }
  return table;
})();

function computeMaskBits(avgSize: number): { maskS: number; maskL: number } {
  const bits = Math.max(8, Math.min(24, Math.round(Math.log2(avgSize))));
  // Standard FastCDC normalized chunking: stricter mask before avgSize, looser after avgSize
  const maskS = ((1 << Math.min(30, bits + 1)) - 1) >>> 0;
  const maskL = ((1 << Math.max(1, bits - 1)) - 1) >>> 0;
  return { maskS, maskL };
}

export function sha256Buffer(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Splits a buffer into deterministic content-defined chunks using FastCDC (Gear rolling hash).
 * Edits inside a large bundle (e.g., `app-runtime.cjs` or Vite JS bundle) re-synchronize
 * chunk boundaries shortly after the edit so unchanged trailing bytes keep identical hashes.
 */
export function chunkBufferFastCdc(
  data: Buffer,
  options: FastCdcOptions = {}
): ContentChunk[] {
  const totalLen = data.length;
  if (totalLen === 0) {
    return [
      {
        rawOffset: 0,
        rawSize: 0,
        sha256: sha256Buffer(data),
      },
    ];
  }

  const wholeFileThreshold =
    options.wholeFileThreshold ?? DEFAULT_WHOLE_FILE_THRESHOLD;
  if (totalLen <= wholeFileThreshold) {
    return [
      {
        rawOffset: 0,
        rawSize: totalLen,
        sha256: sha256Buffer(data),
      },
    ];
  }

  const minSize = Math.max(1024, options.minSize ?? DEFAULT_MIN_SIZE);
  const avgSize = Math.max(minSize * 2, options.avgSize ?? DEFAULT_AVG_SIZE);
  const maxSize = Math.max(avgSize * 2, options.maxSize ?? DEFAULT_MAX_SIZE);
  const { maskS, maskL } = computeMaskBits(avgSize);

  const chunks: ContentChunk[] = [];
  let offset = 0;

  while (offset < totalLen) {
    const remaining = totalLen - offset;
    if (remaining <= minSize) {
      const slice = data.subarray(offset, totalLen);
      chunks.push({
        rawOffset: offset,
        rawSize: remaining,
        sha256: sha256Buffer(slice),
      });
      break;
    }

    const maxEnd = offset + Math.min(remaining, maxSize);
    const normalEnd = offset + Math.min(remaining, avgSize);
    let i = offset + minSize;
    let fp = 0;
    let cutPoint = maxEnd;

    // Phase 1: [minSize, avgSize) with stricter maskS
    while (i < normalEnd) {
      fp = (((fp << 1) >>> 0) + GEAR_TABLE[data[i]]) >>> 0;
      i++;
      if ((fp & maskS) === 0) {
        cutPoint = i;
        break;
      }
    }

    // Phase 2: [avgSize, maxSize) with looser maskL
    if (cutPoint === maxEnd) {
      while (i < maxEnd) {
        fp = (((fp << 1) >>> 0) + GEAR_TABLE[data[i]]) >>> 0;
        i++;
        if ((fp & maskL) === 0) {
          cutPoint = i;
          break;
        }
      }
    }

    const slice = data.subarray(offset, cutPoint);
    chunks.push({
      rawOffset: offset,
      rawSize: cutPoint - offset,
      sha256: sha256Buffer(slice),
    });
    offset = cutPoint;
  }

  return chunks;
}
