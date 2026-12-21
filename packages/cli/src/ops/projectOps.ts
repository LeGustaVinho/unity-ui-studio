import {
  AlternativeKind,
  buildOriginalNodeMapFromPrefab,
  CanvasScalerConfig,
  createBlankProject,
  createId,
  createScreenDocument,
  DevicePreset,
  FeatureGroup,
  isLinkedAlternative,
  PopupOptions,
  PrefabAsset,
  RGBA,
  ScreenAlternative,
  ScreenDocument,
  ScreenKind,
  UIStudioProject,
  UnityPrefabImportMode,
  validateProject,
  Vec2,
} from '@unity-ui-studio/schema';
import {
  applyAlternativeOverridesToDefault,
  BatchReskinOperation,
  batchReskinAlternative,
  computeCanvasMetrics,
  ComputedRect,
  ConvertAlternativeResult,
  convertAlternativeKind,
  expandNodeTreeWithPrefabs,
  getBasePropertyValue,
  promoteLinkedAlternativeToDefault,
  resolveScreenAlternativeTree,
  resolveTreeLayout,
  revertAlternativeOverrides,
  upsertAlternativeOverride,
} from '@unity-ui-studio/layout-engine';
import { parseColor } from '../core/color.js';
import { preconditionError, validationError } from '../core/errors.js';
import {
  getScreenTargetNodes,
  resolveAlternativeRef,
  resolveDevicePresetRef,
  resolveFeatureRef,
  resolveFontRef,
  resolveNodeRef,
  resolveScreenRef,
  resolveSpriteRef,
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

  if (opts.kind !== 'state' && opts.kind !== 'visual' && opts.kind !== 'standalone') {
    throw validationError(
      `Invalid alternative kind "${String(opts.kind)}". Valid kinds: state, visual, standalone.`
    );
  }

  let alt: ScreenAlternative;
  if (opts.kind === 'state' || opts.kind === 'visual') {
    if (opts.from === 'blank') {
      throw validationError(
        `--from blank is only valid for --kind standalone. Linked "${opts.kind}" alternatives always inherit the Default hierarchy.`
      );
    }
    const srcAlt =
      opts.from && opts.from !== 'default'
        ? resolveAlternativeRef(screen, opts.from)
        : null;
    const canCopyDeltas =
      srcAlt &&
      (srcAlt.kind === opts.kind ||
        (opts.kind === 'visual' && srcAlt.kind === 'state'));

    alt = {
      id: createId('alt'),
      name:
        opts.name.trim() ||
        (opts.kind === 'state' ? 'State' : 'Visual Option'),
      kind: opts.kind,
      ...(opts.description ? { description: opts.description } : {}),
      ...(canCopyDeltas && srcAlt!.popupOptions
        ? { popupOptions: cloneProject(srcAlt!.popupOptions) }
        : {}),
      overrides: canCopyDeltas ? cloneProject(srcAlt!.overrides ?? []) : [],
    };
    if (opts.kind === 'visual' && canCopyDeltas && srcAlt!.kind === 'visual') {
      if (srcAlt!.addedComponents) {
        alt.addedComponents = cloneProject(srcAlt!.addedComponents);
      }
      if (srcAlt!.removedComponents) {
        alt.removedComponents = cloneProject(srcAlt!.removedComponents);
      }
      if (srcAlt!.extraNodes) {
        alt.extraNodes = cloneProject(srcAlt!.extraNodes);
      }
      if (srcAlt!.extraNodeInsertionOrder) {
        alt.extraNodeInsertionOrder = cloneProject(
          srcAlt!.extraNodeInsertionOrder
        );
      }
    }
  } else {
    // Standalone Variant: independent full tree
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
      popupOptions = screen.popupOptions
        ? cloneProject(screen.popupOptions)
        : undefined;
    } else if (opts.from && opts.from !== 'default') {
      const srcAlt = resolveAlternativeRef(screen, opts.from);
      const resolvedSrc = resolveScreenAlternativeTree(screen, srcAlt.id);
      rootNodeId = resolvedSrc.rootNodeId;
      nodes = cloneProject(resolvedSrc.nodes);
      popupOptions = resolvedSrc.popupOptions
        ? cloneProject(resolvedSrc.popupOptions)
        : undefined;
    } else {
      rootNodeId = screen.rootNodeId;
      nodes = cloneProject(screen.nodes);
      popupOptions = screen.popupOptions
        ? cloneProject(screen.popupOptions)
        : undefined;
    }

    alt = {
      id: createId('alt'),
      name: opts.name.trim() || 'Standalone Variant',
      kind: 'standalone',
      ...(opts.description ? { description: opts.description } : {}),
      ...(popupOptions ? { popupOptions } : {}),
      rootNodeId,
      nodes,
    };
  }

  screen.alternatives[alt.id] = alt;
  screen.alternativeOrder.push(alt.id);
  assertValidProject(project);
  return alt;
}

export function updateScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  partial: { name?: string; kind?: AlternativeKind; description?: string; force?: boolean }
): ScreenAlternative {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (partial.name !== undefined) alt.name = partial.name.trim() || alt.name;
  if (partial.description !== undefined) alt.description = partial.description;
  if (partial.kind !== undefined && partial.kind !== alt.kind) {
    try {
      convertAlternativeKind(screen, alt, project.prefabs, partial.kind, {
        force: partial.force,
      });
    } catch (err) {
      throw validationError(err instanceof Error ? err.message : String(err));
    }
  }
  assertValidProject(project);
  return alt;
}

export function convertScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  targetKind: AlternativeKind,
  opts?: { force?: boolean }
): { alternative: ScreenAlternative; conversion: ConvertAlternativeResult } {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  try {
    const conversion = convertAlternativeKind(
      screen,
      alt,
      project.prefabs,
      targetKind,
      opts
    );
    assertValidProject(project);
    return { alternative: alt, conversion };
  } catch (err) {
    throw validationError(err instanceof Error ? err.message : String(err));
  }
}

export function inspectScreenAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  const resolved = resolveScreenAlternativeTree(screen, alt.id);
  const isLinked = isLinkedAlternative(alt);

  const overridesWithBase = (alt.overrides ?? []).map((ov) => ({
    targetNodeId: ov.targetNodeId,
    nodeName:
      resolved.nodes[ov.targetNodeId]?.name ??
      screen.nodes[ov.targetNodeId.split('::')[0]]?.name ??
      ov.targetNodeId,
    propertyPath: ov.propertyPath,
    baseValue: getBasePropertyValue(
      screen,
      project.prefabs,
      ov.targetNodeId,
      ov.propertyPath
    ),
    value: ov.value,
  }));

  return {
    id: alt.id,
    name: alt.name,
    kind: alt.kind,
    mode: isLinked ? ('linked' as const) : ('standalone' as const),
    description: alt.description ?? null,
    popupOptions: alt.popupOptions ?? null,
    overrideCount: overridesWithBase.length,
    overrides: overridesWithBase,
    addedComponents: alt.addedComponents ?? {},
    removedComponents: alt.removedComponents ?? {},
    extraNodeIds: Object.keys(alt.extraNodes ?? {}),
    nodeCount: Object.keys(resolved.nodes).length,
  };
}

export function listAlternativeOverridesOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  nodeRef?: string
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (!isLinkedAlternative(alt)) {
    throw validationError(
      `Alternative "${alt.name}" is a Standalone Variant (full independent tree) and does not store property overrides.`
    );
  }
  const resolved = resolveScreenAlternativeTree(screen, alt.id);
  const expanded = expandNodeTreeWithPrefabs(
    resolved.rootNodeId,
    resolved.nodes,
    project.prefabs
  );
  const filterNodeId = nodeRef
    ? resolveNodeRef(resolved.rootNodeId, expanded.nodes, nodeRef).id
    : null;

  const overrides = (alt.overrides ?? [])
    .filter(
      (ov) =>
        !filterNodeId ||
        ov.targetNodeId === filterNodeId ||
        ov.targetNodeId.startsWith(`${filterNodeId}::`)
    )
    .map((ov) => ({
      targetNodeId: ov.targetNodeId,
      nodeName: expanded.nodes[ov.targetNodeId]?.name ?? ov.targetNodeId,
      propertyPath: ov.propertyPath,
      baseValue: getBasePropertyValue(
        screen,
        project.prefabs,
        ov.targetNodeId,
        ov.propertyPath
      ),
      value: ov.value,
    }));

  const addedComponents = filterNodeId
    ? alt.addedComponents?.[filterNodeId]
      ? { [filterNodeId]: alt.addedComponents[filterNodeId] }
      : {}
    : (alt.addedComponents ?? {});
  const removedComponents = filterNodeId
    ? alt.removedComponents?.[filterNodeId]
      ? { [filterNodeId]: alt.removedComponents[filterNodeId] }
      : {}
    : (alt.removedComponents ?? {});

  return {
    alternativeId: alt.id,
    alternativeName: alt.name,
    kind: alt.kind,
    overrides,
    addedComponents,
    removedComponents,
    extraNodeIds: filterNodeId
      ? alt.extraNodes?.[filterNodeId]
        ? [filterNodeId]
        : []
      : Object.keys(alt.extraNodes ?? {}),
  };
}

export function setAlternativeOverrideOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  opts: {
    nodeRef: string;
    propertyPath: string;
    value: unknown;
  }
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (!isLinkedAlternative(alt)) {
    throw validationError(
      `Alternative "${alt.name}" is standalone. Use \`node set\` / \`comp set\` instead, or convert it to state/visual first.`
    );
  }
  const resolved = resolveScreenAlternativeTree(screen, alt.id);
  const expanded = expandNodeTreeWithPrefabs(
    resolved.rootNodeId,
    resolved.nodes,
    project.prefabs
  );
  const targetNode = resolveNodeRef(
    resolved.rootNodeId,
    expanded.nodes,
    opts.nodeRef
  );

  if (
    alt.kind === 'state' &&
    opts.propertyPath === 'prefabInstance.prefabId'
  ) {
    throw validationError(
      'Template swap (prefabInstance.prefabId) is only allowed on Visual Option alternatives.'
    );
  }

  let normalizedValue = opts.value;
  const lowerPath = opts.propertyPath.toLowerCase();
  if (lowerPath.endsWith('.color') || lowerPath.endsWith('color')) {
    normalizedValue = parseColor(opts.value);
  } else if (
    typeof opts.value === 'string' &&
    opts.value.length > 0 &&
    (lowerPath.endsWith('.spriteid') || lowerPath.endsWith('.textureid'))
  ) {
    normalizedValue = resolveSpriteRef(project, opts.value).id;
  } else if (
    typeof opts.value === 'string' &&
    opts.value.length > 0 &&
    lowerPath.endsWith('.fontid')
  ) {
    normalizedValue = resolveFontRef(project, opts.value).id;
  }

  const kept = upsertAlternativeOverride(
    screen,
    alt,
    project.prefabs,
    targetNode.id,
    opts.propertyPath,
    normalizedValue
  );
  assertValidProject(project);
  return {
    alternativeId: alt.id,
    targetNodeId: targetNode.id,
    propertyPath: opts.propertyPath,
    value: normalizedValue,
    status: kept ? ('overridden' as const) : ('reverted-matches-default' as const),
  };
}

export function revertAlternativeOverridesOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  opts?: { nodeRef?: string; propertyPath?: string }
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (!isLinkedAlternative(alt)) {
    throw validationError(
      `Alternative "${alt.name}" is standalone and has no linked overrides to revert.`
    );
  }
  let targetNodeId: string | undefined;
  if (opts?.nodeRef) {
    const resolved = resolveScreenAlternativeTree(screen, alt.id);
    const expanded = expandNodeTreeWithPrefabs(
      resolved.rootNodeId,
      resolved.nodes,
      project.prefabs
    );
    targetNodeId = resolveNodeRef(
      resolved.rootNodeId,
      expanded.nodes,
      opts.nodeRef
    ).id;
  }
  const res = revertAlternativeOverrides(alt, {
    targetNodeId,
    propertyPath: opts?.propertyPath,
  });
  assertValidProject(project);
  return {
    alternativeId: alt.id,
    revertedCount: res.revertedCount,
  };
}

export function applyAlternativeOverridesOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  opts?: { nodeRef?: string }
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (!isLinkedAlternative(alt)) {
    throw validationError(
      `Alternative "${alt.name}" is standalone. Use \`alt promote\` to make it Default.`
    );
  }
  let targetNodeId: string | undefined;
  if (opts?.nodeRef) {
    const resolved = resolveScreenAlternativeTree(screen, alt.id);
    const expanded = expandNodeTreeWithPrefabs(
      resolved.rootNodeId,
      resolved.nodes,
      project.prefabs
    );
    targetNodeId = resolveNodeRef(
      resolved.rootNodeId,
      expanded.nodes,
      opts.nodeRef
    ).id;
  }
  const res = applyAlternativeOverridesToDefault(
    screen,
    alt,
    project.prefabs,
    targetNodeId
  );
  assertValidProject(project);
  return {
    alternativeId: alt.id,
    appliedCount: res.appliedCount,
  };
}

export function batchReskinAlternativeOp(
  project: UIStudioProject,
  screenRef: string,
  altRef: string,
  opts: {
    replaceFonts?: Array<{ from: string | null; to: string | null }>;
    replaceSprites?: Array<{ from: string | null; to: string | null }>;
    replaceColors?: Array<{ from: unknown; to: unknown; tolerance?: number }>;
  }
) {
  const screen = resolveScreenRef(project, screenRef);
  const alt = resolveAlternativeRef(screen, altRef);
  if (alt.kind !== 'visual') {
    throw validationError(
      `Batch reskin requires a "visual" alternative (got "${alt.kind}" on "${alt.name}").`
    );
  }

  const normalizedOp: BatchReskinOperation = {};
  if (opts.replaceFonts?.length) {
    normalizedOp.replaceFonts = opts.replaceFonts.map((r) => ({
      from:
        r.from && r.from !== 'default' && r.from !== 'null'
          ? resolveFontRef(project, r.from).id
          : null,
      to:
        r.to && r.to !== 'default' && r.to !== 'null'
          ? resolveFontRef(project, r.to).id
          : null,
    }));
  }
  if (opts.replaceSprites?.length) {
    normalizedOp.replaceSprites = opts.replaceSprites.map((r) => ({
      from:
        r.from && r.from !== 'none' && r.from !== 'null'
          ? resolveSpriteRef(project, r.from).id
          : null,
      to:
        r.to && r.to !== 'none' && r.to !== 'null'
          ? resolveSpriteRef(project, r.to).id
          : null,
    }));
  }
  if (opts.replaceColors?.length) {
    normalizedOp.replaceColors = opts.replaceColors.map((r) => ({
      from: parseColor(r.from) as RGBA,
      to: parseColor(r.to) as RGBA,
      tolerance: r.tolerance,
    }));
  }

  const res = batchReskinAlternative(screen, alt, project.prefabs, normalizedOp);
  assertValidProject(project);
  return {
    alternativeId: alt.id,
    alternativeName: alt.name,
    ...res,
  };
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

  if (isLinkedAlternative(alt)) {
    promoteLinkedAlternativeToDefault(screen, alt, project.prefabs);
  } else {
    const prevRoot = screen.rootNodeId;
    const prevNodes = cloneProject(screen.nodes);
    const prevPopup = screen.popupOptions
      ? cloneProject(screen.popupOptions)
      : undefined;

    screen.rootNodeId = alt.rootNodeId ?? screen.rootNodeId;
    screen.nodes = cloneProject(alt.nodes ?? screen.nodes);
    if (alt.popupOptions) {
      screen.popupOptions = cloneProject(alt.popupOptions);
    }

    // Swap previous default into the standalone alternative so nothing is lost
    alt.rootNodeId = prevRoot;
    alt.nodes = prevNodes;
    if (prevPopup) alt.popupOptions = prevPopup;
  }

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
