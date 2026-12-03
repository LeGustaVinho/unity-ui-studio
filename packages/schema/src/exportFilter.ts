import {
  FeatureGroup,
  FontAsset,
  PrefabAsset,
  ScreenDocument,
  SpriteAsset,
  SpriteAtlasAsset,
  SpriteStateData,
  UINode,
  UIStudioProject,
} from './types.js';

function collectSpriteState(
  state: SpriteStateData | undefined,
  spriteIds: Set<string>
): void {
  if (!state) return;
  if (state.highlightedSpriteId) spriteIds.add(state.highlightedSpriteId);
  if (state.pressedSpriteId) spriteIds.add(state.pressedSpriteId);
  if (state.selectedSpriteId) spriteIds.add(state.selectedSpriteId);
  if (state.disabledSpriteId) spriteIds.add(state.disabledSpriteId);
}

function collectNodeAssetAndPrefabRefs(
  nodes: Record<string, UINode>,
  prefabIds: Set<string>,
  spriteIds: Set<string>,
  fontIds: Set<string>,
  atlasIds: Set<string>
): void {
  for (const node of Object.values(nodes)) {
    if (node.prefabInstance) {
      prefabIds.add(node.prefabInstance.prefabId);
      for (const ov of node.prefabInstance.overrides ?? []) {
        if (typeof ov.value !== 'string' || !ov.value) continue;
        const p = ov.propertyPath.toLowerCase();
        if (p.endsWith('spriteatlasid')) {
          atlasIds.add(ov.value);
        } else if (
          p.endsWith('spriteid') ||
          p.endsWith('textureid') ||
          p.endsWith('imageid')
        ) {
          spriteIds.add(ov.value);
        } else if (p.endsWith('fontid')) {
          fontIds.add(ov.value);
        }
      }
    }

    for (const comp of node.components ?? []) {
      switch (comp.type) {
        case 'Image':
          if (comp.spriteId) spriteIds.add(comp.spriteId);
          if (comp.spriteAtlasId) atlasIds.add(comp.spriteAtlasId);
          break;
        case 'RawImage':
          if (comp.textureId) spriteIds.add(comp.textureId);
          break;
        case 'TMP_Text':
          if (comp.fontId) fontIds.add(comp.fontId);
          break;
        case 'Button':
        case 'Toggle':
        case 'Slider':
        case 'Scrollbar':
          collectSpriteState(comp.spriteState, spriteIds);
          break;
        case 'TMP_Dropdown':
          collectSpriteState(comp.spriteState, spriteIds);
          for (const opt of comp.options ?? []) {
            if (opt.imageId) spriteIds.add(opt.imageId);
          }
          break;
      }
    }
  }
}

/**
 * Produces a self-contained, schema-valid UIStudioProject containing ONLY the
 * selected Features, their Screens/Popups (including Alternatives/States),
 * their Transitions, and transitively referenced Templates, Sprites, and Fonts.
 */
export function filterProjectByFeatures(
  project: UIStudioProject,
  selectedFeatureIds: string[]
): UIStudioProject {
  const selectedSet = new Set(selectedFeatureIds);
  const featureOrder = project.featureOrder.filter(
    (fid) => selectedSet.has(fid) && Boolean(project.features[fid])
  );
  for (const fid of selectedFeatureIds) {
    if (project.features[fid] && !featureOrder.includes(fid)) {
      featureOrder.push(fid);
    }
  }

  const features: Record<string, FeatureGroup> = {};
  const screens: Record<string, ScreenDocument> = {};
  const referencedPrefabIds = new Set<string>();
  const referencedSpriteIds = new Set<string>();
  const referencedFontIds = new Set<string>();
  const referencedAtlasIds = new Set<string>();

  for (const fid of featureOrder) {
    const feat = project.features[fid];
    if (!feat) continue;
    features[fid] = feat;

    for (const screenId of feat.screenIds ?? []) {
      const sc = project.screens[screenId];
      if (!sc) continue;
      screens[screenId] = sc;

      collectNodeAssetAndPrefabRefs(
        sc.nodes,
        referencedPrefabIds,
        referencedSpriteIds,
        referencedFontIds,
        referencedAtlasIds
      );

      if (sc.alternatives) {
        for (const alt of Object.values(sc.alternatives)) {
          collectNodeAssetAndPrefabRefs(
            alt.nodes,
            referencedPrefabIds,
            referencedSpriteIds,
            referencedFontIds,
            referencedAtlasIds
          );
        }
      }
    }
  }

  // Transitively collect nested templates and all sprites/fonts referenced inside them
  const prefabs: Record<string, PrefabAsset> = {};
  const queue = Array.from(referencedPrefabIds);
  const visitedPrefabs = new Set<string>();

  while (queue.length > 0) {
    const pid = queue.shift()!;
    if (visitedPrefabs.has(pid)) continue;
    visitedPrefabs.add(pid);

    const prefab = project.prefabs[pid];
    if (!prefab) continue;
    prefabs[pid] = prefab;

    const nestedPrefabIds = new Set<string>();
    collectNodeAssetAndPrefabRefs(
      prefab.nodes,
      nestedPrefabIds,
      referencedSpriteIds,
      referencedFontIds,
      referencedAtlasIds
    );
    for (const npid of nestedPrefabIds) {
      if (!visitedPrefabs.has(npid)) {
        queue.push(npid);
      }
    }
  }

  // Keep transitions belonging to selected features or sourced from kept screens
  const transitions: UIStudioProject['transitions'] = {};
  for (const [tid, tr] of Object.entries(project.transitions)) {
    if (selectedSet.has(tr.featureId) || Boolean(screens[tr.sourceScreenId])) {
      transitions[tid] = tr;
    }
  }

  // Filter sprites & fonts to only those referenced by the kept screens/templates
  const sprites: Record<string, SpriteAsset> = {};
  for (const sid of referencedSpriteIds) {
    if (project.assets.sprites[sid]) {
      sprites[sid] = project.assets.sprites[sid];
    }
  }

  const fonts: Record<string, FontAsset> = {};
  for (const fid of referencedFontIds) {
    if (project.assets.fonts[fid]) {
      fonts[fid] = project.assets.fonts[fid];
    }
  }

  // Keep SpriteAtlases explicitly referenced or containing any kept sprite
  const spriteAtlases: Record<string, SpriteAtlasAsset> = {};
  for (const [aid, atlas] of Object.entries(project.assets.spriteAtlases ?? {})) {
    const keptMemberIds = atlas.spriteIds.filter((sid) => Boolean(sprites[sid]));
    if (referencedAtlasIds.has(aid) || keptMemberIds.length > 0) {
      spriteAtlases[aid] = {
        ...atlas,
        spriteIds: keptMemberIds,
      };
    }
  }

  return {
    ...project,
    featureOrder,
    features,
    screens,
    prefabs,
    transitions,
    assets: {
      sprites,
      fonts,
      ...(Object.keys(spriteAtlases).length > 0 ? { spriteAtlases } : {}),
    },
  };
}
