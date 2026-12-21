import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FontAsset, TmpTextStyleDefinition } from '@unity-ui-studio/schema';
import {
  isPathWithinRoot,
  normalizeRelativeAssetPath,
  resolveLocalPlatformPath,
} from './unityPathUtils.js';

const WEB_FONT_EXTS = new Set(['.ttf', '.otf', '.woff2']);
const TMP_STYLESHEET_SCRIPT_GUID = 'ab2114bdc8544297b417dfefe9f1e410';

export interface ResolvedUnityDiskFont {
  guid: string;
  absolutePath: string;
  unityAssetPath: string;
  format: 'ttf' | 'otf' | 'woff2';
  mimeType: string;
}

function getFontMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.otf':
      return 'font/otf';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'font/ttf';
  }
}

function getFontFormat(ext: string): 'ttf' | 'otf' | 'woff2' {
  switch (ext.toLowerCase()) {
    case '.otf':
      return 'otf';
    case '.woff2':
      return 'woff2';
    default:
      return 'ttf';
  }
}

export function stripTmpSdfSuffix(name: string): string {
  return name.replace(/[\s_-]+sdf([\s_-]+\d+)?$/i, '').trim();
}

function readMetaGuidSync(assetAbsPath: string): string | null {
  try {
    const metaPath = `${assetAbsPath}.meta`;
    if (!fsSync.existsSync(metaPath)) return null;
    const head = fsSync.readFileSync(metaPath, 'utf8').slice(0, 512);
    const m = head.match(/^\s*guid:\s*([0-9a-f]{32})\b/im);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\\\/g, '\\');
  }
  return s;
}

/**
 * Parses a Unity TextMeshPro `TMP_StyleSheet` YAML `.asset` file into a map of
 * style definitions (`m_Name`, `m_OpeningDefinition`, `m_ClosingDefinition`).
 */
export function parseTmpStyleSheetYaml(
  yamlText: string
): Record<string, TmpTextStyleDefinition> {
  const result: Record<string, TmpTextStyleDefinition> = {};
  const listIdx = yamlText.indexOf('m_StyleList:');
  if (listIdx === -1) return result;

  const lines = yamlText.slice(listIdx).split(/\r?\n/);
  let currentName: string | null = null;
  let currentOpen = '';
  let currentClose = '';

  const flush = () => {
    if (currentName && currentName.trim().length > 0) {
      const cleanName = currentName.trim();
      result[cleanName] = {
        name: cleanName,
        openingDefinition: currentOpen,
        closingDefinition: currentClose,
      };
    }
    currentName = null;
    currentOpen = '';
    currentClose = '';
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Stop when leaving m_StyleList (new top-level YAML property at <= 2 spaces indent)
    if (/^\s{0,2}[A-Za-z_][A-Za-z0-9_]*:/.test(line) && !line.trimStart().startsWith('-')) {
      break;
    }
    const nameMatch = line.match(/^\s*-\s*m_Name:\s*(.*)$/);
    if (nameMatch) {
      flush();
      currentName = unquoteYamlScalar(nameMatch[1]);
      continue;
    }
    if (currentName === null) continue;

    const openMatch = line.match(/^\s+m_OpeningDefinition:\s*(.*)$/);
    if (openMatch) {
      currentOpen = unquoteYamlScalar(openMatch[1]);
      continue;
    }
    const closeMatch = line.match(/^\s+m_ClosingDefinition:\s*(.*)$/);
    if (closeMatch) {
      currentClose = unquoteYamlScalar(closeMatch[1]);
      continue;
    }
  }
  flush();

  return result;
}

/**
 * Resolves missing `unityFontGuid` / `url` on Unity Static SDF TMP `FontAsset`
 * entries by matching against known `.ttf`/`.otf`/`.woff2` fonts in the same
 * collection or sibling files on disk under `unityRoot`.
 */
export function hydrateStaticSdfFontsSync(
  fonts: FontAsset[],
  unityRoot?: string,
  onRegisterFont?: (resolved: ResolvedUnityDiskFont) => void
): number {
  const byDirAndBase = new Map<string, FontAsset>();
  const byBase = new Map<string, FontAsset>();

  for (const f of fonts) {
    if (!f.unityFontGuid) continue;
    const rel = (f.unityAssetPath || f.path || '').replace(/\\/g, '/');
    const ext = path.extname(rel).toLowerCase();
    if (ext && !WEB_FONT_EXTS.has(ext)) continue;
    const base = path.basename(rel, ext).toLowerCase();
    const dir = path.posix.dirname(rel).toLowerCase();
    if (base) {
      byDirAndBase.set(`${dir}/${base}`, f);
      if (!byBase.has(base)) byBase.set(base, f);
    }
    const nameKey = f.name.trim().toLowerCase();
    if (nameKey && !byBase.has(nameKey)) {
      byBase.set(nameKey, f);
    }
  }

  const rootRes = unityRoot ? resolveLocalPlatformPath(unityRoot) : null;
  const resolvedRoot = rootRes?.ok ? rootRes.resolved : null;
  const dirCache = new Map<string, string[]>();

  const readDirSafe = (absDir: string): string[] => {
    const cached = dirCache.get(absDir);
    if (cached) return cached;
    try {
      const entries = fsSync.readdirSync(absDir);
      dirCache.set(absDir, entries);
      return entries;
    } catch {
      dirCache.set(absDir, []);
      return [];
    }
  };

  let hydratedCount = 0;

  for (const f of fonts) {
    if (f.source !== 'unity-sync') continue;
    if (f.unityFontGuid) {
      if (!f.url) f.url = `/api/unity/asset/${f.unityFontGuid}`;
      continue;
    }

    const rel = (f.unityAssetPath || f.path || '').replace(/\\/g, '/');
    const ext = path.extname(rel);
    const rawBase = path.basename(rel, ext) || f.name;
    const stripped = stripTmpSdfSuffix(rawBase).toLowerCase();
    const strippedName = stripTmpSdfSuffix(f.name).toLowerCase();
    const dir = path.posix.dirname(rel).toLowerCase();

    // 1. Match against already-known .ttf/.otf fonts in catalog/project
    const matched =
      byDirAndBase.get(`${dir}/${stripped}`) ??
      byDirAndBase.get(`${dir}/${strippedName}`) ??
      byBase.get(stripped) ??
      byBase.get(strippedName);

    if (matched?.unityFontGuid) {
      f.unityFontGuid = matched.unityFontGuid;
      f.format = matched.format;
      f.url = `/api/unity/asset/${matched.unityFontGuid}`;
      if (resolvedRoot && (matched.unityAssetPath || matched.path)) {
        const matchedRel = normalizeRelativeAssetPath(
          matched.unityAssetPath || matched.path
        );
        const matchedAbs = path.resolve(resolvedRoot, matchedRel);
        if (isPathWithinRoot(matchedAbs, resolvedRoot)) {
          onRegisterFont?.({
            guid: matched.unityFontGuid,
            absolutePath: matchedAbs,
            unityAssetPath: matchedRel,
            format: matched.format,
            mimeType: getFontMimeType(path.extname(matchedAbs)),
          });
        }
      }
      hydratedCount++;
      continue;
    }

    // 2. Fallback: look for a sibling .ttf/.otf/.woff2 file on disk in the same Unity folder
    if (resolvedRoot && rel) {
      const absAssetPath = path.resolve(
        resolvedRoot,
        normalizeRelativeAssetPath(rel)
      );
      if (!isPathWithinRoot(absAssetPath, resolvedRoot)) continue;
      const absDir = path.dirname(absAssetPath);
      const siblings = readDirSafe(absDir);

      let foundFile: string | null = null;
      for (const entry of siblings) {
        const entryExt = path.extname(entry).toLowerCase();
        if (!WEB_FONT_EXTS.has(entryExt)) continue;
        const entryBase = path.basename(entry, path.extname(entry)).toLowerCase();
        if (entryBase === stripped || entryBase === strippedName) {
          foundFile = entry;
          break;
        }
      }

      if (foundFile) {
        const foundAbs = path.join(absDir, foundFile);
        const foundGuid = readMetaGuidSync(foundAbs);
        if (foundGuid) {
          const foundRel = path.relative(resolvedRoot, foundAbs).replace(/\\/g, '/');
          const foundFormat = getFontFormat(path.extname(foundFile));
          f.unityFontGuid = foundGuid;
          f.format = foundFormat;
          f.url = `/api/unity/asset/${foundGuid}`;
          onRegisterFont?.({
            guid: foundGuid,
            absolutePath: foundAbs,
            unityAssetPath: foundRel,
            format: foundFormat,
            mimeType: getFontMimeType(path.extname(foundFile)),
          });
          hydratedCount++;
        }
      }
    }
  }

  return hydratedCount;
}

const tmpStyleCache = new Map<
  string,
  { loadedAt: number; styles: Record<string, TmpTextStyleDefinition> }
>();
const tmpStyleInFlight = new Map<
  string,
  Promise<Record<string, TmpTextStyleDefinition> | undefined>
>();
const TMP_STYLE_CACHE_TTL_MS = 5 * 60_000;

export function clearTmpStyleDiskCache(): void {
  tmpStyleCache.clear();
  tmpStyleInFlight.clear();
}

/**
 * Synchronous zero-I/O cache lookup for previously discovered Unity TMP styles.
 */
export function getCachedTmpStyles(
  unityRoot?: string
): Record<string, TmpTextStyleDefinition> | undefined {
  if (!unityRoot) return undefined;
  const rootRes = resolveLocalPlatformPath(unityRoot);
  if (!rootRes.ok) return undefined;
  const cached = tmpStyleCache.get(rootRes.resolved);
  if (cached && Date.now() - cached.loadedAt < TMP_STYLE_CACHE_TTL_MS) {
    return Object.keys(cached.styles).length > 0 ? cached.styles : undefined;
  }
  return undefined;
}

async function readMetaGuidAsync(assetAbsPath: string): Promise<string | null> {
  try {
    const raw = await fs.readFile(`${assetAbsPath}.meta`, 'utf8');
    const head = raw.slice(0, 512);
    const m = head.match(/^\s*guid:\s*([0-9a-f]{32})\b/im);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Non-blocking async discovery of Unity TextMeshPro `TMP_StyleSheet` assets on disk.
 * Yields cooperatively to the event loop so large Unity `Assets/` trees never freeze
 * the Electron main process or Bridge Server.
 */
export async function loadTmpStylesFromUnityProject(
  unityRoot?: string
): Promise<Record<string, TmpTextStyleDefinition> | undefined> {
  if (!unityRoot) return undefined;
  const rootRes = resolveLocalPlatformPath(unityRoot);
  if (!rootRes.ok) return undefined;
  const resolvedRoot = rootRes.resolved;

  const cached = tmpStyleCache.get(resolvedRoot);
  if (cached && Date.now() - cached.loadedAt < TMP_STYLE_CACHE_TTL_MS) {
    return Object.keys(cached.styles).length > 0 ? cached.styles : undefined;
  }

  const existing = tmpStyleInFlight.get(resolvedRoot);
  if (existing) return existing;

  const task = (async (): Promise<Record<string, TmpTextStyleDefinition> | undefined> => {
    const assetsDir = path.join(resolvedRoot, 'Assets');
    try {
      const st = await fs.stat(assetsDir);
      if (!st.isDirectory()) return undefined;
    } catch {
      return undefined;
    }

    let defaultStyleSheetGuid: string | null = null;
    const discoveredSheets: Array<{
      name: string;
      guid: string | null;
      absPath: string;
      styles: Record<string, TmpTextStyleDefinition>;
    }> = [];

    const SKIP_DIRS = new Set(['.git', 'node_modules', 'Library', 'Temp', 'Logs', 'obj']);
    const queue: Array<{ dir: string; depth: number }> = [{ dir: assetsDir, depth: 0 }];
    let visitedDirs = 0;

    while (queue.length > 0) {
      const { dir, depth } = queue.pop()!;
      if (depth > 10) continue;

      if (++visitedDirs % 24 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }

      let entries: fsSync.Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }

      const dirLower = dir.toLowerCase();
      const inStyleOrTmpDir =
        dirLower.includes('textmesh') ||
        dirLower.includes('style') ||
        dirLower.includes('resources');

      for (const ent of entries) {
        if (ent.isDirectory()) {
          if (!SKIP_DIRS.has(ent.name)) {
            queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
          }
          continue;
        }
        if (!ent.isFile() || !ent.name.endsWith('.asset')) continue;

        const lower = ent.name.toLowerCase();
        if (
          !inStyleOrTmpDir &&
          !lower.includes('style') &&
          !lower.includes('tmp')
        ) {
          continue;
        }

        const absPath = path.join(dir, ent.name);
        let head: string;
        try {
          const stat = await fs.stat(absPath);
          if (stat.size > 512 * 1024) continue;
          const fh = await fs.open(absPath, 'r');
          try {
            const buf = Buffer.alloc(Math.min(stat.size, 2048));
            const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
            head = buf.subarray(0, bytesRead).toString('utf8');
          } finally {
            await fh.close();
          }
        } catch {
          continue;
        }

        if (!head.startsWith('%YAML')) continue;

        if (head.includes('m_defaultStyleSheet:')) {
          const m = head.match(/m_defaultStyleSheet:\s*\{[^}]*guid:\s*([0-9a-f]{32})/i);
          if (m) defaultStyleSheetGuid = m[1].toLowerCase();
        }

        if (
          head.includes(TMP_STYLESHEET_SCRIPT_GUID) ||
          head.includes('m_StyleList:')
        ) {
          try {
            const full = await fs.readFile(absPath, 'utf8');
            const parsed = parseTmpStyleSheetYaml(full);
            if (Object.keys(parsed).length > 0) {
              discoveredSheets.push({
                name: path.basename(absPath, '.asset'),
                guid: await readMetaGuidAsync(absPath),
                absPath,
                styles: parsed,
              });
            }
          } catch {
            // ignore unreadable asset
          }
        }
      }
    }

    discoveredSheets.sort((a, b) => {
      const rank = (s: (typeof discoveredSheets)[number]) => {
        if (defaultStyleSheetGuid && s.guid === defaultStyleSheetGuid) return 2;
        if (s.name.toLowerCase() === 'default style sheet') return 0;
        return 1;
      };
      return rank(a) - rank(b);
    });

    const merged: Record<string, TmpTextStyleDefinition> = {};
    for (const sheet of discoveredSheets) {
      for (const [k, def] of Object.entries(sheet.styles)) {
        merged[k] = def;
      }
    }

    tmpStyleCache.set(resolvedRoot, { loadedAt: Date.now(), styles: merged });
    return Object.keys(merged).length > 0 ? merged : undefined;
  })();

  tmpStyleInFlight.set(resolvedRoot, task);
  try {
    return await task;
  } finally {
    if (tmpStyleInFlight.get(resolvedRoot) === task) {
      tmpStyleInFlight.delete(resolvedRoot);
    }
  }
}

/**
 * Project-agnostic discovery of Unity TextMeshPro `TMP_StyleSheet` assets on disk:
 * 1. Locates `TMP Settings.asset` (or any asset containing `m_defaultStyleSheet:`) under `Assets/`
 *    and reads the configured default stylesheet GUID.
 * 2. Scans `TMP_StyleSheet` YAML assets (matching Unity TMP's official script GUID or `m_StyleList:`)
 *    under `Assets/` so project styles work regardless of asset name or folder structure.
 * 3. Merges in Unity TMP precedence order: built-in "Default Style Sheet" -> other sheets ->
 *    the project's `TMP_Settings.defaultStyleSheet`.
 */
export function loadTmpStylesFromUnityProjectSync(
  unityRoot?: string
): Record<string, TmpTextStyleDefinition> | undefined {
  if (!unityRoot) return undefined;
  const rootRes = resolveLocalPlatformPath(unityRoot);
  if (!rootRes.ok) return undefined;
  const resolvedRoot = rootRes.resolved;
  const assetsDir = path.join(resolvedRoot, 'Assets');
  if (!fsSync.existsSync(assetsDir)) return undefined;

  const cached = tmpStyleCache.get(resolvedRoot);
  if (cached && Date.now() - cached.loadedAt < TMP_STYLE_CACHE_TTL_MS) {
    return Object.keys(cached.styles).length > 0 ? cached.styles : undefined;
  }

  let defaultStyleSheetGuid: string | null = null;
  const discoveredSheets: Array<{
    name: string;
    guid: string | null;
    absPath: string;
    styles: Record<string, TmpTextStyleDefinition>;
  }> = [];

  const SKIP_DIRS = new Set(['.git', 'node_modules', 'Library', 'Temp', 'Logs', 'obj']);

  const walk = (dir: string, depth: number) => {
    if (depth > 10) return;
    let entries: fsSync.Dirent[];
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) {
          walk(path.join(dir, ent.name), depth + 1);
        }
        continue;
      }
      if (!ent.isFile() || !ent.name.endsWith('.asset')) continue;

      const absPath = path.join(dir, ent.name);
      const lower = ent.name.toLowerCase();
      const inStyleOrTmpDir =
        dir.toLowerCase().includes('textmesh') ||
        dir.toLowerCase().includes('style') ||
        dir.toLowerCase().includes('resources');

      // Fast filter: only read candidate .asset files (TMP Settings, Style Sheets, or assets in TMP/Resources/Style folders)
      if (
        !inStyleOrTmpDir &&
        !lower.includes('style') &&
        !lower.includes('tmp')
      ) {
        continue;
      }

      let head: string;
      try {
        const stat = fsSync.statSync(absPath);
        if (stat.size > 512 * 1024) continue; // Skip large binary/atlas .asset files
        const fd = fsSync.openSync(absPath, 'r');
        const buf = Buffer.alloc(Math.min(stat.size, 2048));
        fsSync.readSync(fd, buf, 0, buf.length, 0);
        fsSync.closeSync(fd);
        head = buf.toString('utf8');
      } catch {
        continue;
      }

      if (!head.startsWith('%YAML')) continue;

      if (head.includes('m_defaultStyleSheet:')) {
        const m = head.match(/m_defaultStyleSheet:\s*\{[^}]*guid:\s*([0-9a-f]{32})/i);
        if (m) defaultStyleSheetGuid = m[1].toLowerCase();
      }

      if (
        head.includes(TMP_STYLESHEET_SCRIPT_GUID) ||
        head.includes('m_StyleList:')
      ) {
        try {
          const full = fsSync.readFileSync(absPath, 'utf8');
          const parsed = parseTmpStyleSheetYaml(full);
          if (Object.keys(parsed).length > 0) {
            discoveredSheets.push({
              name: path.basename(absPath, '.asset'),
              guid: readMetaGuidSync(absPath),
              absPath,
              styles: parsed,
            });
          }
        } catch {
          // ignore unreadable asset
        }
      }
    }
  };

  walk(assetsDir, 0);

  // Merge in Unity TMP precedence: built-in Default Style Sheet -> other sheets -> TMP_Settings default sheet
  discoveredSheets.sort((a, b) => {
    const rank = (s: (typeof discoveredSheets)[number]) => {
      if (defaultStyleSheetGuid && s.guid === defaultStyleSheetGuid) return 2;
      if (s.name.toLowerCase() === 'default style sheet') return 0;
      return 1;
    };
    return rank(a) - rank(b);
  });

  const merged: Record<string, TmpTextStyleDefinition> = {};
  for (const sheet of discoveredSheets) {
    for (const [k, def] of Object.entries(sheet.styles)) {
      merged[k] = def;
    }
  }

  tmpStyleCache.set(resolvedRoot, { loadedAt: Date.now(), styles: merged });
  return Object.keys(merged).length > 0 ? merged : undefined;
}
