import {
  collectUnityPrefabExportImpact,
  isLinkedAlternative,
  ScreenAlternative,
  ScreenDocument,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  resolveScreenAlternativeTree,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import {
  buildNodePathIndex,
  resolveAlternativeRef,
  resolveDevicePresetRef,
  resolveScreenRef,
} from '../core/refs.js';
import { validateFlowOp } from './flowOps.js';

export interface AuditIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  screenId?: string;
  screenName?: string;
  alternativeId?: string;
  alternativeName?: string;
  deviceId?: string;
  nodeId?: string;
  nodePath?: string;
  message: string;
}

export interface AuditReport {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  screensAudited: number;
  devicesAudited: string[];
  issues: AuditIssue[];
}

const COMPONENT_NODE_REF_FIELDS = [
  'targetGraphicNodeId',
  'graphicNodeId',
  'toggleGroupNodeId',
  'fillRectNodeId',
  'handleRectNodeId',
  'placeholderNodeId',
  'textComponentNodeId',
  'templateNodeId',
  'captionTextNodeId',
  'captionImageNodeId',
  'itemTextNodeId',
  'itemImageNodeId',
  'contentNodeId',
  'viewportNodeId',
  'horizontalScrollbarNodeId',
  'verticalScrollbarNodeId',
] as const;

const GRAPHIC_TYPES = new Set(['Image', 'RawImage', 'TMP_Text']);

function rectsOverlap(
  a: { minX: number; minY: number; maxX: number; maxY: number },
  b: { minX: number; minY: number; maxX: number; maxY: number }
): number {
  const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const oy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  return ox * oy;
}

export function auditProjectOp(
  project: UIStudioProject,
  opts?: {
    screenRefs?: string[];
    deviceRefs?: string[];
    alternativeRef?: string;
    includeAlternatives?: boolean;
  }
): AuditReport {
  const issues: AuditIssue[] = [];
  const screens: ScreenDocument[] =
    opts?.screenRefs && opts.screenRefs.length > 0
      ? opts.screenRefs.map((r) => resolveScreenRef(project, r))
      : Object.values(project.screens);

  const devices =
    opts?.deviceRefs && opts.deviceRefs.length > 0
      ? opts.deviceRefs.map((d) => resolveDevicePresetRef(project, d))
      : [resolveDevicePresetRef(project)];

  // Project-level checks
  const impact = collectUnityPrefabExportImpact(project);
  for (const dupGuid of impact.duplicateDirectGuids) {
    issues.push({
      severity: 'error',
      code: 'DUPLICATE_DIRECT_PREFAB_GUID',
      message: `Multiple screens target the same Unity prefab GUID (${dupGuid}) in Direct overwrite mode.`,
    });
  }

  const flowCheck = validateFlowOp(project);
  for (const fi of flowCheck.issues) {
    issues.push({
      severity: fi.severity,
      code: `FLOW_${fi.code}`,
      screenId: fi.screenId,
      message: fi.message,
    });
  }

  for (const screen of screens) {
    // Validate linked-alternative delta integrity on every screen
    for (const alt of Object.values(screen.alternatives ?? {})) {
      if (!isLinkedAlternative(alt)) continue;
      for (const ov of alt.overrides ?? []) {
        const ownerId = ov.targetNodeId.includes('::')
          ? ov.targetNodeId.split('::')[0]
          : ov.targetNodeId;
        if (!screen.nodes[ownerId]) {
          issues.push({
            severity: 'warning',
            code: 'ORPHANED_ALT_OVERRIDE',
            screenId: screen.id,
            screenName: screen.name,
            alternativeId: alt.id,
            alternativeName: alt.name,
            nodeId: ov.targetNodeId,
            message: `Alternative "${alt.name}" (${alt.kind}) has override "${ov.propertyPath}" targeting missing node "${ov.targetNodeId}".`,
          });
        }
      }
    }

    const targetsToAudit: Array<{ alt: ScreenAlternative | null }> = [];
    if (opts?.alternativeRef) {
      targetsToAudit.push({
        alt: resolveAlternativeRef(screen, opts.alternativeRef),
      });
    } else {
      targetsToAudit.push({ alt: null });
      if (opts?.includeAlternatives && screen.alternatives) {
        for (const altId of screen.alternativeOrder ?? Object.keys(screen.alternatives)) {
          const alt = screen.alternatives[altId];
          if (alt) targetsToAudit.push({ alt });
        }
      }
    }

    for (const target of targetsToAudit) {
      const resolvedView = resolveScreenAlternativeTree(
        screen,
        target.alt?.id ?? null
      );
      const expanded = expandNodeTreeWithPrefabs(
        resolvedView.rootNodeId,
        resolvedView.nodes,
        project.prefabs
      );
      const { idToPath } = buildNodePathIndex(
        resolvedView.rootNodeId,
        expanded.nodes
      );
      const targetScreenLabel = target.alt
        ? `${screen.name} · ${target.alt.name}`
        : screen.name;

      const altFields = target.alt
        ? { alternativeId: target.alt.id, alternativeName: target.alt.name }
        : {};

      // Structural & reference checks (device-independent)
      for (const node of Object.values(expanded.nodes)) {
        const nodePath = idToPath.get(node.id) ?? node.name;

        // Unity 1-Graphic rule
        const graphics = node.components.filter((c) => GRAPHIC_TYPES.has(c.type));
        if (graphics.length > 1) {
          issues.push({
            severity: 'error',
            code: 'MULTIPLE_GRAPHICS_ON_NODE',
            screenId: screen.id,
            screenName: targetScreenLabel,
            ...altFields,
            nodeId: node.id,
            nodePath,
            message: `Node "${nodePath}" has multiple MaskableGraphic components (${graphics.map((g) => g.type).join(', ')}). Unity uGUI only allows 1 per GameObject.`,
          });
        }

      if (node.prefabInstance && !project.prefabs[node.prefabInstance.prefabId]) {
        issues.push({
          severity: 'error',
          code: 'MISSING_TEMPLATE_REF',
          screenId: screen.id,
          screenName: targetScreenLabel,
          ...altFields,
          nodeId: node.id,
          nodePath,
          message: `Node "${nodePath}" references missing template "${node.prefabInstance.prefabId}".`,
        });
      }

      for (const comp of node.components) {
        if (comp.type === 'Image' && comp.spriteId && !project.assets.sprites[comp.spriteId]) {
          issues.push({
            severity: 'error',
            code: 'MISSING_SPRITE_REF',
            screenId: screen.id,
            screenName: targetScreenLabel,
            ...altFields,
            nodeId: node.id,
            nodePath,
            message: `Image on "${nodePath}" references missing sprite "${comp.spriteId}".`,
          });
        }
        if (comp.type === 'RawImage' && comp.textureId && !project.assets.sprites[comp.textureId]) {
          issues.push({
            severity: 'error',
            code: 'MISSING_TEXTURE_REF',
            screenId: screen.id,
            screenName: targetScreenLabel,
            ...altFields,
            nodeId: node.id,
            nodePath,
            message: `RawImage on "${nodePath}" references missing texture "${comp.textureId}".`,
          });
        }
        if (comp.type === 'TMP_Text') {
          if (comp.fontId && !project.assets.fonts[comp.fontId]) {
            issues.push({
              severity: 'error',
              code: 'MISSING_FONT_REF',
              screenId: screen.id,
              screenName: targetScreenLabel,
              ...altFields,
              nodeId: node.id,
              nodePath,
              message: `TMP_Text on "${nodePath}" references missing font "${comp.fontId}".`,
            });
          }
          if (comp.fontSize < 14) {
            issues.push({
              severity: 'info',
              code: 'SMALL_FONT_SIZE',
              screenId: screen.id,
              screenName: targetScreenLabel,
              ...altFields,
              nodeId: node.id,
              nodePath,
              message: `TMP_Text on "${nodePath}" uses a very small fontSize (${comp.fontSize}px).`,
            });
          }
        }

        const record = comp as unknown as Record<string, unknown>;
        for (const field of COMPONENT_NODE_REF_FIELDS) {
          const targetId = record[field];
          if (typeof targetId === 'string' && targetId && !expanded.nodes[targetId]) {
            issues.push({
              severity: 'error',
              code: 'BROKEN_COMPONENT_NODE_REF',
              screenId: screen.id,
              screenName: targetScreenLabel,
              ...altFields,
              nodeId: node.id,
              nodePath,
              message: `${comp.type}.${field} on "${nodePath}" references missing node "${targetId}".`,
            });
          }
        }
      }
    }

    // Geometry & layout checks across each requested device preset
    for (const device of devices) {
      const metrics = computeCanvasMetrics(
        project.canvasConfig,
        { x: device.width, y: device.height },
        device.dpi
      );
      const layout = resolveTreeLayout(
        resolvedView.rootNodeId,
        expanded.nodes,
        { x: metrics.canvasWidth, y: metrics.canvasHeight },
        {
          sprites: project.assets.sprites,
          fonts: project.assets.fonts,
          referencePixelsPerUnit: metrics.referencePixelsPerUnit,
        }
      );

      for (const node of Object.values(expanded.nodes)) {
        const rect = layout[node.id];
        if (!rect || !rect.activeInHierarchy) continue;
        const nodePath = idToPath.get(node.id) ?? node.name;

        const hasVisibleContent = node.components.some(
          (c) =>
            c.enabled &&
            (c.type === 'Image' || c.type === 'RawImage' || c.type === 'TMP_Text')
        );

        if (
          node.id !== resolvedView.rootNodeId &&
          hasVisibleContent &&
          (rect.width <= 0.5 || rect.height <= 0.5)
        ) {
          issues.push({
            severity: 'warning',
            code: 'DEGENERATE_RECT',
            screenId: screen.id,
            screenName: targetScreenLabel,
            ...altFields,
            deviceId: device.id,
            nodeId: node.id,
            nodePath,
            message: `Visible node "${nodePath}" has degenerate size (${rect.width.toFixed(1)}×${rect.height.toFixed(1)}) on ${device.id}.`,
          });
        }

        // Check if node is clipped outside canvas (skip root and children inside a ScrollRect content)
        let insideScroll = false;
        let curParentId = node.parentId;
        while (curParentId) {
          const p = expanded.nodes[curParentId];
          if (p?.components.some((c) => c.type === 'ScrollRect' && c.enabled)) {
            insideScroll = true;
            break;
          }
          curParentId = p?.parentId ?? null;
        }

        if (node.id !== resolvedView.rootNodeId && !insideScroll && hasVisibleContent) {
          const b = rect.canvasBounds;
          const margin = 2;
          if (
            b.minX < -margin ||
            b.minY < -margin ||
            b.maxX > metrics.canvasWidth + margin ||
            b.maxY > metrics.canvasHeight + margin
          ) {
            issues.push({
              severity: 'warning',
              code: 'OUT_OF_CANVAS_BOUNDS',
              screenId: screen.id,
              screenName: targetScreenLabel,
              ...altFields,
              deviceId: device.id,
              nodeId: node.id,
              nodePath,
              message: `Node "${nodePath}" overflows canvas (${metrics.canvasWidth.toFixed(0)}×${metrics.canvasHeight.toFixed(0)}) on ${device.id}: bounds [${b.minX.toFixed(0)}, ${b.minY.toFixed(0)} .. ${b.maxX.toFixed(0)}, ${b.maxY.toFixed(0)}].`,
            });
          }
        }

        // Check sibling interactive Button overlaps under the same parent
        const buttonChildren = node.childrenIds
          .map((cid) => expanded.nodes[cid])
          .filter(
            (c): c is NonNullable<typeof c> =>
              Boolean(c) &&
              c.active &&
              c.components.some((comp) => comp.type === 'Button' && comp.enabled)
          );
        for (let i = 0; i < buttonChildren.length; i++) {
          for (let j = i + 1; j < buttonChildren.length; j++) {
            const a = buttonChildren[i];
            const b = buttonChildren[j];
            const ra = layout[a.id]?.canvasBounds;
            const rb = layout[b.id]?.canvasBounds;
            if (!ra || !rb) continue;
            const overlapArea = rectsOverlap(ra, rb);
            const minArea = Math.min(ra.width * ra.height, rb.width * rb.height);
            if (minArea > 0 && overlapArea / minArea > 0.15) {
              issues.push({
                severity: 'warning',
                code: 'OVERLAPPING_BUTTONS',
                screenId: screen.id,
                screenName: targetScreenLabel,
                ...(target.alt ? { alternativeId: target.alt.id, alternativeName: target.alt.name } : {}),
                deviceId: device.id,
                nodeId: a.id,
                nodePath: idToPath.get(a.id) ?? a.name,
                message: `Sibling buttons "${a.name}" and "${b.name}" overlap significantly (${Math.round((overlapArea / minArea) * 100)}%) on ${device.id}.`,
              });
            }
          }
        }
      }
    }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    screensAudited: screens.length,
    devicesAudited: devices.map((d) => d.id),
    issues,
  };
}
