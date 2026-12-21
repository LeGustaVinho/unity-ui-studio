import {
  createDefaultComponent,
  UIComponent,
  UIComponentType,
  uiComponentSchema,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  addComponentInLinkedAlternative,
  pruneOrphanedAlternativeDeltas,
  removeComponentInLinkedAlternative,
  upsertAlternativeOverride,
} from '@unity-ui-studio/layout-engine';
import { parseColor, parsePadding, parseVec2 } from '../core/color.js';
import { validationError } from '../core/errors.js';
import {
  resolveAtlasRef,
  resolveFontRef,
  resolveNodeRef,
  resolveSpriteRef,
} from '../core/refs.js';
import { assertValidProject } from './projectOps.js';
import {
  type EditableContainerRef,
  refreshContainerNodes,
} from './nodeOps.js';

export const ALL_COMPONENT_TYPES: readonly UIComponentType[] = [
  'Image',
  'RawImage',
  'TMP_Text',
  'Button',
  'Toggle',
  'ToggleGroup',
  'Slider',
  'TMP_InputField',
  'TMP_Dropdown',
  'Scrollbar',
  'ScrollRect',
  'RectMask2D',
  'Mask',
  'SoftMask',
  'SoftMaskable',
  'MaskingShape',
  'CanvasGroup',
  'CanvasRenderer',
  'Canvas',
  'GraphicRaycaster',
  'HorizontalLayoutGroup',
  'VerticalLayoutGroup',
  'GridLayoutGroup',
  'LayoutElement',
  'ContentSizeFitter',
  'AspectRatioFitter',
] as const;

export function resolveComponentType(raw: string): UIComponentType {
  const needle = raw.trim().toLowerCase();
  const aliases: Record<string, UIComponentType> = {
    text: 'TMP_Text',
    tmp: 'TMP_Text',
    tmptext: 'TMP_Text',
    input: 'TMP_InputField',
    inputfield: 'TMP_InputField',
    dropdown: 'TMP_Dropdown',
    hlg: 'HorizontalLayoutGroup',
    vlg: 'VerticalLayoutGroup',
    glg: 'GridLayoutGroup',
    csf: 'ContentSizeFitter',
    arf: 'AspectRatioFitter',
    le: 'LayoutElement',
    cg: 'CanvasGroup',
    sm: 'SoftMask',
    softmask: 'SoftMask',
    softmaskable: 'SoftMaskable',
    maskingshape: 'MaskingShape',
    img: 'Image',
    btn: 'Button',
  };
  if (aliases[needle]) return aliases[needle];
  const exact = ALL_COMPONENT_TYPES.find((t) => t.toLowerCase() === needle);
  if (exact) return exact;
  throw validationError(
    `Unknown component type "${raw}". Valid types: ${ALL_COMPONENT_TYPES.join(', ')}`
  );
}

/**
 * Parses a raw CLI --set value string ("true", "42", "#FF0000", "null", JSON, or plain string).
 */
export function parseCliFieldValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function coerceComponentFieldValue(
  project: UIStudioProject,
  container: EditableContainerRef,
  fieldPath: string,
  value: unknown
): { normalizedPath: string; normalizedValue: unknown } {
  // Friendly aliases (sprite -> spriteId, font -> fontId, texture -> textureId)
  let normalizedPath = fieldPath;
  if (fieldPath === 'sprite') normalizedPath = 'spriteId';
  else if (fieldPath === 'font') normalizedPath = 'fontId';
  else if (fieldPath === 'texture') normalizedPath = 'textureId';
  else if (fieldPath === 'spriteAtlas') normalizedPath = 'spriteAtlasId';

  const lastSeg = normalizedPath.split('.').pop() ?? normalizedPath;
  const lowerLast = lastSeg.toLowerCase();

  // Colors
  if (
    lowerLast === 'color' ||
    lowerLast.endsWith('color')
  ) {
    return { normalizedPath, normalizedValue: parseColor(value) };
  }

  // Padding / margin
  if (lowerLast === 'padding' || lowerLast === 'margin') {
    return { normalizedPath, normalizedValue: parsePadding(value) };
  }

  // Vec2 fields (softness, cellSize, GridLayoutGroup.spacing when object/array/string with comma)
  if (lowerLast === 'softness' || lowerLast === 'cellsize') {
    return { normalizedPath, normalizedValue: parseVec2(value, lastSeg) };
  }
  if (
    lowerLast === 'spacing' &&
    (Array.isArray(value) ||
      (typeof value === 'object' && value !== null) ||
      (typeof value === 'string' && value.includes(',')))
  ) {
    return { normalizedPath, normalizedValue: parseVec2(value, 'spacing') };
  }

  // Sprite references by name/GUID/ID
  if (
    value !== null &&
    typeof value === 'string' &&
    value.length > 0 &&
    (lowerLast === 'spriteid' ||
      lowerLast === 'textureid' ||
      lowerLast.endsWith('spriteid'))
  ) {
    const sprite = resolveSpriteRef(project, value);
    return { normalizedPath, normalizedValue: sprite.id };
  }

  // SpriteAtlas reference
  if (
    value !== null &&
    typeof value === 'string' &&
    value.length > 0 &&
    lowerLast === 'spriteatlasid'
  ) {
    const atlas = resolveAtlasRef(project, value);
    return { normalizedPath, normalizedValue: atlas.id };
  }

  // Font reference
  if (
    value !== null &&
    typeof value === 'string' &&
    value.length > 0 &&
    lowerLast === 'fontid'
  ) {
    const font = resolveFontRef(project, value);
    return { normalizedPath, normalizedValue: font.id };
  }

  // Node ID references
  if (
    value !== null &&
    typeof value === 'string' &&
    value.length > 0 &&
    lowerLast.endsWith('nodeid')
  ) {
    const refNode = resolveNodeRef(container.rootNodeId, container.nodes, value);
    return { normalizedPath, normalizedValue: refNode.id };
  }

  return { normalizedPath, normalizedValue: value };
}

export function setNestedField(
  obj: Record<string, unknown>,
  fieldPath: string,
  value: unknown
): void {
  const parts = fieldPath.split('.');
  let cursor = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (
      cursor[key] === null ||
      cursor[key] === undefined ||
      typeof cursor[key] !== 'object'
    ) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
}

export function applyComponentPatch(
  project: UIStudioProject,
  container: EditableContainerRef,
  comp: UIComponent,
  patch: Record<string, unknown>
): UIComponent {
  const target = comp as unknown as Record<string, unknown>;
  for (const [key, rawVal] of Object.entries(patch)) {
    if (key === 'type') continue;
    const { normalizedPath, normalizedValue } = coerceComponentFieldValue(
      project,
      container,
      key,
      rawVal
    );
    setNestedField(target, normalizedPath, normalizedValue);
  }
  const parsed = uiComponentSchema.safeParse(comp);
  if (!parsed.success) {
    throw validationError(
      `Invalid ${comp.type} component properties: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      parsed.error.issues
    );
  }
  return parsed.data;
}

export function addComponentOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  rawType: string,
  patch?: Record<string, unknown>
): UIComponent {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const compType = resolveComponentType(rawType);
  const isVisualLinked =
    Boolean(container.isLinkedAlternative && container.alternative?.kind === 'visual');

  const existing = node.components.find((c) => c.type === compType);
  if (existing) {
    throw validationError(
      `Node "${node.name}" already has a ${compType} component. Use \`comp set\` to modify it.`
    );
  }
  // Enforce Unity rule: max 1 MaskableGraphic per GameObject (Visual Option auto-swaps conflicting base graphic/layout)
  const GRAPHIC_TYPES: UIComponentType[] = ['Image', 'RawImage', 'TMP_Text'];
  if (!isVisualLinked && GRAPHIC_TYPES.includes(compType)) {
    const existingGraphic = node.components.find((c) =>
      GRAPHIC_TYPES.includes(c.type)
    );
    if (existingGraphic) {
      throw validationError(
        `Unity uGUI forbids multiple Graphic components on the same GameObject ("${node.name}" already has ${existingGraphic.type}; create a child node for ${compType}).`
      );
    }
  }

  let comp = createDefaultComponent(compType);
  if (patch && Object.keys(patch).length > 0) {
    comp = applyComponentPatch(project, container, comp, patch);
  }

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const res = addComponentInLinkedAlternative(
      container.screen,
      container.alternative,
      node.id,
      comp
    );
    if (!res.ok) {
      throw validationError(res.reason ?? `Could not add ${compType} to "${node.name}".`);
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return (
      container.nodes[node.id]?.components.find((c) => c.type === compType) ?? comp
    );
  }

  node.components.push(comp);
  assertValidProject(project);
  return comp;
}

export function setComponentOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  rawType: string,
  patch: Record<string, unknown>
): UIComponent {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const compType = resolveComponentType(rawType);
  const idx = node.components.findIndex((c) => c.type === compType);
  if (idx === -1) {
    throw validationError(
      `Node "${node.name}" does not have a ${compType} component. Use \`comp add\` first.`
    );
  }

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    const alt = container.alternative;
    // Validate patched component shape first on a clone
    const cloned = JSON.parse(JSON.stringify(node.components[idx])) as UIComponent;
    const validated = applyComponentPatch(project, container, cloned, patch);

    if (alt.kind === 'visual' && alt.extraNodes?.[node.id]) {
      const exIdx = alt.extraNodes[node.id].components.findIndex(
        (c) => c.type === compType
      );
      if (exIdx >= 0) alt.extraNodes[node.id].components[exIdx] = validated;
    } else {
      for (const [key, rawVal] of Object.entries(patch)) {
        if (key === 'type') continue;
        const { normalizedPath, normalizedValue } = coerceComponentFieldValue(
          project,
          container,
          key,
          rawVal
        );
        upsertAlternativeOverride(
          container.screen,
          alt,
          project.prefabs,
          node.id,
          `component:${compType}.${normalizedPath}`,
          normalizedValue
        );
      }
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return (
      container.nodes[node.id]?.components.find((c) => c.type === compType) ??
      validated
    );
  }

  const updated = applyComponentPatch(project, container, node.components[idx], patch);
  node.components[idx] = updated;
  assertValidProject(project);
  return updated;
}

export function removeComponentOp(
  project: UIStudioProject,
  container: EditableContainerRef,
  nodeRef: string,
  rawType: string,
  opts?: { forceShared?: boolean }
): { removedType: UIComponentType; mode?: string } {
  const node = resolveNodeRef(container.rootNodeId, container.nodes, nodeRef);
  const compType = resolveComponentType(rawType);

  if (container.isLinkedAlternative && container.screen && container.alternative) {
    if (container.alternative.kind === 'state' && opts?.forceShared) {
      const base = container.screen.nodes[node.id];
      if (!base || !base.components.some((c) => c.type === compType)) {
        throw validationError(`Node "${node.name}" does not have a ${compType} component.`);
      }
      base.components = base.components.filter((c) => c.type !== compType);
      pruneOrphanedAlternativeDeltas(container.screen);
      refreshContainerNodes(container);
      assertValidProject(project);
      return { removedType: compType, mode: 'removed-from-shared' };
    }
    const res = removeComponentInLinkedAlternative(
      container.screen,
      container.alternative,
      node.id,
      compType
    );
    if (!res.ok) {
      throw validationError(
        res.reason ?? `Node "${node.name}" does not have a ${compType} component.`
      );
    }
    refreshContainerNodes(container);
    assertValidProject(project);
    return { removedType: compType, mode: res.mode };
  }

  const before = node.components.length;
  node.components = node.components.filter((c) => c.type !== compType);
  if (node.components.length === before) {
    throw validationError(
      `Node "${node.name}" does not have a ${compType} component.`
    );
  }
  if (container.kind === 'screen' && container.screen && !container.alternativeId) {
    pruneOrphanedAlternativeDeltas(container.screen);
  }
  assertValidProject(project);
  return { removedType: compType };
}
