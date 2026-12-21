import {
  AlternativeKind,
  createDefaultComponent,
  createId,
  createNode,
  createRectTransform,
  createScreenDocument,
  createWidgetSubtree,
  ImageComponent,
  PrefabAsset,
  RectTransformData,
  ScreenDocument,
  ScreenKind,
  TmpTextComponent,
  TransitionAction,
  UIComponentType,
  UINode,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  addComponentInLinkedAlternative,
  addSubtreeInLinkedAlternative,
  applyAnchorPreset,
  applyStretchOffsets,
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  pruneOrphanedAlternativeDeltas,
  resolveTreeLayout,
  StretchOffsets,
} from '@unity-ui-studio/layout-engine';
import { parseColor, parseVec2 } from '../core/color.js';
import { validationError } from '../core/errors.js';
import {
  resolveFeatureRef,
  resolveNodeRef,
  resolveScreenRef,
  resolveTemplateRef,
} from '../core/refs.js';
import { applyComponentPatch, resolveComponentType } from './componentOps.js';
import { upsertTransitionOp } from './flowOps.js';
import {
  EditableContainerRef,
  findAnchorPreset,
  refreshContainerNodes,
  WidgetKind,
} from './nodeOps.js';
import {
  addScreenAlternativeOp,
  assertValidProject,
  cloneProject,
  setAlternativeOverrideOp,
} from './projectOps.js';

export interface DslComponentSpec {
  type: string;
  [field: string]: unknown;
}

export interface DslNodeSpec {
  /** Optional local ref key usable by sibling/parent components via "@refName" */
  ref?: string;
  name?: string;
  active?: boolean;
  locked?: boolean;
  /** Create from a Unity widget preset (Button, Toggle, Slider, TMP_InputField, ScrollRect, etc.) */
  widget?: WidgetKind;
  /** Instantiate a reusable Template by name or ID */
  template?: string;
  /** Quick widget/template overrides: { color, label, labelColor, labelFontSize, sprite, font, ... } */
  overrides?: Record<string, unknown>;
  /** Anchor preset shorthand: "top-left", "top-stretch", "middle-center", "stretch-full", etc. */
  anchor?: string;
  /** Stretch margins when using a stretch anchor: { left, right, top, bottom } */
  stretch?: Partial<StretchOffsets>;
  /** Shorthand anchoredPosition: [x, y] or "x,y" or { x, y } */
  pos?: unknown;
  /** Shorthand sizeDelta: [w, h] or "w,h" or { x, y } */
  size?: unknown;
  pivot?: unknown;
  rotationZ?: number;
  scale?: unknown;
  /** Full or partial canonical RectTransformData */
  rectTransform?: Partial<RectTransformData>;
  components?: DslComponentSpec[];
  /** Optional flow transition if this node is a button */
  transition?: {
    action: TransitionAction;
    target?: string | null;
    targetAlternative?: string | null;
    label?: string;
  };
  children?: DslNodeSpec[];
}

export interface DslAlternativeSpec {
  name: string;
  kind: AlternativeKind;
  description?: string;
  popupOptions?: DslScreenSpec['popupOptions'];
  /** For 'state' and 'visual': property overrides (node accepts "@refName", path, name, ID, or "inst::src") */
  overrides?: Array<{ node: string; propertyPath: string; value?: unknown }>;
  /** Visual Option only: components added to base nodes (keyed by "@refName", path, name, or ID) */
  addedComponents?: Record<string, DslComponentSpec[]>;
  /** Visual Option only: component types removed from base nodes */
  removedComponents?: Record<string, string[]>;
  /** Visual Option only: extra decorative nodes attached under base parents */
  extraNodes?: Array<{ parent: string; index?: number; node: DslNodeSpec }>;
  /** Standalone Variant only: full child tree */
  children?: DslNodeSpec[];
}

export interface DslScreenSpec {
  name: string;
  feature?: string;
  kind?: ScreenKind;
  popupOptions?: {
    backdropColor?: unknown;
    closeOnBackdropClick?: boolean;
    previewBackdropScreen?: string | null;
  };
  flowPosition?: unknown;
  rootComponents?: DslComponentSpec[];
  children?: DslNodeSpec[];
  /** Optional Screen/Popup alternatives (UI States, Visual Reskins, or Standalone Variants) */
  alternatives?: DslAlternativeSpec[];
}

export interface DslBuildResult {
  screen: ScreenDocument;
  createdNodeIds: string[];
  refs: Record<string, string>;
  createdTransitionIds: string[];
  replaced: boolean;
}

interface DeferredNodeRefFix {
  nodeId: string;
  compIndex: number;
  fieldPath: string;
  refKey: string;
}

interface DeferredTransition {
  nodeId: string;
  sourceAlternativeId?: string | null;
  action: TransitionAction;
  target?: string | null;
  targetAlternative?: string | null;
  label?: string;
}

function buildDslNodeRecursive(
  project: UIStudioProject,
  container: EditableContainerRef,
  spec: DslNodeSpec,
  parentId: string,
  refMap: Map<string, string>,
  createdIds: string[],
  deferredRefs: DeferredNodeRefFix[],
  deferredTransitions: DeferredTransition[],
  parentW: number,
  parentH: number
): UINode {
  let rootNode: UINode;

  if (spec.template) {
    const tpl = resolveTemplateRef(project, spec.template);
    const srcRoot = tpl.nodes[tpl.rootNodeId];
    rootNode = createNode(
      spec.name?.trim() || tpl.name,
      parentId,
      srcRoot ? cloneProject(srcRoot.rectTransform) : undefined,
      [],
      createId('inst')
    );
    rootNode.prefabInstance = { prefabId: tpl.id, overrides: [] };
    container.nodes[rootNode.id] = rootNode;
    createdIds.push(rootNode.id);

    // Apply template overrides from spec.overrides
    if (spec.overrides) {
      for (const [key, val] of Object.entries(spec.overrides)) {
        // Format: "SourceNode:component:TMP_Text.text" or "component:TMP_Text.text" or "label"
        if (key === 'label') {
          const textNode = Object.values(tpl.nodes).find((n) =>
            n.components.some((c) => c.type === 'TMP_Text')
          );
          if (textNode) {
            rootNode.prefabInstance.overrides.push({
              targetSourceNodeId: textNode.id,
              propertyPath: 'component:TMP_Text.text',
              value: String(val),
            });
          }
        } else if (key.includes(':component:') || key.includes(':rectTransform.')) {
          const idx = key.indexOf(':');
          const srcRef = key.slice(0, idx);
          const propPath = key.slice(idx + 1);
          const srcNode = resolveNodeRef(tpl.rootNodeId, tpl.nodes, srcRef);
          rootNode.prefabInstance.overrides.push({
            targetSourceNodeId: srcNode.id,
            propertyPath: propPath,
            value: propPath.toLowerCase().includes('color') ? parseColor(val) : val,
          });
        } else {
          rootNode.prefabInstance.overrides.push({
            targetSourceNodeId: tpl.rootNodeId,
            propertyPath: key,
            value: key.toLowerCase().includes('color') ? parseColor(val) : val,
          });
        }
      }
    }
  } else if (spec.widget) {
    const sub = createWidgetSubtree(spec.widget, parentId, { x: 0, y: 0 });
    for (const n of sub.nodes) {
      container.nodes[n.id] = n;
      createdIds.push(n.id);
    }
    rootNode = container.nodes[sub.rootId];
    if (spec.name) rootNode.name = spec.name.trim();

    // Convenient widget overrides (color, label, labelColor, labelFontSize, placeholder, text, value, isOn)
    if (spec.overrides) {
      const ov = spec.overrides;
      if (ov.color !== undefined) {
        const img = rootNode.components.find(
          (c): c is ImageComponent => c.type === 'Image'
        );
        if (img) img.color = parseColor(ov.color);
      }
      if (ov.sprite !== undefined || ov.spriteId !== undefined) {
        const img = rootNode.components.find(
          (c): c is ImageComponent => c.type === 'Image'
        );
        if (img) {
          applyComponentPatch(project, container, img, {
            sprite: ov.sprite ?? ov.spriteId,
            ...(ov.imageType !== undefined ? { imageType: ov.imageType } : {}),
          });
        }
      }
      if (
        ov.label !== undefined ||
        ov.labelColor !== undefined ||
        ov.labelFontSize !== undefined ||
        ov.font !== undefined
      ) {
        const textNode = sub.nodes.find(
          (n) =>
            n.id !== rootNode.id &&
            n.components.some((c) => c.type === 'TMP_Text')
        ) ?? sub.nodes.find((n) => n.components.some((c) => c.type === 'TMP_Text'));
        if (textNode) {
          const txt = textNode.components.find(
            (c): c is TmpTextComponent => c.type === 'TMP_Text'
          );
          if (txt) {
            if (ov.label !== undefined) txt.text = String(ov.label);
            if (ov.labelColor !== undefined) txt.color = parseColor(ov.labelColor);
            if (ov.labelFontSize !== undefined) txt.fontSize = Number(ov.labelFontSize);
            if (ov.font !== undefined) {
              applyComponentPatch(project, container, txt, { font: ov.font });
            }
          }
        }
      }
    }
  } else {
    rootNode = createNode(
      spec.name?.trim() || 'Node',
      parentId,
      createRectTransform(spec.rectTransform ?? {}),
      []
    );
    container.nodes[rootNode.id] = rootNode;
    createdIds.push(rootNode.id);
  }

  if (spec.active !== undefined) rootNode.active = spec.active;
  if (spec.locked !== undefined) rootNode.locked = spec.locked;

  // Apply RectTransform shorthands
  if (spec.rectTransform) {
    rootNode.rectTransform = {
      ...rootNode.rectTransform,
      ...spec.rectTransform,
    };
  }
  if (spec.size !== undefined) {
    rootNode.rectTransform.sizeDelta = parseVec2(spec.size, 'size');
  }
  if (spec.anchor) {
    const preset = findAnchorPreset(spec.anchor);
    const keepSize = cloneProject(rootNode.rectTransform.sizeDelta);
    rootNode.rectTransform = applyAnchorPreset(
      rootNode.rectTransform,
      preset,
      parentW,
      parentH,
      { alsoSetPivot: spec.pivot === undefined, alsoSetPosition: true }
    );
    const isStretchX = Math.abs(preset.anchorMax.x - preset.anchorMin.x) > 1e-4;
    const isStretchY = Math.abs(preset.anchorMax.y - preset.anchorMin.y) > 1e-4;
    if (spec.size !== undefined) {
      const sz = parseVec2(spec.size, 'size');
      if (!isStretchX) rootNode.rectTransform.sizeDelta.x = sz.x;
      if (!isStretchY) rootNode.rectTransform.sizeDelta.y = sz.y;
    } else {
      if (!isStretchX) rootNode.rectTransform.sizeDelta.x = keepSize.x;
      if (!isStretchY) rootNode.rectTransform.sizeDelta.y = keepSize.y;
    }
  }
  if (spec.pivot !== undefined) {
    rootNode.rectTransform.pivot = parseVec2(spec.pivot, 'pivot');
  }
  if (spec.pos !== undefined) {
    rootNode.rectTransform.anchoredPosition = parseVec2(spec.pos, 'pos');
  }
  if (spec.stretch) {
    rootNode.rectTransform = applyStretchOffsets(
      rootNode.rectTransform,
      spec.stretch
    );
  }
  if (spec.rotationZ !== undefined) {
    rootNode.rectTransform.rotationZ = Number(spec.rotationZ);
  }
  if (spec.scale !== undefined) {
    rootNode.rectTransform.scale = parseVec2(spec.scale, 'scale');
  }

  // Attach parent link
  const parent = container.nodes[parentId];
  if (parent && !parent.childrenIds.includes(rootNode.id)) {
    parent.childrenIds.push(rootNode.id);
  }

  if (spec.ref) {
    refMap.set(spec.ref, rootNode.id);
  }

  // Apply explicit components (merge if widget already has that component, otherwise add)
  if (Array.isArray(spec.components)) {
    for (const compSpec of spec.components) {
      const compType = resolveComponentType(compSpec.type);
      let compIndex = rootNode.components.findIndex((c) => c.type === compType);
      if (compIndex === -1) {
        rootNode.components.push(createDefaultComponent(compType));
        compIndex = rootNode.components.length - 1;
      }

      const immediatePatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(compSpec)) {
        if (k === 'type') continue;
        if (typeof v === 'string' && v.startsWith('@') && k.toLowerCase().endsWith('nodeid')) {
          deferredRefs.push({
            nodeId: rootNode.id,
            compIndex,
            fieldPath: k,
            refKey: v.slice(1),
          });
        } else {
          immediatePatch[k] = v;
        }
      }
      if (Object.keys(immediatePatch).length > 0) {
        rootNode.components[compIndex] = applyComponentPatch(
          project,
          container,
          rootNode.components[compIndex],
          immediatePatch
        );
      }
    }
  }

  if (spec.transition) {
    deferredTransitions.push({
      nodeId: rootNode.id,
      action: spec.transition.action,
      target: spec.transition.target,
      targetAlternative: spec.transition.targetAlternative,
      label: spec.transition.label,
    });
  }

  // Estimate child parent bounds for nested anchor presets
  const childParentW =
    Math.abs(rootNode.rectTransform.anchorMax.x - rootNode.rectTransform.anchorMin.x) > 1e-4
      ? Math.max(1, parentW + rootNode.rectTransform.sizeDelta.x)
      : Math.max(1, rootNode.rectTransform.sizeDelta.x);
  const childParentH =
    Math.abs(rootNode.rectTransform.anchorMax.y - rootNode.rectTransform.anchorMin.y) > 1e-4
      ? Math.max(1, parentH + rootNode.rectTransform.sizeDelta.y)
      : Math.max(1, rootNode.rectTransform.sizeDelta.y);

  if (Array.isArray(spec.children)) {
    for (const childSpec of spec.children) {
      buildDslNodeRecursive(
        project,
        container,
        childSpec,
        rootNode.id,
        refMap,
        createdIds,
        deferredRefs,
        deferredTransitions,
        childParentW,
        childParentH
      );
    }
  }

  return rootNode;
}

function resolveDeferredNodeRefs(
  container: EditableContainerRef,
  refMap: Map<string, string>,
  deferredRefs: DeferredNodeRefFix[]
): void {
  for (const fix of deferredRefs) {
    const resolvedId = refMap.get(fix.refKey);
    if (!resolvedId) {
      throw validationError(
        `Unresolved internal DSL ref "@${fix.refKey}" on field "${fix.fieldPath}".`
      );
    }
    const node = container.nodes[fix.nodeId];
    const comp = node?.components[fix.compIndex] as unknown as
      | Record<string, unknown>
      | undefined;
    if (comp) {
      comp[fix.fieldPath] = resolvedId;
    }
  }
}

export function addTreeFromDslOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  parentRef: string,
  specs: DslNodeSpec | DslNodeSpec[]
): { createdNodeIds: string[]; refs: Record<string, string>; rootIds: string[] } {
  const parent = resolveNodeRef(container.rootNodeId, container.nodes, parentRef);
  const metrics = computeCanvasMetrics(
    project.canvasConfig,
    project.canvasConfig.referenceResolution
  );
  const expanded = expandNodeTreeWithPrefabs(
    container.rootNodeId,
    container.nodes,
    project.prefabs
  );
  const layout = resolveTreeLayout(
    container.rootNodeId,
    expanded.nodes,
    { x: metrics.canvasWidth, y: metrics.canvasHeight }
  );
  const pRect = layout[parent.id];
  const parentW = pRect?.width ?? metrics.canvasWidth;
  const parentH = pRect?.height ?? metrics.canvasHeight;

  const list = Array.isArray(specs) ? specs : [specs];
  const refMap = new Map<string, string>();
  const createdIds: string[] = [];
  const deferredRefs: DeferredNodeRefFix[] = [];
  const deferredTransitions: DeferredTransition[] = [];
  const rootIds: string[] = [];

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const stagingNodes: Record<string, UINode> = {
      ...cloneProject(container.nodes),
    };
    const stagingContainer: EditableContainerRef = {
      ...container,
      nodes: stagingNodes,
      isLinkedAlternative: false,
    };
    const stagedSubtrees: Array<{ rootId: string; nodeIds: string[] }> = [];
    for (const item of list) {
      const prevIds = new Set(Object.keys(stagingNodes));
      const built = buildDslNodeRecursive(
        project,
        stagingContainer,
        item,
        parent.id,
        refMap,
        createdIds,
        deferredRefs,
        deferredTransitions,
        parentW,
        parentH
      );
      rootIds.push(built.id);
      const nodeIds: string[] = [];
      for (const id of Object.keys(stagingNodes)) {
        if (!prevIds.has(id)) nodeIds.push(id);
      }
      stagedSubtrees.push({ rootId: built.id, nodeIds });
    }
    // Resolve internal @ref component links on stagingNodes BEFORE committing subtrees to screen.nodes / alt.extraNodes
    resolveDeferredNodeRefs(stagingContainer, refMap, deferredRefs);
    for (const { rootId, nodeIds } of stagedSubtrees) {
      const subtree: Record<string, UINode> = {};
      for (const id of nodeIds) {
        subtree[id] = stagingNodes[id];
      }
      addSubtreeInLinkedAlternative(
        container.screen,
        container.alternative,
        subtree,
        rootId,
        parent.id
      );
    }
    refreshContainerNodes(container);
  } else {
    for (const item of list) {
      const built = buildDslNodeRecursive(
        project,
        container,
        item,
        parent.id,
        refMap,
        createdIds,
        deferredRefs,
        deferredTransitions,
        parentW,
        parentH
      );
      rootIds.push(built.id);
    }
    resolveDeferredNodeRefs(container, refMap, deferredRefs);
  }

  if (container.kind === 'screen' && container.screenId) {
    for (const dt of deferredTransitions) {
      upsertTransitionOp(project, {
        sourceScreenRef: container.screenId,
        sourceAlternativeRef: container.alternativeId ?? null,
        sourceButtonNodeRef: dt.nodeId,
        action: dt.action,
        targetScreenRef: dt.target,
        targetAlternativeRef: dt.targetAlternative ?? null,
        label: dt.label,
      });
    }
  }

  assertValidProject(project);
  return {
    createdNodeIds: createdIds,
    refs: Object.fromEntries(refMap.entries()),
    rootIds,
  };
}

export function buildScreenFromDslOp(
  project: UIStudioProject,
  spec: DslScreenSpec,
  opts?: { replace?: boolean; featureOverride?: string }
): DslBuildResult {
  if (!spec || typeof spec.name !== 'string' || !spec.name.trim()) {
    throw validationError('DSL screen spec requires a non-empty "name".');
  }
  const featureRef =
    opts?.featureOverride ??
    spec.feature ??
    project.featureOrder[0] ??
    Object.keys(project.features)[0];
  if (!featureRef) {
    throw validationError('Project has no features. Create a feature first.');
  }
  const feat = resolveFeatureRef(project, featureRef);
  const kind: ScreenKind = spec.kind ?? 'screen';

  const existing = Object.values(project.screens).find(
    (s) =>
      s.featureId === feat.id &&
      s.name.toLowerCase() === spec.name.trim().toLowerCase()
  );

  if (existing && !opts?.replace) {
    throw validationError(
      `Screen "${spec.name}" already exists in feature "${feat.name}" [${existing.id}]. Pass --replace to overwrite it.`
    );
  }

  let previewBackdropId: string | null = null;
  if (spec.popupOptions?.previewBackdropScreen) {
    previewBackdropId = resolveScreenRef(
      project,
      spec.popupOptions.previewBackdropScreen
    ).id;
  } else if (kind === 'popup') {
    previewBackdropId =
      feat.entryScreenId ??
      feat.screenIds.find((sid) => project.screens[sid]?.kind === 'screen') ??
      null;
  }

  const fresh = createScreenDocument(
    feat.id,
    spec.name.trim(),
    kind
  );

  if (existing && opts?.replace) {
    fresh.id = existing.id;
    fresh.flowPosition = existing.flowPosition;
    fresh.comments = existing.comments;
    fresh.alternatives = existing.alternatives;
    fresh.alternativeOrder = existing.alternativeOrder;
  } else {
    fresh.flowPosition = spec.flowPosition
      ? parseVec2(spec.flowPosition, 'flowPosition')
      : {
          x: 120 + (feat.screenIds.length % 4) * 340,
          y: 120 + Math.floor(feat.screenIds.length / 4) * 280,
        };
  }

  if (kind === 'popup') {
    fresh.popupOptions = {
      backdropColor: spec.popupOptions?.backdropColor
        ? parseColor(spec.popupOptions.backdropColor)
        : { r: 0, g: 0, b: 0, a: 0.65 },
      closeOnBackdropClick: spec.popupOptions?.closeOnBackdropClick ?? true,
      previewBackdropScreenId: previewBackdropId,
    };
  }

  // Clear starter children on blank screen/popup when DSL provides children explicitly
  if (Array.isArray(spec.children)) {
    const rootNode = fresh.nodes[fresh.rootNodeId];
    rootNode.childrenIds = [];
    fresh.nodes = { [fresh.rootNodeId]: rootNode };
  }

  project.screens[fresh.id] = fresh;
  if (!feat.screenIds.includes(fresh.id)) {
    feat.screenIds.push(fresh.id);
  }
  if (!feat.entryScreenId && kind === 'screen') {
    feat.entryScreenId = fresh.id;
  }

  const container: EditableContainerRef = {
    kind: 'screen',
    screenId: fresh.id,
    alternativeId: null,
    rootNodeId: fresh.rootNodeId,
    nodes: fresh.nodes,
  };

  if (Array.isArray(spec.rootComponents)) {
    const root = fresh.nodes[fresh.rootNodeId];
    for (const compSpec of spec.rootComponents) {
      const compType = resolveComponentType(compSpec.type);
      const comp = createDefaultComponent(compType);
      root.components.push(
        applyComponentPatch(project, container, comp, compSpec)
      );
    }
  }

  const metrics = computeCanvasMetrics(
    project.canvasConfig,
    project.canvasConfig.referenceResolution
  );
  const refMap = new Map<string, string>();
  refMap.set('root', fresh.rootNodeId);
  const createdIds: string[] = [];
  const deferredRefs: DeferredNodeRefFix[] = [];
  const deferredTransitions: DeferredTransition[] = [];

  if (Array.isArray(spec.children)) {
    for (const childSpec of spec.children) {
      buildDslNodeRecursive(
        project,
        container,
        childSpec,
        fresh.rootNodeId,
        refMap,
        createdIds,
        deferredRefs,
        deferredTransitions,
        metrics.canvasWidth,
        metrics.canvasHeight
      );
    }
  }

  resolveDeferredNodeRefs(container, refMap, deferredRefs);

  if (existing && opts?.replace) {
    pruneOrphanedAlternativeDeltas(fresh);
  }

  // Optional declarative alternatives inside DslScreenSpec
  if (Array.isArray(spec.alternatives) && spec.alternatives.length > 0) {
    const resolveDslNodeTarget = (rawTarget: string): string => {
      if (rawTarget.startsWith('@')) {
        const mapped = refMap.get(rawTarget.slice(1));
        if (mapped) return mapped;
      }
      if (rawTarget.includes('::')) {
        const sep = rawTarget.indexOf('::');
        const head = rawTarget.slice(0, sep);
        const tail = rawTarget.slice(sep + 2);
        if (head.startsWith('@') && refMap.has(head.slice(1))) {
          return `${refMap.get(head.slice(1))!}::${tail}`;
        }
        return rawTarget;
      }
      return resolveNodeRef(fresh.rootNodeId, fresh.nodes, rawTarget).id;
    };

    for (const altSpec of spec.alternatives) {
      const alt = addScreenAlternativeOp(project, fresh.id, {
        name: altSpec.name,
        kind: altSpec.kind,
        from: altSpec.kind === 'standalone' ? 'blank' : 'default',
        description: altSpec.description,
      });
      if (altSpec.popupOptions && kind === 'popup') {
        alt.popupOptions = {
          backdropColor: altSpec.popupOptions.backdropColor
            ? parseColor(altSpec.popupOptions.backdropColor)
            : { r: 0, g: 0, b: 0, a: 0.65 },
          closeOnBackdropClick: altSpec.popupOptions.closeOnBackdropClick ?? true,
          previewBackdropScreenId: altSpec.popupOptions.previewBackdropScreen
            ? resolveScreenRef(project, altSpec.popupOptions.previewBackdropScreen).id
            : previewBackdropId,
        };
      }

      if (alt.kind === 'standalone' && Array.isArray(altSpec.children)) {
        const altRootId = alt.rootNodeId!;
        const altNodes = alt.nodes!;
        altNodes[altRootId].childrenIds = [];
        for (const k of Object.keys(altNodes)) {
          if (k !== altRootId) delete altNodes[k];
        }
        const altContainer: EditableContainerRef = {
          kind: 'screen',
          screenId: fresh.id,
          alternativeId: alt.id,
          rootNodeId: altRootId,
          nodes: altNodes,
          screen: fresh,
          alternative: alt,
          isLinkedAlternative: false,
        };
        const altRefMap = new Map<string, string>([['root', altRootId]]);
        const altCreatedIds: string[] = [];
        const altDeferredRefs: DeferredNodeRefFix[] = [];
        const altDeferredTrs: DeferredTransition[] = [];
        for (const childSpec of altSpec.children) {
          buildDslNodeRecursive(
            project,
            altContainer,
            childSpec,
            altRootId,
            altRefMap,
            altCreatedIds,
            altDeferredRefs,
            altDeferredTrs,
            metrics.canvasWidth,
            metrics.canvasHeight
          );
        }
        resolveDeferredNodeRefs(altContainer, altRefMap, altDeferredRefs);
        for (const dt of altDeferredTrs) {
          deferredTransitions.push({ ...dt, sourceAlternativeId: alt.id });
        }
      } else if (alt.kind === 'state' || alt.kind === 'visual') {
        if (alt.kind === 'visual' && altSpec.removedComponents) {
          for (const [nodeRef, types] of Object.entries(altSpec.removedComponents)) {
            const nid = resolveDslNodeTarget(nodeRef);
            if (!alt.removedComponents) alt.removedComponents = {};
            alt.removedComponents[nid] = types.map((t) =>
              resolveComponentType(t) as UIComponentType
            );
          }
        }
        if (alt.kind === 'visual' && altSpec.addedComponents) {
          for (const [nodeRef, comps] of Object.entries(altSpec.addedComponents)) {
            const nid = resolveDslNodeTarget(nodeRef);
            for (const cSpec of comps) {
              const ct = resolveComponentType(cSpec.type);
              const comp = applyComponentPatch(
                project,
                container,
                createDefaultComponent(ct),
                cSpec
              );
              addComponentInLinkedAlternative(fresh, alt, nid, comp);
            }
          }
        }
        if (alt.kind === 'visual' && Array.isArray(altSpec.extraNodes)) {
          const altContainer: EditableContainerRef = {
            kind: 'screen',
            screenId: fresh.id,
            alternativeId: alt.id,
            rootNodeId: fresh.rootNodeId,
            nodes: fresh.nodes,
            screen: fresh,
            alternative: alt,
            isLinkedAlternative: true,
          };
          for (const exSpec of altSpec.extraNodes) {
            const pid = resolveDslNodeTarget(exSpec.parent);
            const added = addTreeFromDslOp(project, altContainer, pid, exSpec.node);
            if (exSpec.index !== undefined && added.rootIds[0]) {
              if (!alt.extraNodeInsertionOrder) alt.extraNodeInsertionOrder = {};
              alt.extraNodeInsertionOrder[added.rootIds[0]] = exSpec.index;
            }
          }
        }
        if (Array.isArray(altSpec.overrides)) {
          for (const ov of altSpec.overrides) {
            const targetId = resolveDslNodeTarget(ov.node);
            setAlternativeOverrideOp(project, fresh.id, alt.id, {
              nodeRef: targetId,
              propertyPath: ov.propertyPath,
              value: ov.value,
            });
          }
        }
      }
    }
  }

  const createdTransitionIds: string[] = [];
  for (const dt of deferredTransitions) {
    const tr = upsertTransitionOp(project, {
      sourceScreenRef: fresh.id,
      sourceAlternativeRef: dt.sourceAlternativeId ?? null,
      sourceButtonNodeRef: dt.nodeId,
      action: dt.action,
      targetScreenRef: dt.target,
      targetAlternativeRef: dt.targetAlternative ?? null,
      label: dt.label,
    });
    createdTransitionIds.push(tr.id);
  }

  assertValidProject(project);
  return {
    screen: fresh,
    createdNodeIds: createdIds,
    refs: Object.fromEntries(refMap.entries()),
    createdTransitionIds,
    replaced: Boolean(existing && opts?.replace),
  };
}

export function createTemplateFromDslOp(
  project: UIStudioProject,
  spec: { name: string; category?: string; root: DslNodeSpec }
): PrefabAsset {
  const prefabId = createId('prefab');
  const rootId = createId('node');
  const rootNode = createNode(spec.root.name || spec.name, null, undefined, [], rootId);
  const prefab: PrefabAsset = {
    id: prefabId,
    name: spec.name.trim(),
    category: spec.category ?? 'Templates',
    source: 'local',
    rootNodeId: rootId,
    nodes: { [rootId]: rootNode },
  };
  project.prefabs[prefabId] = prefab;

  const container: EditableContainerRef = {
    kind: 'template',
    templateId: prefabId,
    rootNodeId: rootId,
    nodes: prefab.nodes,
  };

  // Apply root properties & build children
  const metrics = computeCanvasMetrics(
    project.canvasConfig,
    project.canvasConfig.referenceResolution
  );
  if (spec.root.size !== undefined) {
    rootNode.rectTransform.sizeDelta = parseVec2(spec.root.size, 'size');
  }
  if (spec.root.rectTransform) {
    rootNode.rectTransform = {
      ...rootNode.rectTransform,
      ...spec.root.rectTransform,
    };
  }
  const refMap = new Map<string, string>();
  refMap.set('root', rootId);
  if (spec.root.ref) refMap.set(spec.root.ref, rootId);
  const createdIds: string[] = [];
  const deferredRefs: DeferredNodeRefFix[] = [];
  const deferredTransitions: DeferredTransition[] = [];

  if (Array.isArray(spec.root.components)) {
    for (const compSpec of spec.root.components) {
      const compType = resolveComponentType(compSpec.type);
      const comp = createDefaultComponent(compType);
      rootNode.components.push(
        applyComponentPatch(project, container, comp, compSpec)
      );
    }
  }

  if (Array.isArray(spec.root.children)) {
    for (const child of spec.root.children) {
      buildDslNodeRecursive(
        project,
        container,
        child,
        rootId,
        refMap,
        createdIds,
        deferredRefs,
        deferredTransitions,
        rootNode.rectTransform.sizeDelta.x || metrics.canvasWidth,
        rootNode.rectTransform.sizeDelta.y || metrics.canvasHeight
      );
    }
  }
  resolveDeferredNodeRefs(container, refMap, deferredRefs);
  assertValidProject(project);
  return prefab;
}
