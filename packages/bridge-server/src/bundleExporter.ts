import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  collectUnityPrefabExportImpact,
  stripCommentsFromProject,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import { LocalProjectStore } from './projectStore.js';
import {
  normalizeRelativeAssetPath,
  resolveLocalPlatformPath,
} from './unityPathUtils.js';

export interface ExportBundleResult {
  zipBuffer: Buffer;
  manifestJson: string;
  bundledFiles: string[];
  warnings: string[];
}

/**
 * Produces a portable, deterministic .uistudio.zip containing manifest.uistudio.json
 * plus all locally-uploaded sprites and fonts (Unity-synced assets keep their unityGuid
 * so the Unity Importer reuses them directly without duplicating assets).
 */
export async function buildUnityExportBundle(
  project: UIStudioProject,
  store: LocalProjectStore
): Promise<ExportBundleResult> {
  const zip = new JSZip();
  const bundledFiles: string[] = [];
  const warnings: string[] = [];

  const impact = collectUnityPrefabExportImpact(project);
  for (const entry of impact.directScreens) {
    const targetPath =
      entry.link.unityAssetPath || entry.link.sourcePrefabName || '(unknown path)';
    warnings.push(
      `Direct Unity Prefab overwrite: "${entry.featureName}/${entry.screenName}" will modify existing Unity prefab "${targetPath}" (GUID: ${entry.link.unityPrefabGuid}) on import.`
    );
  }
  for (const entry of impact.variantScreens) {
    const targetPath =
      entry.link.unityAssetPath || entry.link.sourcePrefabName || '(unknown path)';
    warnings.push(
      `Unity Prefab Variant: "${entry.featureName}/${entry.screenName}" will create/update a Prefab Variant inheriting from "${targetPath}" (GUID: ${entry.link.unityPrefabGuid}).`
    );
  }
  for (const dupGuid of impact.duplicateDirectGuids) {
    warnings.push(
      `Conflict: multiple screens target the same Unity prefab GUID (${dupGuid}) in Direct overwrite mode.`
    );
  }

  // Strip Studio-only comments and clean runtime URLs so Unity manifests are 100% deterministic & clean
  const cleanProject: UIStudioProject = JSON.parse(
    JSON.stringify(stripCommentsFromProject(project))
  );
  for (const sprite of Object.values(cleanProject.assets.sprites)) {
    delete sprite.url;
    if (sprite.source === 'local') {
      const full = store.resolveProjectAssetPath(project.id, sprite.path);
      if (full) {
        try {
          const data = await fs.readFile(full);
          zip.file(sprite.path, data);
          bundledFiles.push(sprite.path);
        } catch {
          warnings.push(`Missing local sprite file on disk: ${sprite.path}`);
        }
      }
    }
  }

  for (const font of Object.values(cleanProject.assets.fonts)) {
    delete font.url;
    if (font.source === 'local') {
      const full = store.resolveProjectAssetPath(project.id, font.path);
      if (full) {
        try {
          const data = await fs.readFile(full);
          zip.file(font.path, data);
          bundledFiles.push(font.path);
        } catch {
          warnings.push(`Missing local font file on disk: ${font.path}`);
        }
      }
    }
  }

  const manifestJson = JSON.stringify(cleanProject, null, 2);
  zip.file('manifest.uistudio.json', manifestJson);

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return { zipBuffer, manifestJson, bundledFiles, warnings };
}

/**
 * Writes the manifest & local assets directly into a connected Unity project folder
 * so the Unity Editor Importer can pick it up in 1 click.
 */
export async function exportDirectToUnityProject(
  project: UIStudioProject,
  unityProjectPath: string,
  store: LocalProjectStore,
  targetSubfolder = 'Assets/UIStudioExports'
): Promise<{ exportDir: string; manifestPath: string; warnings: string[] }> {
  const pathRes = resolveLocalPlatformPath(unityProjectPath);
  if (!pathRes.ok) {
    throw new Error(
      `Invalid local Unity project path: "${pathRes.original}". Please select a valid local Unity project folder.`
    );
  }
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const normalizedSubfolder = normalizeRelativeAssetPath(targetSubfolder);
  const exportDir = path.resolve(pathRes.resolved, normalizedSubfolder, safeName);
  await fs.mkdir(exportDir, { recursive: true });

  const { manifestJson, warnings } = await buildUnityExportBundle(
    project,
    store
  );
  const manifestPath = path.join(exportDir, 'manifest.uistudio.json');
  await fs.writeFile(manifestPath, manifestJson, 'utf8');

  // Copy local sprites & fonts alongside manifest
  for (const sprite of Object.values(project.assets.sprites)) {
    if (sprite.source !== 'local') continue;
    const src = store.resolveProjectAssetPath(project.id, sprite.path);
    if (!src) continue;
    const dst = path.join(exportDir, normalizeRelativeAssetPath(sprite.path));
    await fs.mkdir(path.dirname(dst), { recursive: true });
    try {
      await fs.copyFile(src, dst);
    } catch {
      // warning already collected
    }
  }

  for (const font of Object.values(project.assets.fonts)) {
    if (font.source !== 'local') continue;
    const src = store.resolveProjectAssetPath(project.id, font.path);
    if (!src) continue;
    const dst = path.join(exportDir, normalizeRelativeAssetPath(font.path));
    await fs.mkdir(path.dirname(dst), { recursive: true });
    try {
      await fs.copyFile(src, dst);
    } catch {
      // warning already collected
    }
  }

  return { exportDir, manifestPath, warnings };
}
