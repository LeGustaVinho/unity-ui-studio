import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { chunkBufferFastCdc, sha256Buffer } from '../src/updater/chunker.js';

function deterministicRandomBuffer(length: number, seed: string): Buffer {
  const out = Buffer.allocUnsafe(length);
  let offset = 0;
  let block = 0;
  while (offset < length) {
    const hash = crypto
      .createHash('sha256')
      .update(`${seed}:${block++}`)
      .digest();
    const copyLen = Math.min(hash.length, length - offset);
    hash.copy(out, offset, 0, copyLen);
    offset += copyLen;
  }
  return out;
}

describe('FastCDC content-defined chunker', () => {
  it('emits a single chunk for small files and empty buffers', () => {
    const empty = chunkBufferFastCdc(Buffer.alloc(0));
    expect(empty).toHaveLength(1);
    expect(empty[0].rawSize).toBe(0);

    const small = Buffer.from('hello unity ui studio', 'utf8');
    const chunks = chunkBufferFastCdc(small);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].rawOffset).toBe(0);
    expect(chunks[0].rawSize).toBe(small.length);
    expect(chunks[0].sha256).toBe(sha256Buffer(small));
  });

  it('produces deterministic, contiguous chunks that reconstruct the original buffer', () => {
    const buf = deterministicRandomBuffer(1024 * 1024, 'determinism-test');
    const run1 = chunkBufferFastCdc(buf);
    const run2 = chunkBufferFastCdc(buf);

    expect(run1).toEqual(run2);
    expect(run1.length).toBeGreaterThan(5);

    let expectedOffset = 0;
    const rebuilt: Buffer[] = [];
    for (const c of run1) {
      expect(c.rawOffset).toBe(expectedOffset);
      const slice = buf.subarray(c.rawOffset, c.rawOffset + c.rawSize);
      expect(sha256Buffer(slice)).toBe(c.sha256);
      rebuilt.push(slice);
      expectedOffset += c.rawSize;
    }
    expect(expectedOffset).toBe(buf.length);
    expect(sha256Buffer(Buffer.concat(rebuilt))).toBe(sha256Buffer(buf));
  });

  it('reuses >80% of chunks after inserting bytes in the middle of a large bundle', () => {
    const original = deterministicRandomBuffer(1536 * 1024, 'bundle-diff-test');
    const mid = Math.floor(original.length / 2);
    const insertion = Buffer.from(
      '/* newly added feature code shifting all subsequent byte offsets */\n'.repeat(12),
      'utf8'
    );
    const mutated = Buffer.concat([
      original.subarray(0, mid),
      insertion,
      original.subarray(mid),
    ]);

    const chunksA = chunkBufferFastCdc(original);
    const chunksB = chunkBufferFastCdc(mutated);
    const hashesA = new Set(chunksA.map((c) => c.sha256));

    let reusedBytes = 0;
    for (const c of chunksB) {
      if (hashesA.has(c.sha256)) {
        reusedBytes += c.rawSize;
      }
    }

    const reuseRatio = reusedBytes / mutated.length;
    expect(reuseRatio).toBeGreaterThan(0.8);
  });
});
