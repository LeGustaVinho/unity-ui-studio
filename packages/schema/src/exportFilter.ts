import {
  FeatureGroup,
  FontAsset,
  PrefabAsset,
  ScreenAlternative,
  ScreenDocument,
  ScreenKind,
  ScreenUnityPrefabLink,
  SpriteAsset,
  SpriteAtlasAsset,
  SpriteStateData,
  UIComponent,
  UINode,
  UIStudioProject,
  UnityPrefabNodeBinding,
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

function collectComponentAssetRefs(
  comp: UIComponent,
  spriteIds: Set<string>,
  fontIds: Set<string>,
  atlasIds: Set<string>
): void {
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

function collectOverrideValueRefs(
  propertyPath: string,
  value: unknown,
  prefabIds: Set<string>,
  spriteIds: Set<string>,
  fontIds: Set<string>,
  atlasIds: Set<string>
): void {
  const p = propertyPath.toLowerCase();
  if (p === 'prefabinstance.prefabid' && typeof value === 'string' && value) {
    prefabIds.add(value);
    return;
  }
  if (p.endsWith('spritestate') && value && typeof value === 'object') {
    collectSpriteState(value as SpriteStateData, spriteIds);
    return;
  }
  if (typeof value !== 'string' || !value) return;
  if (p.endsWith('spriteatlasid')) {
    atlasIds.add(value);
  } else if (
    p.endsWith('spriteid') ||
    p.endsWith('textureid') ||
    p.endsWith('imageid')
  ) {
    spriteIds.add(value);
  } else if (p.endsWith('fontid')) {
    fontIds.add(value);
  }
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
        collectOverrideValueRefs(
          ov.propertyPath,
          ov.value,
          prefabIds,
          spriteIds,
          fontIds,
          atlasIds
        );
      }
    }

    for (const comp of node.components ?? []) {
      collectComponentAssetRefs(comp, spriteIds, fontIds, atlasIds);
    }
  }
}

function collectAlternativeAssetAndPrefabRefs(
  alt: ScreenAlternative,
  prefabIds: Set<string>,
  spriteIds: Set<string>,
  fontIds: Set<string>,
  atlasIds: Set<string>
): void {
  if (alt.nodes) {
    collectNodeAssetAndPrefabRefs(
      alt.nodes,
      prefabIds,
      spriteIds,
      fontIds,
      atlasIds
    );
  }
  for (const ov of alt.overrides ?? []) {
    collectOverrideValueRefs(
      ov.propertyPath,
      ov.value,
      prefabIds,
      spriteIds,
      fontIds,
      atlasIds
    );
  }
  if (alt.addedComponents) {
    for (const comps of Object.values(alt.addedComponents)) {
      for (const comp of comps ?? []) {
        collectComponentAssetRefs(comp, spriteIds, fontIds, atlasIds);
      }
    }
  }
  if (alt.extraNodes) {
    collectNodeAssetAndPrefabRefs(
      alt.extraNodes,
      prefabIds,
      spriteIds,
      fontIds,
      atlasIds
    );
  }
}

export interface CollectedAssetAndPrefabRefs {
  prefabIds: Set<string>;
  spriteIds: Set<string>;
  fontIds: Set<string>;
  atlasIds: Set<string>;
}

/**
 * Collects direct template/sprite/font/atlas IDs referenced by a node dictionary
 * (including prefabInstance overrides and all uGUI components).
 */
export function collectNodesDirectReferences(
  nodes: Record<string, UINode>
): CollectedAssetAndPrefabRefs {
  const prefabIds = new Set<string>();
  const spriteIds = new Set<string>();
  const fontIds = new Set<string>();
  const atlasIds = new Set<string>();
  collectNodeAssetAndPrefabRefs(nodes, prefabIds, spriteIds, fontIds, atlasIds);
  return { prefabIds, spriteIds, fontIds, atlasIds };
}

/**
 * Collects direct template/sprite/font/atlas IDs referenced by a ScreenDocument,
 * including its base nodes AND all alternatives (standalone nodes, linked overrides,
 * addedComponents, and Visual Option extraNodes).
 */
export function collectScreenDirectReferences(
  screen: ScreenDocument
): CollectedAssetAndPrefabRefs {
  const prefabIds = new Set<string>();
  const spriteIds = new Set<string>();
  const fontIds = new Set<string>();
  const atlasIds = new Set<string>();
  if (screen.unityPrefabLink?.sourcePrefabId) {
    prefabIds.add(screen.unityPrefabLink.sourcePrefabId);
  }
  collectNodeAssetAndPrefabRefs(
    screen.nodes ?? {},
    prefabIds,
    spriteIds,
    fontIds,
    atlasIds
  );
  if (screen.alternatives) {
    for (const alt of Object.values(screen.alternatives)) {
      collectAlternativeAssetAndPrefabRefs(
        alt,
        prefabIds,
        spriteIds,
        fontIds,
        atlasIds
      );
    }
  }
  return { prefabIds, spriteIds, fontIds, atlasIds };
}

/**
 * Collects all transitively referenced templates, sprites, fonts, and SpriteAtlases
 * across an entire project (all screens, popups, alternatives, linked prefabs,
 * local templates, and user favorites).
 */
export function collectProjectUsedReferences(
  project: UIStudioProject
): CollectedAssetAndPrefabRefs {
  const prefabIds = new Set<string>();
  const spriteIds = new Set<string>();
  const fontIds = new Set<string>();
  const atlasIds = new Set<string>();

  // 1. All screens, popups, alternatives, and linked source prefabs
  for (const sc of Object.values(project.screens ?? {})) {
    if (sc.unityPrefabLink?.sourcePrefabId) {
      prefabIds.add(sc.unityPrefabLink.sourcePrefabId);
    }
    collectNodeAssetAndPrefabRefs(
      sc.nodes ?? {},
      prefabIds,
      spriteIds,
      fontIds,
      atlasIds
    );
    if (sc.alternatives) {
      for (const alt of Object.values(sc.alternatives)) {
        collectAlternativeAssetAndPrefabRefs(
          alt,
          prefabIds,
          spriteIds,
          fontIds,
          atlasIds
        );
      }
    }
  }

  // 2. User-favorited assets and templates
  for (const favKey of project.assets?.favorites ?? []) {
    const colonIdx = favKey.indexOf(':');
    if (colonIdx <= 0) continue;
    const kind = favKey.slice(0, colonIdx);
    const id = favKey.slice(colonIdx + 1);
    if (!id) continue;
    if (kind === 'template') prefabIds.add(id);
    else if (kind === 'sprite') spriteIds.add(id);
    else if (kind === 'font') fontIds.add(id);
    else if (kind === 'atlas') atlasIds.add(id);
  }

  // 3. Always include all local (user-authored) templates as roots so their referenced assets survive
  for (const [pid, prefab] of Object.entries(project.prefabs ?? {})) {
    if (prefab.source === 'local') {
      prefabIds.add(pid);
    }
  }

  // 4. Transitively walk all kept templates
  const queue = Array.from(prefabIds);
  const visitedPrefabs = new Set<string>();
  while (queue.length > 0) {
    const pid = queue.shift()!;
    if (visitedPrefabs.has(pid)) continue;
    visitedPrefabs.add(pid);

    const prefab = project.prefabs?.[pid];
    if (!prefab) continue;

    const nested = new Set<string>();
    collectNodeAssetAndPrefabRefs(
      prefab.nodes ?? {},
      nested,
      spriteIds,
      fontIds,
      atlasIds
    );
    for (const npid of nested) {
      prefabIds.add(npid);
      if (!visitedPrefabs.has(npid)) {
        queue.push(npid);
      }
    }
  }

  return { prefabIds, spriteIds, fontIds, atlasIds };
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
          collectAlternativeAssetAndPrefabRefs(
            alt,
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
      ...(project.assets.tmpStyles && Object.keys(project.assets.tmpStyles).length > 0
        ? { tmpStyles: project.assets.tmpStyles }
        : {}),
    },
  };
}

/**
 * Deterministically builds a nodeId -> original Unity GameObject locator map from a synced PrefabAsset.
 * Captures both exact sibling index chains (disambiguating duplicate sibling names) and hierarchy paths.
 */
export function buildOriginalNodeMapFromPrefab(
  prefab: Pick<PrefabAsset, 'rootNodeId' | 'nodes'>
): Record<string, UnityPrefabNodeBinding> {
  const map: Record<string, UnityPrefabNodeBinding> = {};
  const visited = new Set<string>();

  const walk = (
    nodeId: string,
    parentPath: string,
    siblingIndices: number[]
  ): void => {
    if (visited.has(nodeId)) return;
    const node = prefab.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);

    const isRoot = nodeId === prefab.rootNodeId;
    const hierarchyPath = isRoot
      ? ''
      : parentPath
        ? `${parentPath}/${node.name}`
        : node.name;

    map[nodeId] = {
      hierarchyPath,
      siblingIndices: [...siblingIndices],
      originalName: node.name,
    };

    const children = node.childrenIds ?? [];
    for (let i = 0; i < children.length; i++) {
      walk(children[i], hierarchyPath, [...siblingIndices, i]);
    }
  };

  walk(prefab.rootNodeId, '', []);
  return map;
}

export interface UnityPrefabScreenImpactEntry {
  screenId: string;
  screenName: string;
  featureId: string;
  featureName: string;
  kind: ScreenKind;
  link: ScreenUnityPrefabLink;
}

export interface UnityPrefabExportImpact {
  directScreens: UnityPrefabScreenImpactEntry[];
  variantScreens: UnityPrefabScreenImpactEntry[];
  /** GUIDs targeted by 2+ screens in 'direct' mode within the exported project */
  duplicateDirectGuids: string[];
  /** Summary of how Screen/Popup Alternatives will be exported to Unity */
  alternativeSummary: {
    /** Shared-prefab UI States (0 extra prefabs; exported in FlowManifest only) */
    stateCount: number;
    /** Visual Options (exported as Unity Prefab Variants inheriting from screen prefab) */
    visualVariantCount: number;
    /** Standalone Variants (exported as separate standalone prefabs) */
    standaloneCount: number;
  };
}

/**
 * Inspects a UIStudioProject (full or feature-filtered) and reports all Screens/Popups
 * linked to Unity Prefabs in 'direct' (in-place overwrite) or 'variant' (Prefab Variant) mode.
 */
export function collectUnityPrefabExportImpact(
  project: UIStudioProject
): UnityPrefabExportImpact {
  const directScreens: UnityPrefabScreenImpactEntry[] = [];
  const variantScreens: UnityPrefabScreenImpactEntry[] = [];
  const directGuidCounts = new Map<string, number>();
  const alternativeSummary = {
    stateCount: 0,
    visualVariantCount: 0,
    standaloneCount: 0,
  };

  const featureOrder =
    project.featureOrder && project.featureOrder.length > 0
      ? project.featureOrder
      : Object.keys(project.features ?? {});

  const seenScreens = new Set<string>();

  for (const fid of featureOrder) {
    const feat = project.features?.[fid];
    if (!feat) continue;
    for (const sid of feat.screenIds ?? []) {
      const sc = project.screens?.[sid];
      if (!sc || seenScreens.has(sid)) continue;
      seenScreens.add(sid);

      if (sc.alternatives) {
        for (const alt of Object.values(sc.alternatives)) {
          if (alt.kind === 'state') alternativeSummary.stateCount++;
          else if (alt.kind === 'visual') alternativeSummary.visualVariantCount++;
          else alternativeSummary.standaloneCount++;
        }
      }

      if (!sc.unityPrefabLink) continue;

      const entry: UnityPrefabScreenImpactEntry = {
        screenId: sc.id,
        screenName: sc.name,
        featureId: feat.id,
        featureName: feat.name,
        kind: sc.kind,
        link: sc.unityPrefabLink,
      };

      if (sc.unityPrefabLink.mode === 'direct') {
        directScreens.push(entry);
        const guid = sc.unityPrefabLink.unityPrefabGuid;
        directGuidCounts.set(guid, (directGuidCounts.get(guid) ?? 0) + 1);
      } else {
        variantScreens.push(entry);
      }
    }
  }

  const duplicateDirectGuids: string[] = [];
  for (const [guid, count] of directGuidCounts.entries()) {
    if (count > 1) duplicateDirectGuids.push(guid);
  }

  return {
    directScreens,
    variantScreens,
    duplicateDirectGuids,
    alternativeSummary,
  };
}

/**
 * Returns a copy of the project with all Studio-only ScreenComments removed from
 * every ScreenDocument so Unity export manifests and bundles stay clean.
 */
export function stripCommentsFromProject(
  project: UIStudioProject
): UIStudioProject {
  const screens: Record<string, ScreenDocument> = {};
  for (const [sid, sc] of Object.entries(project.screens)) {
    if (sc.comments !== undefined) {
      const { comments: _omitted, ...rest } = sc;
      screens[sid] = rest;
    } else {
      screens[sid] = sc;
    }
  }
  return {
    ...project,
    screens,
  };
}
