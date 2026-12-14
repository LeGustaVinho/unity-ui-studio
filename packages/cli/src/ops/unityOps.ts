import type {
  UIStudioProject,
  UnityProjectLink,
  UnitySyncCatalogSummary,
} from '@unity-ui-studio/schema';
import { assertValidProject } from './projectOps.js';

export interface UnityCatalogMergeResult {
  projectPath: string;
  syncedAt: string;
  spritesUpserted: number;
  spritesPruned: number;
  fontsUpserted: number;
  fontsPruned: number;
  atlasesUpserted: number;
  atlasesPruned: number;
  prefabsPruned: number;
}

/**
 * Headless equivalent of web-editor's applyUnityCatalogSummaryToDraft:
 * - Preserves all source === 'local' assets untouched.
 * - Upserts synced Unity sprites, fonts, and SpriteAtlases.
 * - Prunes removed source === 'unity-sync' sprites, fonts, atlases, and cached prefabs.
 * - Updates project.unityLink metadata.
 */
export function mergeUnityCatalogSummaryOp(
  project: UIStudioProject,
  summary: UnitySyncCatalogSummary
): UnityCatalogMergeResult {
  project.unityLink = {
    ...project.unityLink,
    projectPath: summary.projectPath,
    scanFolders: project.unityLink?.scanFolders ?? ['Assets'],
    lastSyncedAt: summary.syncedAt,
    unityEditorConnected: true,
  };

  let spritesPruned = 0;
  const validSpriteIds = new Set(summary.sprites.map((s) => s.id));
  for (const [id, sp] of Object.entries(project.assets.sprites)) {
    if (sp.source === 'unity-sync' && !validSpriteIds.has(id)) {
      delete project.assets.sprites[id];
      spritesPruned++;
    }
  }
  for (const sp of summary.sprites) {
    const prev = project.assets.sprites[sp.id];
    project.assets.sprites[sp.id] = {
      ...sp,
      spriteRect: sp.spriteRect ?? prev?.spriteRect,
    };
  }

  let fontsPruned = 0;
  const validFontIds = new Set(summary.fonts.map((f) => f.id));
  for (const [id, fn] of Object.entries(project.assets.fonts)) {
    if (fn.source === 'unity-sync' && !validFontIds.has(id)) {
      delete project.assets.fonts[id];
      fontsPruned++;
    }
  }
  for (const fn of summary.fonts) {
    project.assets.fonts[fn.id] = fn;
  }

  let atlasesPruned = 0;
  const nextAtlases = summary.spriteAtlases ?? [];
  const validAtlasIds = new Set(nextAtlases.map((a) => a.id));
  if (project.assets.spriteAtlases) {
    for (const [id, atlas] of Object.entries(project.assets.spriteAtlases)) {
      if (atlas.source === 'unity-sync' && !validAtlasIds.has(id)) {
        delete project.assets.spriteAtlases[id];
        atlasesPruned++;
      }
    }
  }
  if (nextAtlases.length > 0) {
    if (!project.assets.spriteAtlases) {
      project.assets.spriteAtlases = {};
    }
    for (const atlas of nextAtlases) {
      project.assets.spriteAtlases[atlas.id] = atlas;
    }
  }

  if (summary.tmpStyles && Object.keys(summary.tmpStyles).length > 0) {
    project.assets.tmpStyles = {
      ...(project.assets.tmpStyles ?? {}),
      ...summary.tmpStyles,
    };
  }

  let prefabsPruned = 0;
  const validPrefabIds = new Set(summary.prefabs.map((p) => p.id));
  for (const [pid, prefab] of Object.entries(project.prefabs)) {
    if (prefab.source === 'unity-sync' && !validPrefabIds.has(pid)) {
      delete project.prefabs[pid];
      prefabsPruned++;
    }
  }

  assertValidProject(project);
  return {
    projectPath: summary.projectPath,
    syncedAt: summary.syncedAt,
    spritesUpserted: summary.sprites.length,
    spritesPruned,
    fontsUpserted: summary.fonts.length,
    fontsPruned,
    atlasesUpserted: nextAtlases.length,
    atlasesPruned,
    prefabsPruned,
  };
}

export function setUnityLinkOp(
  project: UIStudioProject,
  input: {
    projectPath?: string;
    scanFolders?: string[];
    preferredEditorVersion?: string;
  }
): UnityProjectLink {
  const normalizedFolders =
    input.scanFolders && input.scanFolders.length > 0
      ? input.scanFolders
          .map((f) => f.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
          .filter(Boolean)
      : undefined;
  const next: UnityProjectLink = {
    projectPath: input.projectPath?.trim() ?? project.unityLink?.projectPath ?? '',
    scanFolders:
      normalizedFolders && normalizedFolders.length > 0
        ? normalizedFolders
        : project.unityLink?.scanFolders ?? ['Assets'],
    ...(project.unityLink?.lastSyncedAt
      ? { lastSyncedAt: project.unityLink.lastSyncedAt }
      : {}),
    ...(project.unityLink?.unityEditorConnected !== undefined
      ? { unityEditorConnected: project.unityLink.unityEditorConnected }
      : {}),
    ...(input.preferredEditorVersion !== undefined
      ? { preferredEditorVersion: input.preferredEditorVersion }
      : project.unityLink?.preferredEditorVersion
        ? { preferredEditorVersion: project.unityLink.preferredEditorVersion }
        : {}),
  };
  project.unityLink = next;
  assertValidProject(project);
  return next;
}
