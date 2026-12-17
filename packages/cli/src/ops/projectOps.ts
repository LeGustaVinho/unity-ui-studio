import {
  AlternativeKind,
  buildOriginalNodeMapFromPrefab,
  CanvasScalerConfig,
  createBlankProject,
  createId,
  createScreenDocument,
  DevicePreset,
  FeatureGroup,
  PopupOptions,
  PrefabAsset,
  ScreenAlternative,
  ScreenDocument,
  ScreenKind,
  UIStudioProject,
  UnityPrefabImportMode,
  validateProject,
  Vec2,
} from '@unity-ui-studio/schema';
import {
  computeCanvasMetrics,
  ComputedRect,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import { parseColor } from '../core/color.js';
import { preconditionError, validationError } from '../core/errors.js';
import {
  getScreenTargetNodes,
  resolveAlternativeRef,
  resolveDevicePresetRef,
  resolveFeatureRef,
  resolveScreenRef,
} from '../core/refs.js';

export function cloneProject<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function assertValidProject(project: UIStudioProject): void {
  const res = validateProject(project);
  if (!res.success) {
    throw validationError(
      `Project validation failed: ${res.error.issues
        .slice(0, 10)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      res.error.issues
    );
  }
}

export { createBlankProject };

export function updateCanvasConfigOp(
  project: UIStudioProject,
  partial: Partial<CanvasScalerConfig>
): CanvasScalerConfig {
  project.canvasConfig = {
    ...project.canvasConfig,
    ...partial,
    referenceResolution: partial.referenceResolution
      ? { ...partial.referenceResolution }
      : project.canvasConfig.referenceResolution,
  };
  assertValidProject(project);
  return project.canvasConfig;
}

export function setActiveDeviceOp(
  project: UIStudioProject,
  presetRef: string
): DevicePreset {
  const preset = resolveDevicePresetRef(project, presetRef);
  const exists = project.devicePresets.some((p) => p.id === preset.id);
  if (!exists) {
    throw validationError(
      `Device preset "${presetRef}" is not in project.devicePresets. Add it first with \`device add\`.`
    );
  }
  project.activeDevicePresetId = preset.id;
  return preset;
}

export function addDevicePresetOp(
  project: UIStudioProject,
  input: {
    id?: string;
    name: string;
    width: number;
    height: number;
    dpi?: number;
    category?: DevicePreset['category'];
  }
): DevicePreset {
  const preset: DevicePreset = {
    id:
      input.id?.trim() ||
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      createId('dev'),
    name: input.name.trim(),
    width: input.width,
    height: input.height,
    dpi: input.dpi ?? 96,
    category: input.category ?? 'custom',
  };
  const existingIdx = project.devicePresets.findIndex((p) => p.id === preset.id);
  if (existingIdx >= 0) {
    project.devicePresets[existingIdx] = preset;
  } else {
    project.devicePresets.push(preset);
  }
  assertValidProject(project);
  return preset;
}

export function removeDevicePresetOp(
  project: UIStudioProject,
  presetRef: string
): { removedId: string } {
  if (project.devicePresets.length <= 1) {
    throw validationError('Cannot remove the last remaining device preset.');
  }
  const preset = resolveDevicePresetRef(project, presetRef);
  project.devicePresets = project.devicePresets.filter((p) => p.id !== preset.id);
  if (project.activeDevicePresetId === preset.id) {
    project.activeDevicePresetId = project.devicePresets[0].id;
  }
  return { removedId: preset.id };
}

export function addFeatureOp(
  project: UIStudioProject,
  name: string,
  opts?: { color?: string; description?: string; withInitialScreen?: boolean }
): { feature: FeatureGroup; initialScreen?: ScreenDocument } {
  const featureId = createId('feat');
  const trimmed = name.trim() || 'New Feature';
  const feature: FeatureGroup = {
    id: featureId,
    name: trimmed,
    description: opts?.description ?? '',
    color: opts?.color ?? '#3b82f6',
    screenIds: [],
    entryScreenId: null,
  };
  project.features[featureId] = feature;
  project.featureOrder.push(featureId);

  let initialScreen: ScreenDocument | undefined;
  if (opts?.withInitialScreen !== false) {
    const cleanName = trimmed.replace(/\s+/g, '') + 'Screen';
    initialScreen = createScreenDocument(featureId, cleanName, 'screen');
    project.screens[initialScreen.id] = initialScreen;
    feature.screenIds.push(initialScreen.id);
    feature.entryScreenId = initialScreen.id;
  }

  assertValidProject(project);
  return { feature, initialScreen };
}

export function updateFeatureOp(
  project: UIStudioProject,
  featureRef: string,
  partial: {
    name?: string;
    color?: string;
    description?: string;
    entryScreenRef?: string | null;
  }
): FeatureGroup {
  const feat = resolveFeatureRef(project, featureRef);
  if (partial.name !== undefined) feat.name = partial.name.trim() || feat.name;
  if (partial.color !== undefined) feat.color = partial.color;
  if (partial.description !== undefined) feat.description = partial.description;
  if (partial.entryScreenRef !== undefined) {
    if (partial.entryScreenRef === null || partial.entryScreenRef === '') {
      feat.entryScreenId = null;
    } else {
      const sc = resolveScreenRef(project, partial.entryScreenRef);
      feat.entryScreenId = sc.id;
    }
  }
  assertValidProject(project);
  return feat;
}

export function reorderFeaturesOp(
  project: UIStudioProject,
  featureRefs: string[]
): string[] {
  const resolvedIds = featureRefs.map((r) => resolveFeatureRef(project, r).id);
  const unique = Array.from(new Set(resolvedIds));
  for (const id of project.featureOrder) {
    if (!unique.includes(id) && project.features[id]) {
      unique.push(id);
    }
  }
  project.featureOrder = unique;
  return project.featureOrder;
}

export function deleteFeatureOp(
  project: UIStudioProject,
  featureRef: string
): { deletedFeatureId: string; deletedScreenIds: string[] } {
  const feat = resolveFeatureRef(project, featureRef);
  const deletedScreenIds = [...feat.screenIds];
  for (const sid of deletedScreenIds) {
    delete project.screens[sid];
  }
  for (const [tid, tr] of Object.entries(project.transitions)) {
    if (
      tr.featureId === feat.id ||
      deletedScreenIds.includes(tr.sourceScreenId) ||
      (tr.targetScreenId && deletedScreenIds.includes(tr.targetScreenId))
    ) {
      delete project.transitions[tid];
    }
  }
  delete project.features[feat.id];
  project.featureOrder = project.featureOrder.filter((id) => id !== feat.id);
  return { deletedFeatureId: feat.id, deletedScreenIds };
}

export function addScreenOrPopupOp(
  project: UIStudioProject,
  featureRef: string,
  name: string,
  kind: ScreenKind = 'screen'
): ScreenDocument {
  const feat = resolveFeatureRef(project, featureRef);
  const previewBackdropId =
    kind === 'popup'
      ? feat.entryScreenId ??
        feat.screenIds.find((sid) => project.screens[sid]?.kind === 'screen') ??
        null
      : null;

  const screen = createScreenDocument(
    feat.id,
    name.trim() || (kind === 'popup' ? 'NewPopup' : 'NewScreen'),
    kind
  );
  if (kind === 'popup' && screen.popupOptions) {
    screen.popupOptions.previewBackdropScreenId = previewBackdropId;
  }
  const existingCount = feat.screenIds.length;
  screen.flowPosition = {
    x: 120 + (existingCount % 4) * 340,
    y: 120 + Math.floor(existingCount / 4) * 280,
  };
  project.screens[screen.id] = screen;
  feat.screenIds.push(screen.id);
  if (!feat.entryScreenId && kind === 'screen') {
    feat.entryScreenId = screen.id;
  }
  assertValidProject(project);
  return screen;
}

export function renameScreenOp(
  project: UIStudioProject,
  screenRef: string,
  name: string
): ScreenDocument {
  const screen = resolveScreenRef(project, screenRef);
  screen.name = name.trim() || screen.name;
  assertValidProject(project);
  return screen;
}

export function moveScreenToFeatureOp(
  project: UIStudioProject,
  screenRef: string,
  targetFeatureRef: string
): ScreenDocument {
  const screen = resolveScreenRef(project, screenRef);
  const targetFeat = resolveFeatureRef(project, targetFeatureRef);
  const oldFeat = project.features[screen.featureId];
  if (oldFeat && oldFeat.id !== targetFeat.id) {
    oldFeat.screenIds = oldFeat.screenIds.filter((id) => id !== screen.id);
    if (oldFeat.entryScreenId === screen.id) {
      oldFeat.entryScreenId =
        oldFeat.screenIds.find((id) => project.screens[id]?.kind === 'screen') ??
        oldFeat.screenIds[0] ??
        null;
    }
  }
  screen.featureId = targetFeat.id;
  if (!targetFeat.screenIds.includes(screen.id)) {
    targetFeat.screenIds.push(screen.id);
  }
  if (!targetFeat.entryScreenId && screen.kind === 'screen') {
    targetFeat.entryScreenId = screen.id;
  }
  for (const tr of Object.values(project.transitions)) {
    if (tr.sourceScreenId === screen.id) {
      tr.featureId = targetFeat.id;
    }
  }
  return screen;
}

export function duplicateScreenOp(
  project: UIStudioProject,
  screenRef: string,
  newName?: string
): ScreenDocument {
  const src = resolveScreenRef(project, screenRef);
  const feat = project.features[src.featureId];
  const copy = cloneProject(src);
  copy.id = createId(src.kind === 'popup' ? 'pop' : 'scr');
  copy.name = newName?.trim() || `${src.name} Copy`;
  copy.flowPosition = {
    x: src.flowPosition.x + 80,
    y: src.flowPosition.y + 80,
  };
  // Never duplicate direct Unity prefab link silently (would cause duplicate Direct GUID conflict)
  if (copy.unityPrefabLink?.mode === 'direct') {
    copy.unityPrefabLink.mode = 'variant';
  }
  project.screens[copy.id] = copy;
  if (feat) {
    feat.screenIds.push(copy.id);
  }
  assertValidProject(project);
  return copy;
}

export function deleteScreenOp(
  project: UIStudioProject,
  screenRef: string
): { deletedScreenId: string } {
  const screen = resolveScreenRef(project, screenRef);
  const feat = project.features[screen.featureId];
  if (feat) {
    feat.screenIds = feat.screenIds.filter((id) => id !== screen.id);
    if (feat.entryScreenId === screen.id) {
      feat.entryScreenId =
        feat.screenIds.find((id) => project.screens[id]?.kind === 'screen') ??
        feat.screenIds[0] ??
        null;
    }
  }
  delete project.screens[screen.id];
  for (const [tid, tr] of Object.entries(project.transitions)) {
    if (tr.sourceScreenId === screen.id || tr.targetScreenId === screen.id) {
      delete project.transitions[tid];
    }
  }
  for (const sc of Object.values(project.screens)) {
    if (sc.popupOptions?.previewBackdropScreenId === screen.id) {
      sc.popupOptions.previewBackdropScreenId = null;
    }
  }
  return { deletedScreenId: screen.id };
}

export function updatePopupOptionsOp(
  project: UIStudioProject,
  screenRef: string,
  opts: {
    backdropColor?: unknown;
    closeOnBackdropClick?: boolean;
    previewBackdropScreenRef?: string | null;
    alternativeRef?: string | null;
  }
): PopupOptions {
  const screen = resolveScreenRef(project, screenRef);
  const target = getScreenTargetNodes(screen, opts.alternativeRef);
  const base: PopupOptions = target.alternative?.popupOptions ??
    screen.popupOptions ?? {
      backdropColor: { r: 0, g: 0, b: 0, a: 0.65 },
      closeOnBackdropClick: true,
      previewBackdropScreenId: null,
    };

  const next: PopupOptions = { ...base };
  if (opts.backdropColor !== undefined) {
    next.backdropColor = parseColor(opts.backdropColor);
  }
  if (opts.closeOnBackdropClick !== undefined) {
    next.closeOnBackdropClick = opts.closeOnBackdropClick;
  }
  if (opts.previewBackdropScreenRef !== undefined) {
    if (
      opts.previewBackdropScreenRef === null ||
      opts.previewBackdropScreenRef === '' ||
      opts.previewBackdropScreenRef === 'none'
    ) {
      next.previewBackdropScreenId = null;
    } else {
      next.previewBackdropScreenId = resolveScreenRef(
        project,
        opts.previewBackdropScreenRef
      ).id;
    }
  }

  if (target.alternative) {
    target.alternative.popupOptions = next;
  } else {
    screen.popupOptions = next;
  }
  assertValidProject(project);
  return next;
}

export function updateScreenFlowPositionOp(
  project: UIStudioProject,
  screenRef: string,
  pos: Vec2
): Vec2 {
  const screen = resolveScreenRef(project, screenRef);
  screen.flowPosition = { x: pos.x, y: pos.y };
  return screen.flowPosition;
}

export function importUnityPrefabAsScreenOp(
  project: UIStudioProject,
  prefab: PrefabAsset,
  opts: {
    featureRef: string;
    kind?: ScreenKind;
    mode?: UnityPrefabImportMode;
    name?: string;
    confirmDirect?: boolean;
  }
): ScreenDocument {
  const mode = opts.mode ?? 'variant';
  if (mode === 'direct' && !opts.confirmDirect) {
    throw preconditionError(
      'Direct Prefab mode overwrites the original Unity prefab in-place on import. Pass --confirm-direct to acknowledge.',
      'DIRECT_PREFAB_CONFIRMATION_REQUIRED'
    );
  }
  const feat = resolveFeatureRef(project, opts.featureRef);
  const kind = opts.kind ?? 'screen';
  const nodes = cloneProject(prefab.nodes);
  const originalNodeMap = buildOriginalNodeMapFromPrefab(prefab);

  const screen: ScreenDocument = {
    id: createId(kind === 'popup' ? 'pop' : 'scr'),
    featureId: feat.id,
    name: opts.name?.trim() || prefab.name,
    kind,
    ...(kind === 'popup'
      ? {
          popupOptions: {
            backdropColor: { r: 0, g: 0, b: 0, a: 0.65 },
            closeOnBackdropClick: true,
            previewBackdropScreenId: feat.entryScreenId,
          },
        }
      : {}),
    unityPrefabLink: {
      mode,
      unityPrefabGuid: prefab.unityPrefabGuid || prefab.id,
      unityAssetPath: prefab.unityAssetPath,
      sourcePrefabName: prefab.name,
      sourcePrefabId: prefab.id,
      importedAt: new Date().toISOString(),
      originalNodeMap,
    },
    rootNodeId: prefab.rootNodeId,
    nodes,
    flowPosition: {
      x: 120 + (feat.screenIds.length % 4) * 340,
      y: 120 + Math.floor(feat.screenIds.length / 4) * 280,
    },
  };

  project.screens[screen.id] = screen;
  feat.screenIds.push(screen.id);
  if (!feat.entryScreenId && kind === 'screen') {
    feat.entryScreenId = screen.id;
  }
  assertValidProject(project);
  return screen;
}

export function setScreenPrefabLinkModeOp(
  project: UIStudioProject,
  screenRef: string,
  mode: UnityPrefabImportMode,
  confirmDirect = false
): ScreenDocument {
  const screen = resolveScreenRef(project, screenRef);
  if (!screen.unityPrefabLink) {
    throw validationError(`Screen "${screen.name}" is not linked to a Unity prefab.`);
  }
  if (mode === 'direct' && !confirmDirect) {
    throw preconditionError(
      'Switching to Direct Prefab mode requires --confirm-direct.',
      'DIRECT_PREFAB_CONFIRMATION_REQUIRED'
    );
  }
  screen.unityPrefabLink.mode = mode;
  return screen;
}

export function unlinkScreenPrefabOp(
  project: UIStudioProject,
  screenRef: string
): ScreenDocument {
  const screen = resolveScreenRef(project, screenRef);
  delete screen.unityPrefabLink;
  return screen;
}

// ---------------------------------------------------------------------------
// Screen Alternatives / States
// ---------------------------------------------------------------------------

export function addScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  opts: {
    name: string;
    kind: AlternativeKind;
    from?: 'default' | 'blank' | string;
    description?: string;
  }
): ScreenAlternative {
  const screen = resolveScreenRef(project, screenRef);
  if (!screen.alternatives) screen.alternatives = {};
  if (!screen.alternativeOrder) screen.alternativeOrder = [];

  let rootNodeId: string;
  let nodes: ScreenDocument['nodes'];
  let popupOptions: PopupOptions | undefined;

  if (opts.from === 'blank') {
    const blank = createScreenDocument(
      screen.featureId,
      opts.name,
      screen.kind
    );
    rootNodeId = blank.rootNodeId;
    nodes = blank.nodes;
    popupOptions = screen.popupOptions ? cloneProject(screen.popupOptions) : undefined;
  } else if (opts.from && opts.from !== 'default') {
    const srcAlt = resolveAlternativeRef(screen, opts.from);
    rootNodeId = srcAlt.rootNodeId;
    nodes = cloneProject(srcAlt.nodes);
    popupOptions = srcAlt.popupOptions ? cloneProject(srcAlt.popupOptions) : undefined;
  } else {
    rootNodeId = screen.rootNodeId;
    nodes = cloneProject(screen.nodes);
    popupOptions = screen.popupOptions ? cloneProject(screen.popupOptions) : undefined;
  }

  const alt: ScreenAlternative = {
    id: createId('alt'),
    name: opts.name.trim() || 'State',
    kind: opts.kind,
    ...(opts.description ? { description: opts.description } : {}),
    ...(popupOptions ? { popupOptions } : {}),
    rootNodeId,
    nodes,
  };
  screen.alternatives[alt.id] = alt;
  screen.alternativeOrder.push(alt.id);
  assertValidProject(project);
  return alt;
}

export function updateScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  partial: { name?: string; kind?: AlternativeKind; description?: string }
): ScreenAlternative {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (partial.name !== undefined) alt.name = partial.name.trim() || alt.name;
  if (partial.kind !== undefined) alt.kind = partial.kind;
  if (partial.description !== undefined) alt.description = partial.description;
  return alt;
}

export function duplicateScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  newName?: string
): ScreenAlternative {
  const screen = resolveScreenRef(project, screenRef);
  const src = resolveAlternativeRef(screen, altRef);
  return addScreenAlternativeOp(project, screen.id, {
    name: newName?.trim() || `${src.name} Copy`,
    kind: src.kind,
    from: src.id,
    description: src.description,
  });
}

export function promoteAlternativeToDefaultOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string
): ScreenDocument {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  const prevRoot = screen.rootNodeId;
  const prevNodes = cloneProject(screen.nodes);
  const prevPopup = screen.popupOptions ? cloneProject(screen.popupOptions) : undefined;

  screen.rootNodeId = alt.rootNodeId;
  screen.nodes = cloneProject(alt.nodes);
  if (alt.popupOptions) {
    screen.popupOptions = cloneProject(alt.popupOptions);
  }

  // Swap previous default into the alternative so nothing is lost
  alt.rootNodeId = prevRoot;
  alt.nodes = prevNodes;
  if (prevPopup) alt.popupOptions = prevPopup;

  // Keep transitions attached to the layout/state they belonged to across the swap
  for (const tr of Object.values(project.transitions)) {
    if (tr.sourceScreenId === screen.id) {
      const normSrc = tr.sourceAlternativeId || null;
      if (normSrc === null) tr.sourceAlternativeId = alt.id;
      else if (normSrc === alt.id) delete tr.sourceAlternativeId;
    }
    if (tr.targetScreenId === screen.id) {
      const normTgt = tr.targetAlternativeId || null;
      if (normTgt === null) tr.targetAlternativeId = alt.id;
      else if (normTgt === alt.id) delete tr.targetAlternativeId;
    }
  }
  assertValidProject(project);
  return screen;
}

export function deleteScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string
): { deletedAlternativeId: string } {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (screen.alternatives) delete screen.alternatives[alt.id];
  if (screen.alternativeOrder) {
    screen.alternativeOrder = screen.alternativeOrder.filter((id) => id !== alt.id);
  }
  for (const [tid, tr] of Object.entries(project.transitions)) {
    if (
      tr.sourceScreenId === screen.id &&
      (tr.sourceAlternativeId || null) === alt.id
    ) {
      delete project.transitions[tid];
    } else if (
      tr.targetScreenId === screen.id &&
      (tr.targetAlternativeId || null) === alt.id
    ) {
      const isSameScreenDefault =
        tr.sourceScreenId === screen.id &&
        (tr.sourceAlternativeId || null) === null;
      if (isSameScreenDefault) {
        delete project.transitions[tid];
      } else {
        delete tr.targetAlternativeId;
      }
    }
  }
  return { deletedAlternativeId: alt.id };
}

// ---------------------------------------------------------------------------
// Layout computation helper
// ---------------------------------------------------------------------------

export function computeScreenLayout(
  project: UIStudioProject,
  screen: ScreenDocument,
  opts?: { alternativeRef?: string | null; deviceRef?: string }
): {
  device: DevicePreset;
  metrics: ReturnType<typeof computeCanvasMetrics>;
  rootNodeId: string;
  expandedNodes: ReturnType<typeof expandNodeTreeWithPrefabs>['nodes'];
  instanceOwnership: ReturnType<typeof expandNodeTreeWithPrefabs>['instanceOwnership'];
  layout: Record<string, ComputedRect>;
} {
  const device = resolveDevicePresetRef(project, opts?.deviceRef);
  const metrics = computeCanvasMetrics(
    project.canvasConfig,
    { x: device.width, y: device.height },
    device.dpi
  );
  const target = getScreenTargetNodes(screen, opts?.alternativeRef);
  const expanded = expandNodeTreeWithPrefabs(
    target.rootNodeId,
    target.nodes,
    project.prefabs
  );
  const layout = resolveTreeLayout(
    target.rootNodeId,
    expanded.nodes,
    { x: metrics.canvasWidth, y: metrics.canvasHeight },
    {
      sprites: project.assets.sprites,
      fonts: project.assets.fonts,
      referencePixelsPerUnit: metrics.referencePixelsPerUnit,
    }
  );
  return {
    device,
    metrics,
    rootNodeId: target.rootNodeId,
    expandedNodes: expanded.nodes,
    instanceOwnership: expanded.instanceOwnership,
    layout,
  };
}
