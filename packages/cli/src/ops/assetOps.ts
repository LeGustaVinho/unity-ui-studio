import {
  AssetFavoriteKind,
  createId,
  makeAssetFavoriteKey,
  NineSliceBorder,
  SpriteAsset,
  SpriteAtlasAsset,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  resolveAtlasRef,
  resolveFontRef,
  resolveSpriteRef,
  resolveTemplateRef,
} from '../core/refs.js';
import { assertValidProject } from './projectOps.js';

export function updateSpriteMetaOp(
  project: UIStudioProject,
  spriteRef: string,
  partial: {
    name?: string;
    pixelsPerUnit?: number;
    border?: NineSliceBorder;
  }
): SpriteAsset {
  const sp = resolveSpriteRef(project, spriteRef);
  if (partial.name !== undefined) sp.name = partial.name.trim() || sp.name;
  if (partial.pixelsPerUnit !== undefined) sp.pixelsPerUnit = partial.pixelsPerUnit;
  if (partial.border !== undefined) sp.border = { ...partial.border };
  assertValidProject(project);
  return sp;
}

export function deleteSpriteOp(
  project: UIStudioProject,
  spriteRef: string
): { deletedSpriteId: string } {
  const sp = resolveSpriteRef(project, spriteRef);
  delete project.assets.sprites[sp.id];
  if (project.assets.spriteAtlases) {
    for (const atlas of Object.values(project.assets.spriteAtlases)) {
      atlas.spriteIds = atlas.spriteIds.filter((id) => id !== sp.id);
    }
  }
  return { deletedSpriteId: sp.id };
}

export function deleteFontOp(
  project: UIStudioProject,
  fontRef: string
): { deletedFontId: string } {
  const fn = resolveFontRef(project, fontRef);
  delete project.assets.fonts[fn.id];
  return { deletedFontId: fn.id };
}

export function createSpriteAtlasOp(
  project: UIStudioProject,
  name: string,
  spriteRefs: string[] = []
): SpriteAtlasAsset {
  if (!project.assets.spriteAtlases) {
    project.assets.spriteAtlases = {};
  }
  const spriteIds = spriteRefs.map((r) => resolveSpriteRef(project, r).id);
  const id = createId('atlas');
  const atlas: SpriteAtlasAsset = {
    id,
    name: name.trim() || 'SpriteAtlas',
    path: `assets/atlases/${name.trim().replace(/\s+/g, '_') || id}.spriteatlas`,
    spriteIds: Array.from(new Set(spriteIds)),
    source: 'local',
  };
  project.assets.spriteAtlases[id] = atlas;
  assertValidProject(project);
  return atlas;
}

export function updateSpriteAtlasOp(
  project: UIStudioProject,
  atlasRef: string,
  opts: { name?: string; spriteRefs?: string[] }
): SpriteAtlasAsset {
  const atlas = resolveAtlasRef(project, atlasRef);
  if (opts.name !== undefined) atlas.name = opts.name.trim() || atlas.name;
  if (opts.spriteRefs !== undefined) {
    atlas.spriteIds = Array.from(
      new Set(opts.spriteRefs.map((r) => resolveSpriteRef(project, r).id))
    );
  }
  assertValidProject(project);
  return atlas;
}

export function deleteSpriteAtlasOp(
  project: UIStudioProject,
  atlasRef: string
): { deletedAtlasId: string } {
  const atlas = resolveAtlasRef(project, atlasRef);
  if (project.assets.spriteAtlases) {
    delete project.assets.spriteAtlases[atlas.id];
  }
  return { deletedAtlasId: atlas.id };
}

export function toggleFavoriteAssetOp(
  project: UIStudioProject,
  kind: AssetFavoriteKind,
  ref: string
): { key: string; favorited: boolean } {
  let id: string;
  if (kind === 'sprite') id = resolveSpriteRef(project, ref).id;
  else if (kind === 'font') id = resolveFontRef(project, ref).id;
  else if (kind === 'atlas') id = resolveAtlasRef(project, ref).id;
  else id = resolveTemplateRef(project, ref).id;

  const key = makeAssetFavoriteKey(kind, id);
  const current = new Set(project.assets.favorites ?? []);
  let favorited: boolean;
  if (current.has(key)) {
    current.delete(key);
    favorited = false;
  } else {
    current.add(key);
    favorited = true;
  }
  project.assets.favorites = Array.from(current);
  return { key, favorited };
}
