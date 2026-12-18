import {
  AspectRatioFitterComponent,
  ContentSizeFitterComponent,
  FontAsset,
  GridLayoutGroupComponent,
  HorizontalLayoutGroupComponent,
  ImageComponent,
  LayoutElementComponent,
  RawImageComponent,
  SpriteAsset,
  TextAnchor,
  TmpTextComponent,
  TmpTextStyleDefinition,
  UINode,
  Vec2,
  VerticalLayoutGroupComponent,
} from '@unity-ui-studio/schema';
import {
  applyMatrix,
  ComputedRect,
  computeSingleRectTransform,
  DrivenRectInfo,
  getEffectiveRectTransformForLayout,
  IDENTITY_MATRIX,
  Matrix2D,
  multiplyMatrix,
} from './rectTransform.js';

export interface TextMeasureInput {
  text: string;
  fontSize: number;
  fontFamily?: string;
  bold: boolean;
  italic: boolean;
  upperCase?: boolean;
  lowerCase?: boolean;
  wordWrapping: boolean;
  maxWidth: number | null;
  characterSpacing: number;
  lineSpacing: number;
  richText?: boolean;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
}

export interface LayoutResolveOptions {
  sprites?: Record<string, SpriteAsset>;
  fonts?: Record<string, FontAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  referencePixelsPerUnit?: number;
  measureText?: (input: TextMeasureInput) => Vec2;
}

interface AxisLayoutInput {
  min: number;
  preferred: number;
  flexible: number;
}

interface WorkingNodeRect {
  nodeId: string;
  parentId: string | null;
  parentWidth: number;
  parentHeight: number;
  left: number;
  bottom: number;
  width: number;
  height: number;
  pivotX: number;
  pivotY: number;
  scaleX: number;
  scaleY: number;
  rotationZ: number;
  anchorLeft: number;
  anchorRight: number;
  anchorBottom: number;
  anchorTop: number;
  isStretchedX: boolean;
  isStretchedY: boolean;
  effectiveAlpha: number;
  activeInHierarchy: boolean;
  drivenBy?: DrivenRectInfo;
  inputH: AxisLayoutInput;
  inputV: AxisLayoutInput;
  // Single-pass extracted enabled layout/graphic components (avoids ~20 .find() calls/node)
  img?: ImageComponent;
  rawImg?: RawImageComponent;
  txt?: TmpTextComponent;
  hvGroup?: HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent;
  grid?: GridLayoutGroupComponent;
  le?: LayoutElementComponent;
  csf?: ContentSizeFitterComponent;
  arf?: AspectRatioFitterComponent;
  needsLayoutInput: boolean;
  childrenSyncedW: number;
  childrenSyncedH: number;
  activeLayoutChildren?: UINode[];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/**
 * Matches UnityEngine.Mathf.Clamp(value, min, max): when min > max,
 * `if (v < min) return min` takes precedence over `max`.
 */
function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hasAnyLayoutComponent(nodes: Record<string, UINode>): boolean {
  for (const node of Object.values(nodes)) {
    for (const c of node.components) {
      if (
        c.enabled &&
        (c.type === 'HorizontalLayoutGroup' ||
          c.type === 'VerticalLayoutGroup' ||
          c.type === 'GridLayoutGroup' ||
          c.type === 'LayoutElement' ||
          c.type === 'ContentSizeFitter' ||
          c.type === 'AspectRatioFitter')
      ) {
        return true;
      }
    }
  }
  return false;
}

function getAlignmentOnAxis(alignment: TextAnchor, axis: 0 | 1): number {
  if (axis === 0) {
    if (
      alignment === 'UpperLeft' ||
      alignment === 'MiddleLeft' ||
      alignment === 'LowerLeft'
    ) {
      return 0;
    }
    if (
      alignment === 'UpperCenter' ||
      alignment === 'MiddleCenter' ||
      alignment === 'LowerCenter'
    ) {
      return 0.5;
    }
    return 1;
  } else {
    // Vertical: Unity LayoutGroup measures downward from Top (0) -> Middle (0.5) -> Bottom (1)
    if (
      alignment === 'UpperLeft' ||
      alignment === 'UpperCenter' ||
      alignment === 'UpperRight'
    ) {
      return 0;
    }
    if (
      alignment === 'MiddleLeft' ||
      alignment === 'MiddleCenter' ||
      alignment === 'MiddleRight'
    ) {
      return 0.5;
    }
    return 1;
  }
}

function defaultMeasureText(input: TextMeasureInput): Vec2 {
  const raw = input.text ?? '';
  const lineHeight = Math.max(
    input.fontSize * 0.85,
    input.fontSize * (1.15 + input.lineSpacing * 0.015)
  );
  if (raw.length === 0) {
    return { x: 0, y: lineHeight };
  }

  const charW =
    input.fontSize *
    (input.bold ? 0.6 : 0.55) *
    (1 + input.characterSpacing * 0.01);
  const paragraphs = raw.split('\n');

  if (!input.wordWrapping || input.maxWidth === null || input.maxWidth <= 1) {
    let maxW = 0;
    for (const p of paragraphs) {
      maxW = Math.max(maxW, p.length * charW);
    }
    return { x: maxW, y: paragraphs.length * lineHeight };
  }

  const maxCharsPerLine = Math.max(1, Math.floor(input.maxWidth / Math.max(1, charW)));
  let totalLines = 0;
  let widestLine = 0;
  for (const p of paragraphs) {
    if (p.length === 0) {
      totalLines += 1;
      continue;
    }
    const words = p.split(/\s+/);
    let curLen = 0;
    let lines = 1;
    for (const w of words) {
      const add = curLen === 0 ? w.length : curLen + 1 + w.length;
      if (add > maxCharsPerLine && curLen > 0) {
        widestLine = Math.max(widestLine, curLen * charW);
        lines++;
        curLen = w.length;
      } else {
        curLen = add;
      }
    }
    widestLine = Math.max(widestLine, Math.min(curLen, maxCharsPerLine) * charW);
    totalLines += lines;
  }

  return {
    x: Math.min(input.maxWidth, widestLine),
    y: Math.max(1, totalLines) * lineHeight,
  };
}

function getActiveLayoutChildren(
  node: UINode,
  nodes: Record<string, UINode>,
  working?: Record<string, WorkingNodeRect>
): UINode[] {
  const pw = working?.[node.id];
  if (pw?.activeLayoutChildren) return pw.activeLayoutChildren;
  const out: UINode[] = [];
  for (let i = 0; i < node.childrenIds.length; i++) {
    const cid = node.childrenIds[i];
    const child = nodes[cid];
    if (!child || !child.active) continue;
    const cw = working?.[cid];
    const le = cw
      ? cw.le
      : child.components.find(
          (c): c is LayoutElementComponent =>
            c.type === 'LayoutElement' && c.enabled
        );
    if (le?.ignoreLayout) continue;
    out.push(child);
  }
  if (pw) pw.activeLayoutChildren = out;
  return out;
}

function markDriven(
  work: WorkingNodeRect,
  sourceNodeId: string,
  componentType: string,
  flags: Partial<Omit<DrivenRectInfo, 'sourceNodeId' | 'componentType'>>
): void {
  if (!work.drivenBy) {
    work.drivenBy = {
      sourceNodeId,
      componentType,
      ...flags,
    };
  } else {
    work.drivenBy = {
      ...work.drivenBy,
      ...flags,
    };
  }
}

/**
 * Computes ILayoutElement priority-resolved { min, preferred, flexible } for a node on axis (0=H, 1=V).
 * Exact parity with UnityEngine.UI.LayoutUtility.GetLayoutProperty.
 */
function computeNodeAxisInput(
  node: UINode,
  axis: 0 | 1,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>,
  options: LayoutResolveOptions
): AxisLayoutInput {
  let minVal = 0;
  let minPrio = -Infinity;
  let prefVal = 0;
  let prefPrio = -Infinity;
  let flexVal = -1;
  let flexPrio = -Infinity;

  const submit = (
    prio: number,
    minCandidate: number,
    prefCandidate: number,
    flexCandidate: number
  ) => {
    if (minCandidate >= 0 && prio >= minPrio) {
      minVal = prio > minPrio ? minCandidate : Math.max(minVal, minCandidate);
      minPrio = prio;
    }
    if (prefCandidate >= 0 && prio >= prefPrio) {
      prefVal =
        prio > prefPrio ? prefCandidate : Math.max(prefVal, prefCandidate);
      prefPrio = prio;
    }
    if (flexCandidate >= 0 && prio >= flexPrio) {
      flexVal =
        prio > flexPrio ? flexCandidate : Math.max(flexVal, flexCandidate);
      flexPrio = prio;
    }
  };

  const refPPU = options.referencePixelsPerUnit ?? 100;
  const w = working[node.id];

  // Priority 0: Image intrinsic size
  const img = w?.img;
  if (img) {
    const sp = img.spriteId ? options.sprites?.[img.spriteId] : undefined;
    if (sp) {
      const ppuScale = refPPU / Math.max(0.001, sp.pixelsPerUnit || 100);
      const pref = (axis === 0 ? sp.width : sp.height) * ppuScale;
      submit(0, 0, pref, -1);
    } else {
      submit(0, 0, 0, -1);
    }
  }

  // Priority 0: RawImage intrinsic size (matches UnityEngine.UI.RawImage ILayoutElement)
  const rawImg = w?.rawImg;
  if (rawImg) {
    const tex = rawImg.textureId ? options.sprites?.[rawImg.textureId] : undefined;
    if (tex) {
      const pref = axis === 0 ? tex.width : tex.height;
      submit(0, 0, pref, -1);
    } else {
      submit(0, 0, 0, -1);
    }
  }

  // Priority 0: TMP_Text intrinsic size
  const txt = w?.txt;
  if (txt) {
    const measure = options.measureText ?? defaultMeasureText;
    const font = txt.fontId ? options.fonts?.[txt.fontId] : undefined;
    const measured = measure({
      text: txt.text,
      fontSize: txt.autoSize ? txt.fontSizeMax : txt.fontSize,
      fontFamily: font?.familyName,
      bold: txt.fontStyle.bold,
      italic: txt.fontStyle.italic,
      upperCase: txt.fontStyle.upperCase,
      lowerCase: txt.fontStyle.lowerCase,
      wordWrapping: txt.wordWrapping,
      maxWidth:
        axis === 1
          ? Math.max(
              1,
              (w?.width ?? 1) -
                ((txt.margin?.left ?? 0) + (txt.margin?.right ?? 0))
            )
          : null,
      characterSpacing: txt.characterSpacing,
      lineSpacing: txt.lineSpacing,
      richText: txt.richText !== false,
      tmpStyles:
        txt.styleSheetStyles && options.tmpStyles
          ? { ...options.tmpStyles, ...txt.styleSheetStyles }
          : (txt.styleSheetStyles ?? options.tmpStyles),
    });
    const marginExtra =
      axis === 0
        ? (txt.margin?.left ?? 0) + (txt.margin?.right ?? 0)
        : (txt.margin?.top ?? 0) + (txt.margin?.bottom ?? 0);
    submit(0, 0, Math.max(0, (axis === 0 ? measured.x : measured.y) + marginExtra), -1);
  }

  // Priority 0: HorizontalLayoutGroup / VerticalLayoutGroup
  const hvGroup = w?.hvGroup;
  if (hvGroup) {
    const isVertical = hvGroup.type === 'VerticalLayoutGroup';
    const res = calcHorizontalOrVerticalAlongAxis(
      node,
      hvGroup,
      axis,
      isVertical,
      nodes,
      working
    );
    submit(0, res.min, res.preferred, res.flexible);
  }

  // Priority 0: GridLayoutGroup
  const grid = w?.grid;
  if (grid) {
    const res = calcGridAlongAxis(node, grid, axis, nodes, working);
    submit(0, res.min, res.preferred, res.flexible);
  }

  // Configurable Priority (default 1): LayoutElement
  const le = w?.le && !w.le.ignoreLayout ? w.le : undefined;
  if (le) {
    if (axis === 0) {
      submit(le.layoutPriority, le.minWidth, le.preferredWidth, le.flexibleWidth);
    } else {
      submit(
        le.layoutPriority,
        le.minHeight,
        le.preferredHeight,
        le.flexibleHeight
      );
    }
  }

  // Ensure preferred >= min (Unity SetLayoutInputForAxis invariant)
  prefVal = Math.max(minVal, prefVal);

  return {
    min: minVal,
    preferred: prefVal,
    flexible: flexVal,
  };
}

function getChildSizes(
  childId: string,
  axis: 0 | 1,
  controlSize: boolean,
  childForceExpand: boolean,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): AxisLayoutInput {
  const cw = working[childId];
  if (!cw) return { min: 0, preferred: 0, flexible: 0 };

  let min: number;
  let preferred: number;
  let flexible: number;

  if (!controlSize) {
    // If child has its own active ContentSizeFitter on this axis, honor its self-fitted size!
    const childCsf = cw.csf;
    const csfMode = childCsf
      ? axis === 0
        ? childCsf.horizontalFit
        : childCsf.verticalFit
      : 'Unconstrained';
    let cur = axis === 0 ? cw.width : cw.height;
    if (csfMode !== 'Unconstrained') {
      const inp = axis === 0 ? cw.inputH : cw.inputV;
      cur = Math.max(0, csfMode === 'MinSize' ? inp.min : inp.preferred);
    }
    min = cur;
    preferred = cur;
    flexible = 0;
  } else {
    const inp = axis === 0 ? cw.inputH : cw.inputV;
    min = Math.max(0, inp.min);
    preferred = Math.max(min, inp.preferred);
    flexible = Math.max(0, inp.flexible);
  }

  if (childForceExpand) {
    flexible = Math.max(flexible, 1);
  }

  return { min, preferred, flexible };
}

function calcHorizontalOrVerticalAlongAxis(
  node: UINode,
  group: HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent,
  axis: 0 | 1,
  isVertical: boolean,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): AxisLayoutInput {
  const children = getActiveLayoutChildren(node, nodes, working);
  const combinedPadding =
    axis === 0
      ? group.padding.left + group.padding.right
      : group.padding.top + group.padding.bottom;
  const controlSize =
    axis === 0 ? group.childControlWidth : group.childControlHeight;
  const useScale = axis === 0 ? group.childScaleWidth : group.childScaleHeight;
  const forceExpand =
    axis === 0 ? group.childForceExpandWidth : group.childForceExpandHeight;

  const alongOtherAxis = isVertical !== (axis === 1);

  let totalMin = combinedPadding;
  let totalPreferred = combinedPadding;
  let totalFlexible = 0;

  for (const child of children) {
    const cw = working[child.id];
    const sizes = getChildSizes(
      child.id,
      axis,
      controlSize,
      forceExpand,
      nodes,
      working
    );
    const scaleFactor = useScale
      ? Math.abs(axis === 0 ? (cw?.scaleX ?? 1) : (cw?.scaleY ?? 1))
      : 1;

    const min = sizes.min * scaleFactor;
    const pref = sizes.preferred * scaleFactor;
    const flex = sizes.flexible * scaleFactor;

    if (alongOtherAxis) {
      totalMin = Math.max(min + combinedPadding, totalMin);
      totalPreferred = Math.max(pref + combinedPadding, totalPreferred);
      totalFlexible = Math.max(flex, totalFlexible);
    } else {
      totalMin += min + group.spacing;
      totalPreferred += pref + group.spacing;
      totalFlexible += flex;
    }
  }

  if (!alongOtherAxis && children.length > 0) {
    totalMin -= group.spacing;
    totalPreferred -= group.spacing;
  }
  totalPreferred = Math.max(totalMin, totalPreferred);

  return {
    min: totalMin,
    preferred: totalPreferred,
    flexible: totalFlexible,
  };
}

function calcGridAlongAxis(
  node: UINode,
  grid: GridLayoutGroupComponent,
  axis: 0 | 1,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): AxisLayoutInput {
  const count = getActiveLayoutChildren(node, nodes, working).length;

  if (axis === 0) {
    let minColumns: number;
    let preferredColumns: number;
    if (grid.constraint === 'FixedColumnCount') {
      minColumns = preferredColumns = Math.max(1, grid.constraintCount);
    } else if (grid.constraint === 'FixedRowCount') {
      minColumns = preferredColumns = Math.ceil(
        count / Math.max(1, grid.constraintCount) - 0.001
      );
    } else {
      minColumns = 1;
      preferredColumns = Math.ceil(Math.sqrt(count));
    }
    const padH = grid.padding.left + grid.padding.right;
    const minW =
      padH +
      grid.cellSize.x * minColumns +
      grid.spacing.x * Math.max(0, minColumns - 1);
    const prefW =
      padH +
      grid.cellSize.x * preferredColumns +
      grid.spacing.x * Math.max(0, preferredColumns - 1);
    return { min: minW, preferred: Math.max(minW, prefW), flexible: -1 };
  }

  // axis === 1 (Vertical — runs in Pass 3 after Pass 2 resolved horizontal width!)
  let minRows: number;
  if (grid.constraint === 'FixedColumnCount') {
    minRows = Math.ceil(count / Math.max(1, grid.constraintCount) - 0.001);
  } else if (grid.constraint === 'FixedRowCount') {
    minRows = Math.max(1, grid.constraintCount);
  } else {
    const parentW = working[node.id]?.width ?? 0;
    const availW = parentW - grid.padding.left - grid.padding.right;
    const denom = Math.max(0.001, grid.cellSize.x + grid.spacing.x);
    const cellCountX = Math.max(
      1,
      Math.floor((availW + grid.spacing.x + 0.001) / denom)
    );
    minRows = Math.ceil(count / cellCountX);
  }

  const padV = grid.padding.top + grid.padding.bottom;
  const minSpace =
    padV +
    grid.cellSize.y * minRows +
    grid.spacing.y * Math.max(0, minRows - 1);
  return { min: minSpace, preferred: minSpace, flexible: -1 };
}

function setNodeSizeAlongPivot(
  work: WorkingNodeRect,
  axis: 0 | 1,
  newSize: number
): void {
  const safeSize = Math.max(0, newSize);
  if (axis === 0) {
    const pivotPos = work.left + work.width * work.pivotX;
    work.width = safeSize;
    work.left = pivotPos - safeSize * work.pivotX;
  } else {
    const pivotPos = work.bottom + work.height * work.pivotY;
    work.height = safeSize;
    work.bottom = pivotPos - safeSize * work.pivotY;
  }
}

function placeChildAlongAxis(
  childWork: WorkingNodeRect,
  parentWork: WorkingNodeRect,
  axis: 0 | 1,
  posFromStart: number,
  drivenSize: number | null,
  scaleFactor: number,
  sourceNodeId: string,
  componentType: string
): void {
  if (axis === 0) {
    if (drivenSize !== null) {
      childWork.width = Math.max(0, drivenSize);
      markDriven(childWork, sourceNodeId, componentType, {
        posX: true,
        width: true,
        anchors: true,
      });
    } else {
      markDriven(childWork, sourceNodeId, componentType, {
        posX: true,
        anchors: true,
      });
    }
    const effectiveW = childWork.width * scaleFactor;
    const pivotInParentX = posFromStart + effectiveW * childWork.pivotX;
    childWork.left = pivotInParentX - childWork.width * childWork.pivotX;
  } else {
    if (drivenSize !== null) {
      childWork.height = Math.max(0, drivenSize);
      markDriven(childWork, sourceNodeId, componentType, {
        posY: true,
        height: true,
        anchors: true,
      });
    } else {
      markDriven(childWork, sourceNodeId, componentType, {
        posY: true,
        anchors: true,
      });
    }
    // Unity LayoutGroup positions vertically downward from parent Top!
    const effectiveH = childWork.height * scaleFactor;
    const pivotFromTop = posFromStart + effectiveH * (1 - childWork.pivotY);
    const pivotInParentY = parentWork.height - pivotFromTop;
    childWork.bottom = pivotInParentY - childWork.height * childWork.pivotY;
  }
}

function applyHorizontalOrVerticalControl(
  node: UINode,
  group: HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent,
  axis: 0 | 1,
  isVertical: boolean,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): void {
  const parentWork = working[node.id];
  if (!parentWork) return;

  const children = getActiveLayoutChildren(node, nodes, working);
  if (children.length === 0) return;

  const size = axis === 0 ? parentWork.width : parentWork.height;
  const padStart = axis === 0 ? group.padding.left : group.padding.top;
  const combinedPadding =
    axis === 0
      ? group.padding.left + group.padding.right
      : group.padding.top + group.padding.bottom;
  const innerSize = size - combinedPadding;
  const controlSize =
    axis === 0 ? group.childControlWidth : group.childControlHeight;
  const useScale = axis === 0 ? group.childScaleWidth : group.childScaleHeight;
  const forceExpand =
    axis === 0 ? group.childForceExpandWidth : group.childForceExpandHeight;
  const align = getAlignmentOnAxis(group.childAlignment, axis);

  const getStartOffset = (requiredSpaceWithoutPadding: number): number => {
    const requiredSpace = requiredSpaceWithoutPadding + combinedPadding;
    const surplus = size - requiredSpace;
    return padStart + surplus * align;
  };

  const alongOtherAxis = isVertical !== (axis === 1);

  if (alongOtherAxis) {
    for (const child of children) {
      const cw = working[child.id];
      if (!cw) continue;
      const sizes = getChildSizes(
        child.id,
        axis,
        controlSize,
        forceExpand,
        nodes,
        working
      );
      const scaleFactor = useScale
        ? Math.abs(axis === 0 ? cw.scaleX : cw.scaleY)
        : 1;

      const requiredSpace = clamp(
        innerSize,
        sizes.min,
        sizes.flexible > 0 ? size : sizes.preferred
      );
      const startOffset = getStartOffset(requiredSpace * scaleFactor);
      if (controlSize) {
        placeChildAlongAxis(
          cw,
          parentWork,
          axis,
          startOffset,
          requiredSpace,
          scaleFactor,
          node.id,
          group.type
        );
      } else {
        const childCsf = cw.csf;
        if (childCsf) {
          applyContentSizeFitter(child, childCsf, axis, working);
        }
        const curDim = axis === 0 ? cw.width : cw.height;
        const offsetInCell = (requiredSpace - curDim) * align;
        placeChildAlongAxis(
          cw,
          parentWork,
          axis,
          startOffset + offsetInCell,
          null,
          scaleFactor,
          node.id,
          group.type
        );
      }
    }
    return;
  }

  // Main axis layout
  const groupInput = axis === 0 ? parentWork.inputH : parentWork.inputV;
  let pos = padStart;
  let itemFlexibleMultiplier = 0;
  const surplusSpace = size - groupInput.preferred;

  if (surplusSpace > 0) {
    if (groupInput.flexible <= 0) {
      pos = getStartOffset(groupInput.preferred - combinedPadding);
    } else {
      itemFlexibleMultiplier = surplusSpace / groupInput.flexible;
    }
  }

  let minMaxLerp = 0;
  if (groupInput.min !== groupInput.preferred) {
    minMaxLerp = clamp01(
      (size - groupInput.min) / (groupInput.preferred - groupInput.min)
    );
  }

  const orderedChildren = group.reverseArrangement
    ? [...children].reverse()
    : children;

  for (const child of orderedChildren) {
    const cw = working[child.id];
    if (!cw) continue;
    const sizes = getChildSizes(
      child.id,
      axis,
      controlSize,
      forceExpand,
      nodes,
      working
    );
    const scaleFactor = useScale
      ? Math.abs(axis === 0 ? cw.scaleX : cw.scaleY)
      : 1;
    const childSize =
      lerp(sizes.min, sizes.preferred, minMaxLerp) +
      sizes.flexible * itemFlexibleMultiplier;

    if (controlSize) {
      placeChildAlongAxis(
        cw,
        parentWork,
        axis,
        pos,
        childSize,
        scaleFactor,
        node.id,
        group.type
      );
    } else {
      if (cw.csf) {
        applyContentSizeFitter(child, cw.csf, axis, working);
      }
      const curDim = axis === 0 ? cw.width : cw.height;
      const offsetInCell = (childSize - curDim) * align;
      placeChildAlongAxis(
        cw,
        parentWork,
        axis,
        pos + offsetInCell,
        null,
        scaleFactor,
        node.id,
        group.type
      );
    }
    pos += childSize * scaleFactor + group.spacing;
  }
}

function applyGridControl(
  node: UINode,
  grid: GridLayoutGroupComponent,
  axis: 0 | 1,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): void {
  const parentWork = working[node.id];
  if (!parentWork) return;
  const children = getActiveLayoutChildren(node, nodes, working);
  if (children.length === 0) return;

  if (axis === 0) {
    // Pass 2: Grid drives cell sizes on horizontal pass (matching Unity GridLayoutGroup.SetCellsAlongAxis(0))
    for (const child of children) {
      const cw = working[child.id];
      if (!cw) continue;
      cw.width = grid.cellSize.x;
      cw.height = grid.cellSize.y;
      markDriven(cw, node.id, 'GridLayoutGroup', {
        posX: true,
        posY: true,
        width: true,
        height: true,
        anchors: true,
      });
    }
    return;
  }

  // Pass 4 (axis === 1): Compute exact grid cell coordinates and position all children!
  const width = parentWork.width;
  const height = parentWork.height;

  let cellCountX = 1;
  let cellCountY = 1;

  if (grid.constraint === 'FixedColumnCount') {
    cellCountX = Math.max(1, grid.constraintCount);
    if (children.length > cellCountX) {
      cellCountY =
        Math.floor(children.length / cellCountX) +
        (children.length % cellCountX > 0 ? 1 : 0);
    }
  } else if (grid.constraint === 'FixedRowCount') {
    cellCountY = Math.max(1, grid.constraintCount);
    if (children.length > cellCountY) {
      cellCountX =
        Math.floor(children.length / cellCountY) +
        (children.length % cellCountY > 0 ? 1 : 0);
    }
  } else {
    if (grid.cellSize.x + grid.spacing.x <= 0) {
      cellCountX = Number.MAX_SAFE_INTEGER;
    } else {
      cellCountX = Math.max(
        1,
        Math.floor(
          (width -
            grid.padding.left -
            grid.padding.right +
            grid.spacing.x +
            0.001) /
            (grid.cellSize.x + grid.spacing.x)
        )
      );
    }
    if (grid.cellSize.y + grid.spacing.y <= 0) {
      cellCountY = Number.MAX_SAFE_INTEGER;
    } else {
      cellCountY = Math.max(
        1,
        Math.floor(
          (height -
            grid.padding.top -
            grid.padding.bottom +
            grid.spacing.y +
            0.001) /
            (grid.cellSize.y + grid.spacing.y)
        )
      );
    }
  }

  const cornerIndex =
    grid.startCorner === 'UpperLeft'
      ? 0
      : grid.startCorner === 'UpperRight'
        ? 1
        : grid.startCorner === 'LowerLeft'
          ? 2
          : 3;
  const cornerX = cornerIndex % 2;
  const cornerY = Math.floor(cornerIndex / 2);

  let cellsPerMainAxis: number;
  let actualCellCountX: number;
  let actualCellCountY: number;

  if (grid.startAxis === 'Horizontal') {
    cellsPerMainAxis = cellCountX;
    actualCellCountX = clamp(cellCountX, 1, children.length);
    if (grid.constraint === 'FixedRowCount') {
      actualCellCountY = Math.min(cellCountY, children.length);
    } else {
      actualCellCountY = clamp(
        cellCountY,
        1,
        Math.ceil(children.length / cellsPerMainAxis)
      );
    }
  } else {
    cellsPerMainAxis = cellCountY;
    actualCellCountY = clamp(cellCountY, 1, children.length);
    if (grid.constraint === 'FixedColumnCount') {
      actualCellCountX = Math.min(cellCountX, children.length);
    } else {
      actualCellCountX = clamp(
        cellCountX,
        1,
        Math.ceil(children.length / cellsPerMainAxis)
      );
    }
  }

  const requiredSpaceX =
    actualCellCountX * grid.cellSize.x +
    Math.max(0, actualCellCountX - 1) * grid.spacing.x;
  const requiredSpaceY =
    actualCellCountY * grid.cellSize.y +
    Math.max(0, actualCellCountY - 1) * grid.spacing.y;

  const alignX = getAlignmentOnAxis(grid.childAlignment, 0);
  const alignY = getAlignmentOnAxis(grid.childAlignment, 1);

  const startOffsetX =
    grid.padding.left +
    (width - (requiredSpaceX + grid.padding.left + grid.padding.right)) * alignX;
  const startOffsetY =
    grid.padding.top +
    (height - (requiredSpaceY + grid.padding.top + grid.padding.bottom)) *
      alignY;

  for (let i = 0; i < children.length; i++) {
    const cw = working[children[i].id];
    if (!cw) continue;

    let positionX: number;
    let positionY: number;
    if (grid.startAxis === 'Horizontal') {
      positionX = i % cellsPerMainAxis;
      positionY = Math.floor(i / cellsPerMainAxis);
    } else {
      positionX = Math.floor(i / cellsPerMainAxis);
      positionY = i % cellsPerMainAxis;
    }

    if (cornerX === 1) positionX = actualCellCountX - 1 - positionX;
    if (cornerY === 1) positionY = actualCellCountY - 1 - positionY;

    const posX = startOffsetX + (grid.cellSize.x + grid.spacing.x) * positionX;
    const posY = startOffsetY + (grid.cellSize.y + grid.spacing.y) * positionY;

    placeChildAlongAxis(
      cw,
      parentWork,
      0,
      posX,
      grid.cellSize.x,
      1,
      node.id,
      'GridLayoutGroup'
    );
    placeChildAlongAxis(
      cw,
      parentWork,
      1,
      posY,
      grid.cellSize.y,
      1,
      node.id,
      'GridLayoutGroup'
    );
  }
}

function applyContentSizeFitter(
  node: UINode,
  fitter: ContentSizeFitterComponent,
  axis: 0 | 1,
  working: Record<string, WorkingNodeRect>
): void {
  const work = working[node.id];
  if (!work) return;
  const mode = axis === 0 ? fitter.horizontalFit : fitter.verticalFit;
  if (mode === 'Unconstrained') return;

  const inp = axis === 0 ? work.inputH : work.inputV;
  const target = mode === 'MinSize' ? inp.min : inp.preferred;
  setNodeSizeAlongPivot(work, axis, target);
  markDriven(work, node.id, 'ContentSizeFitter', axis === 0 ? { width: true } : { height: true });
}

function applyAspectRatioFitter(
  node: UINode,
  fitter: AspectRatioFitterComponent,
  axis: 0 | 1,
  working: Record<string, WorkingNodeRect>
): void {
  const work = working[node.id];
  if (!work || fitter.aspectMode === 'None' || fitter.aspectRatio <= 0.0001) {
    return;
  }

  const ratio = fitter.aspectRatio;
  if (fitter.aspectMode === 'WidthControlsHeight' && axis === 1) {
    setNodeSizeAlongPivot(work, 1, work.width / ratio);
    markDriven(work, node.id, 'AspectRatioFitter', { height: true });
  } else if (fitter.aspectMode === 'HeightControlsWidth' && axis === 0) {
    setNodeSizeAlongPivot(work, 0, work.height * ratio);
    markDriven(work, node.id, 'AspectRatioFitter', { width: true });
  } else if (
    (fitter.aspectMode === 'FitInParent' ||
      fitter.aspectMode === 'EnvelopeParent') &&
    axis === 1
  ) {
    const pw = Math.max(0, work.parentWidth);
    const ph = Math.max(0, work.parentHeight);
    let targetW: number;
    let targetH: number;
    const parentRatio = ph > 0.0001 ? pw / ph : ratio;

    if (fitter.aspectMode === 'FitInParent') {
      if (parentRatio > ratio) {
        targetH = ph;
        targetW = ph * ratio;
      } else {
        targetW = pw;
        targetH = pw / ratio;
      }
    } else {
      // EnvelopeParent
      if (parentRatio > ratio) {
        targetW = pw;
        targetH = pw / ratio;
      } else {
        targetH = ph;
        targetW = ph * ratio;
      }
    }

    work.width = targetW;
    work.height = targetH;
    work.left = (pw - targetW) * 0.5;
    work.bottom = (ph - targetH) * 0.5;
    markDriven(work, node.id, 'AspectRatioFitter', {
      posX: true,
      posY: true,
      width: true,
      height: true,
      anchors: true,
    });
  }
}

/**
 * Re-resolves non-driven child rects against a parent whose dimensions changed
 * (e.g. due to ContentSizeFitter, AspectRatioFitter, or an outer LayoutGroup).
 */
function recomputeDirectChildrenFromRectTransform(
  parentNode: UINode,
  nodes: Record<string, UINode>,
  working: Record<string, WorkingNodeRect>
): void {
  const pw = working[parentNode.id];
  if (!pw || parentNode.childrenIds.length === 0) return;
  if (pw.childrenSyncedW === pw.width && pw.childrenSyncedH === pw.height) {
    return;
  }
  pw.childrenSyncedW = pw.width;
  pw.childrenSyncedH = pw.height;

  for (let i = 0; i < parentNode.childrenIds.length; i++) {
    const cid = parentNode.childrenIds[i];
    const child = nodes[cid];
    const cw = working[cid];
    if (!child || !cw) continue;
    cw.parentWidth = pw.width;
    cw.parentHeight = pw.height;

    // Recompute child's base RectTransform only on axes NOT driven by parent layout
    const base = computeSingleRectTransform(
      cid,
      getEffectiveRectTransformForLayout(child),
      pw.width,
      pw.height
    );
    cw.anchorLeft = base.anchorLeft;
    cw.anchorRight = base.anchorRight;
    cw.anchorBottom = base.anchorBottom;
    cw.anchorTop = base.anchorTop;

    if (!cw.drivenBy?.posX && !cw.drivenBy?.width) {
      cw.left = base.left;
      cw.width = base.width;
    } else if (!cw.drivenBy?.width) {
      cw.width = base.width;
    }
    if (!cw.drivenBy?.posY && !cw.drivenBy?.height) {
      cw.bottom = base.bottom;
      cw.height = base.height;
    } else if (!cw.drivenBy?.height) {
      cw.height = base.height;
    }
  }
}

/**
 * Full 4-Pass Unity LayoutRebuilder deterministic solver.
 */
export function solveUnityLayoutTree(
  rootNodeId: string,
  nodes: Record<string, UINode>,
  canvasSize: Vec2,
  options: LayoutResolveOptions = {}
): Record<string, ComputedRect> {
  const working: Record<string, WorkingNodeRect> = {};

  // Pass 0: Initial top-down RectTransform geometry + single-pass component extraction
  function initWalk(
    nodeId: string,
    parentId: string | null,
    parentW: number,
    parentH: number,
    parentAlpha: number,
    parentActive: boolean,
    parentHasHvGroup: boolean
  ) {
    const node = nodes[nodeId];
    if (!node) return;
    const activeInHierarchy = parentActive && node.active;
    let alpha = parentAlpha;
    let img: ImageComponent | undefined;
    let rawImg: RawImageComponent | undefined;
    let txt: TmpTextComponent | undefined;
    let hvGroup: HorizontalLayoutGroupComponent | VerticalLayoutGroupComponent | undefined;
    let grid: GridLayoutGroupComponent | undefined;
    let le: LayoutElementComponent | undefined;
    let csf: ContentSizeFitterComponent | undefined;
    let arf: AspectRatioFitterComponent | undefined;

    for (let i = 0; i < node.components.length; i++) {
      const comp = node.components[i];
      if (!comp.enabled) continue;
      switch (comp.type) {
        case 'CanvasGroup':
          alpha = comp.ignoreParentGroups ? comp.alpha : alpha * comp.alpha;
          break;
        case 'Image':
          if (!img) img = comp;
          break;
        case 'RawImage':
          if (!rawImg) rawImg = comp;
          break;
        case 'TMP_Text':
          if (!txt) txt = comp;
          break;
        case 'HorizontalLayoutGroup':
        case 'VerticalLayoutGroup':
          if (!hvGroup) hvGroup = comp;
          break;
        case 'GridLayoutGroup':
          if (!grid) grid = comp;
          break;
        case 'LayoutElement':
          if (!le) le = comp;
          break;
        case 'ContentSizeFitter':
          if (!csf) csf = comp;
          break;
        case 'AspectRatioFitter':
          if (!arf) arf = comp;
          break;
      }
    }

    const effectiveRt = getEffectiveRectTransformForLayout(node);
    const base = computeSingleRectTransform(
      nodeId,
      effectiveRt,
      parentW,
      parentH,
      IDENTITY_MATRIX,
      alpha,
      activeInHierarchy
    );

    const hasActiveCsf = Boolean(
      csf && (csf.horizontalFit !== 'Unconstrained' || csf.verticalFit !== 'Unconstrained')
    );
    const needsLayoutInput = Boolean(
      hasActiveCsf || hvGroup || (parentHasHvGroup && !le?.ignoreLayout)
    );

    working[nodeId] = {
      nodeId,
      parentId,
      parentWidth: parentW,
      parentHeight: parentH,
      left: base.left,
      bottom: base.bottom,
      width: base.width,
      height: base.height,
      pivotX: effectiveRt.pivot.x,
      pivotY: effectiveRt.pivot.y,
      scaleX: effectiveRt.scale.x,
      scaleY: effectiveRt.scale.y,
      rotationZ: effectiveRt.rotationZ,
      anchorLeft: base.anchorLeft,
      anchorRight: base.anchorRight,
      anchorBottom: base.anchorBottom,
      anchorTop: base.anchorTop,
      isStretchedX: base.isStretchedX,
      isStretchedY: base.isStretchedY,
      effectiveAlpha: alpha,
      activeInHierarchy,
      inputH: { min: 0, preferred: 0, flexible: -1 },
      inputV: { min: 0, preferred: 0, flexible: -1 },
      img,
      rawImg,
      txt,
      hvGroup,
      grid,
      le,
      csf,
      arf,
      needsLayoutInput,
      childrenSyncedW: base.width,
      childrenSyncedH: base.height,
    };

    const childParentHasHv = Boolean(hvGroup);
    for (let i = 0; i < node.childrenIds.length; i++) {
      initWalk(
        node.childrenIds[i],
        nodeId,
        base.width,
        base.height,
        alpha,
        activeInHierarchy,
        childParentHasHv
      );
    }
  }
  initWalk(rootNodeId, null, canvasSize.x, canvasSize.y, 1, true, false);

  // Pass 1: CalculateLayoutInputHorizontal (Bottom-Up — skip inactive subtrees & non-layout leaves)
  function calcHBottomUp(nodeId: string) {
    const node = nodes[nodeId];
    const work = working[nodeId];
    if (!node || !work || !work.activeInHierarchy) return;
    for (let i = 0; i < node.childrenIds.length; i++) calcHBottomUp(node.childrenIds[i]);
    if (work.needsLayoutInput) {
      work.inputH = computeNodeAxisInput(node, 0, nodes, working, options);
    }
  }
  calcHBottomUp(rootNodeId);

  // Pass 2: SetLayoutHorizontal (Top-Down)
  function setHTopDown(nodeId: string) {
    const node = nodes[nodeId];
    const work = working[nodeId];
    if (!node || !work || !work.activeInHierarchy) return;

    if (work.csf) applyContentSizeFitter(node, work.csf, 0, working);
    if (work.arf) applyAspectRatioFitter(node, work.arf, 0, working);

    // Propagate parent width changes to non-driven children before running children
    recomputeDirectChildrenFromRectTransform(node, nodes, working);

    if (work.hvGroup) {
      applyHorizontalOrVerticalControl(
        node,
        work.hvGroup,
        0,
        work.hvGroup.type === 'VerticalLayoutGroup',
        nodes,
        working
      );
    }

    if (work.grid) applyGridControl(node, work.grid, 0, nodes, working);

    for (let i = 0; i < node.childrenIds.length; i++) setHTopDown(node.childrenIds[i]);
  }
  setHTopDown(rootNodeId);

  // Pass 3: CalculateLayoutInputVertical (Bottom-Up — uses Pass 2 resolved widths!)
  function calcVBottomUp(nodeId: string) {
    const node = nodes[nodeId];
    const work = working[nodeId];
    if (!node || !work || !work.activeInHierarchy) return;
    for (let i = 0; i < node.childrenIds.length; i++) calcVBottomUp(node.childrenIds[i]);
    if (work.needsLayoutInput) {
      work.inputV = computeNodeAxisInput(node, 1, nodes, working, options);
    }
  }
  calcVBottomUp(rootNodeId);

  // Pass 4: SetLayoutVertical (Top-Down)
  function setVTopDown(nodeId: string) {
    const node = nodes[nodeId];
    const work = working[nodeId];
    if (!node || !work || !work.activeInHierarchy) return;

    if (work.csf) applyContentSizeFitter(node, work.csf, 1, working);
    if (work.arf) applyAspectRatioFitter(node, work.arf, 1, working);

    recomputeDirectChildrenFromRectTransform(node, nodes, working);

    if (work.hvGroup) {
      applyHorizontalOrVerticalControl(
        node,
        work.hvGroup,
        1,
        work.hvGroup.type === 'VerticalLayoutGroup',
        nodes,
        working
      );
    }

    if (work.grid) applyGridControl(node, work.grid, 1, nodes, working);

    for (let i = 0; i < node.childrenIds.length; i++) setVTopDown(node.childrenIds[i]);
  }
  setVTopDown(rootNodeId);

  // Pass 5: Finalize world matrices, corners, canvasBounds & CSS coordinates
  const finalResult: Record<string, ComputedRect> = {};

  function finalizeWalk(nodeId: string, parentLocalToCanvas: Matrix2D) {
    const node = nodes[nodeId];
    const w = working[nodeId];
    if (!node || !w) return;

    const right = w.left + w.width;
    const top = w.bottom + w.height;
    const pivotInParentX = w.left + w.width * w.pivotX;
    const pivotInParentY = w.bottom + w.height * w.pivotY;

    const rad = (w.rotationZ * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const pxLocal = w.width * w.pivotX;
    const pyLocal = w.height * w.pivotY;

    const a = cos * w.scaleX;
    const b = sin * w.scaleX;
    const c = -sin * w.scaleY;
    const d = cos * w.scaleY;
    const tx = pivotInParentX - (a * pxLocal + c * pyLocal);
    const ty = pivotInParentY - (b * pxLocal + d * pyLocal);

    const localToParent: Matrix2D = { a, b, c, d, tx, ty };
    const localToCanvas = multiplyMatrix(parentLocalToCanvas, localToParent);

    const bl = applyMatrix(localToCanvas, { x: 0, y: 0 });
    const tl = applyMatrix(localToCanvas, { x: 0, y: w.height });
    const tr = applyMatrix(localToCanvas, { x: w.width, y: w.height });
    const br = applyMatrix(localToCanvas, { x: w.width, y: 0 });
    const canvasPivot = applyMatrix(localToCanvas, { x: pxLocal, y: pyLocal });

    const xs = [bl.x, tl.x, tr.x, br.x];
    const ys = [bl.y, tl.y, tr.y, br.y];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const offsetMin = { x: w.left - w.anchorLeft, y: w.bottom - w.anchorBottom };
    const offsetMax = { x: right - w.anchorRight, y: top - w.anchorTop };

    finalResult[nodeId] = {
      nodeId,
      parentWidth: w.parentWidth,
      parentHeight: w.parentHeight,
      width: w.width,
      height: w.height,
      anchorLeft: w.anchorLeft,
      anchorRight: w.anchorRight,
      anchorBottom: w.anchorBottom,
      anchorTop: w.anchorTop,
      pivotInParent: { x: pivotInParentX, y: pivotInParentY },
      left: w.left,
      right,
      bottom: w.bottom,
      top,
      offsetMin,
      offsetMax,
      stretchOffsets: {
        left: offsetMin.x,
        right: -offsetMax.x,
        bottom: offsetMin.y,
        top: -offsetMax.y,
      },
      isStretchedX: w.isStretchedX,
      isStretchedY: w.isStretchedY,
      localToCanvas,
      canvasPivot,
      worldCorners: [bl, tl, tr, br],
      canvasBounds: {
        minX,
        minY,
        maxX,
        maxY,
        width: maxX - minX,
        height: maxY - minY,
      },
      cssInParent: {
        left: w.left,
        top: w.parentHeight - top,
        width: w.width,
        height: w.height,
      },
      effectiveAlpha: w.effectiveAlpha,
      activeInHierarchy: w.activeInHierarchy,
      drivenBy: w.drivenBy,
    };

    for (const cid of node.childrenIds) {
      finalizeWalk(cid, localToCanvas);
    }
  }

  finalizeWalk(rootNodeId, IDENTITY_MATRIX);
  return finalResult;
}
