import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import Psd from '@webtoon/psd';
import {
  parseUnityPsdImporterMeta,
  readImageDimensions,
} from './metaParser.js';

export interface RasterCacheMeta {
  guid: string;
  source: 'unity-editor' | 'node-psd';
  sourceMtimeMs: number;
  width: number;
  height: number;
  cachedAt: string;
}

const NON_BROWSER_IMAGE_EXTS = new Set(['.psd', '.psb', '.tga', '.tif', '.tiff']);

export function isNonBrowserImageExt(ext: string): boolean {
  return NON_BROWSER_IMAGE_EXTS.has(ext.toLowerCase());
}

export function isPsdExt(ext: string): boolean {
  const e = ext.toLowerCase();
  return e === '.psd' || e === '.psb';
}

// ---------------------------------------------------------------------------
// Minimal, zero-dependency RGBA -> PNG encoder using Node's built-in node:zlib
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Encodes an 8-bit RGBA pixel buffer (`width * height * 4` bytes, top-to-bottom)
 * into a standard PNG Buffer with zero native dependencies.
 */
export function encodeRgbaToPng(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): Buffer {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter type 0 (None)
    const rowIn = y * stride;
    raw.set(rgba.subarray(rowIn, rowIn + stride), rowOut + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 6 });
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function nextPowerOfTwo(v: number): number {
  let n = 1;
  while (n < v && n < 8192) n <<= 1;
  return Math.max(n, v);
}

// ---------------------------------------------------------------------------
// Persistent Raster Cache Manager (Tier A Unity PNG + Tier B Offline Node PSD)
// ---------------------------------------------------------------------------

export class PsdRasterCache {
  private readonly cacheDir: string;
  private inFlight = new Map<string, Promise<{ pngPath: string; meta: RasterCacheMeta } | null>>();

  constructor(cacheDir: string) {
    this.cacheDir = cacheDir;
  }

  private getPaths(guid: string): { pngPath: string; metaPath: string } {
    const safeGuid = guid.replace(/[^a-zA-Z0-9_-]/g, '');
    return {
      pngPath: path.join(this.cacheDir, `${safeGuid}.png`),
      metaPath: path.join(this.cacheDir, `${safeGuid}.json`),
    };
  }

  async readCachedMeta(guid: string): Promise<RasterCacheMeta | null> {
    const { pngPath, metaPath } = this.getPaths(guid);
    try {
      await fs.access(pngPath);
      const raw = await fs.readFile(metaPath, 'utf8');
      return JSON.parse(raw) as RasterCacheMeta;
    } catch {
      return null;
    }
  }

  async deleteCached(guid: string): Promise<void> {
    const { pngPath, metaPath } = this.getPaths(guid);
    await Promise.all([
      fs.rm(pngPath, { force: true }).catch(() => undefined),
      fs.rm(metaPath, { force: true }).catch(() => undefined),
    ]);
  }

  async listCachedGuids(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.cacheDir);
      const guids: string[] = [];
      for (const name of entries) {
        if (name.endsWith('.png')) {
          guids.push(name.slice(0, -4));
        }
      }
      return guids;
    } catch {
      return [];
    }
  }

  async getCachedPngIfValid(
    guid: string,
    sourcePath?: string
  ): Promise<{ pngPath: string; meta: RasterCacheMeta } | null> {
    const { pngPath } = this.getPaths(guid);
    const meta = await this.readCachedMeta(guid);
    if (!meta) return null;

    if (sourcePath) {
      try {
        const st = await fs.stat(sourcePath);
        // Allow small mtime tolerance; if source PSD was modified after caching, invalidate
        if (meta.sourceMtimeMs > 0 && Math.abs(st.mtimeMs - meta.sourceMtimeMs) > 2000) {
          return null;
        }
      } catch {
        // Source path unreachable: still serve existing cache
      }
    }

    return { pngPath, meta };
  }

  /**
   * Saves a PNG uploaded directly from the Unity Editor (Tier A — 100% pixel-exact).
   */
  async saveUnityRasterizedPng(
    guid: string,
    pngBuffer: Buffer,
    sourcePath?: string
  ): Promise<RasterCacheMeta> {
    await fs.mkdir(this.cacheDir, { recursive: true });
    const { pngPath, metaPath } = this.getPaths(guid);
    const dims = readImageDimensions(pngBuffer) ?? { width: 0, height: 0 };
    let sourceMtimeMs = 0;
    if (sourcePath) {
      try {
        sourceMtimeMs = (await fs.stat(sourcePath)).mtimeMs;
      } catch {
        // ignore stat errors
      }
    }

    const meta: RasterCacheMeta = {
      guid,
      source: 'unity-editor',
      sourceMtimeMs,
      width: dims.width,
      height: dims.height,
      cachedAt: new Date().toISOString(),
    };
    await Promise.all([
      fs.writeFile(pngPath, pngBuffer),
      fs.writeFile(metaPath, JSON.stringify(meta), 'utf8'),
    ]);
    return meta;
  }

  /**
   * Returns a cached PNG (preferring Tier A Unity Editor rasterization), or decodes
   * a `.psd`/`.psb` offline in Node.js (Tier B) and caches the resulting PNG.
   */
  async getOrRasterizePsd(
    guid: string,
    absPsdPath: string
  ): Promise<{ pngPath: string; meta: RasterCacheMeta } | null> {
    const existing = await this.getCachedPngIfValid(guid, absPsdPath);
    if (existing) return existing;

    const active = this.inFlight.get(guid);
    if (active) return active;

    const job = this.rasterizePsdOffline(guid, absPsdPath).finally(() => {
      this.inFlight.delete(guid);
    });
    this.inFlight.set(guid, job);
    return job;
  }

  private async rasterizePsdOffline(
    guid: string,
    absPsdPath: string
  ): Promise<{ pngPath: string; meta: RasterCacheMeta } | null> {
    if (!isPsdExt(path.extname(absPsdPath))) {
      return null;
    }

    try {
      const [psdBuf, stat] = await Promise.all([
        fs.readFile(absPsdPath),
        fs.stat(absPsdPath),
      ]);
      const arrayBuf = psdBuf.buffer.slice(
        psdBuf.byteOffset,
        psdBuf.byteOffset + psdBuf.byteLength
      );
      const psd = Psd.parse(arrayBuf);

      let metaText = '';
      try {
        metaText = await fs.readFile(`${absPsdPath}.meta`, 'utf8');
      } catch {
        // no .meta sidecar
      }

      const psdMeta = metaText ? parseUnityPsdImporterMeta(metaText) : null;
      let pngBuffer: Buffer;
      let outW: number;
      let outH: number;

      if (
        psdMeta?.isLayeredPsdImporter &&
        psdMeta.layers.length > 0 &&
        psdMeta.minMosaicWidth > 0 &&
        psdMeta.minMosaicHeight > 0
      ) {
        // Tier B Layered Mosaic reconstruction matching Unity's .psd.meta mosaicPosition & rect!
        outW = nextPowerOfTwo(psdMeta.minMosaicWidth + 4);
        outH = nextPowerOfTwo(psdMeta.minMosaicHeight + 4);
        const mosaicRgba = new Uint8Array(outW * outH * 4);

        const layersById = new Map<number, (typeof psd.layers)[number]>();
        const layersByName = new Map<string, Array<(typeof psd.layers)[number]>>();
        for (const layer of psd.layers) {
          const additional = layer as unknown as {
            additionalProperties?: { lyid?: number; layerId?: number };
            id?: number;
          };
          const lid =
            additional.id ??
            additional.additionalProperties?.lyid ??
            additional.additionalProperties?.layerId;
          if (typeof lid === 'number') {
            layersById.set(lid, layer);
          }
          const key = (layer.name ?? '').trim().toLowerCase();
          const bucket = layersByName.get(key) ?? [];
          bucket.push(layer);
          layersByName.set(key, bucket);
        }

        const usedLayers = new Set<(typeof psd.layers)[number]>();

        for (const entry of psdMeta.layers) {
          let matched =
            entry.layerId !== undefined
              ? layersById.get(entry.layerId)
              : undefined;

          if (!matched) {
            const candidates =
              layersByName.get(entry.name.trim().toLowerCase()) ?? [];
            // Prefer matching dimensions + unused layer (handles duplicate-name layers like rock_0..9!)
            matched =
              candidates.find(
                (l) =>
                  !usedLayers.has(l) &&
                  Math.abs(l.width - entry.unityRect.width) <= 2 &&
                  Math.abs(l.height - entry.unityRect.height) <= 2
              ) ??
              candidates.find((l) => !usedLayers.has(l)) ??
              candidates[0];
          }

          if (!matched || matched.width <= 0 || matched.height <= 0) continue;
          usedLayers.add(matched);

          try {
            const layerRgba = await matched.composite(true, false);
            const destX = Math.round(entry.unityRect.x);
            const destY = Math.max(
              0,
              Math.round(outH - (entry.unityRect.y + entry.unityRect.height))
            );
            const copyW = Math.min(
              matched.width,
              Math.round(entry.unityRect.width),
              outW - destX
            );
            const copyH = Math.min(
              matched.height,
              Math.round(entry.unityRect.height),
              outH - destY
            );
            if (copyW <= 0 || copyH <= 0) continue;

            for (let row = 0; row < copyH; row++) {
              const srcOff = row * matched.width * 4;
              const dstOff = ((destY + row) * outW + destX) * 4;
              mosaicRgba.set(
                layerRgba.subarray(srcOff, srcOff + copyW * 4),
                dstOff
              );
            }
          } catch {
            // skip undecodable layer
          }
        }

        pngBuffer = encodeRgbaToPng(mosaicRgba, outW, outH);
      } else {
        // Flat TextureImporter PSD -> render full composite image
        outW = psd.width;
        outH = psd.height;
        const compositeRgba = await psd.composite();
        pngBuffer = encodeRgbaToPng(compositeRgba, outW, outH);
      }

      await fs.mkdir(this.cacheDir, { recursive: true });
      const { pngPath, metaPath } = this.getPaths(guid);
      const meta: RasterCacheMeta = {
        guid,
        source: 'node-psd',
        sourceMtimeMs: stat.mtimeMs,
        width: outW,
        height: outH,
        cachedAt: new Date().toISOString(),
      };
      await Promise.all([
        fs.writeFile(pngPath, pngBuffer),
        fs.writeFile(metaPath, JSON.stringify(meta), 'utf8'),
      ]);
      return { pngPath, meta };
    } catch (err) {
      console.warn(`[PsdRasterCache] Failed offline decode for ${absPsdPath}:`, err);
      return null;
    }
  }
}
